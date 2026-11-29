import mongoose from 'mongoose';
import { IProject } from '../models/Project';
import { ITask, Task } from '../models/Task';
import { TaskDependency } from '../models/TaskDependency';
import { AuthenticatedUser } from '../types/auth.types';
import {
  TaskBlockerSummary,
  TaskDTO,
  TaskDependencyDTO,
  TaskDetailDTO,
  TaskProjectSummary,
  TaskStatus,
} from '../types/task.types';
import { AppError } from '../utils/AppError';
import { CreateTaskInput, UpdateTaskInput } from '../validators/task.validator';
import { assertProjectAccess } from './project.service';
import {
  getAllowedTransitions,
  validateStatusTransition,
} from './taskLifecycle.service';

function isPopulatedProject(value: unknown): value is IProject {
  return (
    typeof value === 'object' &&
    value !== null &&
    '_id' in value &&
    'key' in value &&
    'name' in value
  );
}

function isPopulatedTask(value: unknown): value is ITask {
  return (
    typeof value === 'object' &&
    value !== null &&
    '_id' in value &&
    'title' in value &&
    'status' in value
  );
}

function toBlockerSummary(task: ITask): TaskBlockerSummary {
  return {
    id: task._id.toString(),
    title: task.title,
    status: task.status,
    priority: task.priority,
  };
}

function extractProjectSummary(
  projectField: mongoose.Types.ObjectId | IProject
): { projectId: string; project?: TaskProjectSummary } {
  if (isPopulatedProject(projectField)) {
    return {
      projectId: projectField._id.toString(),
      project: {
        id: projectField._id.toString(),
        key: projectField.key,
        name: projectField.name,
        archived: projectField.archived,
      },
    };
  }

  return {
    projectId: projectField.toString(),
  };
}

function serializeTask(
  task: ITask,
  blockedBy: TaskBlockerSummary[] = []
): TaskDTO {
  const { projectId, project } = extractProjectSummary(
    task.project as mongoose.Types.ObjectId | IProject
  );
  const hasUnfinishedBlockers = blockedBy.some((blocker) => blocker.status !== 'Done');

  return {
    id: task._id.toString(),
    projectId,
    ...(project ? { project } : {}),
    title: task.title,
    description: task.description,
    status: task.status,
    preBlockedStatus: task.preBlockedStatus,
    priority: task.priority,
    dueDate: task.dueDate,
    completedAt: task.completedAt ?? null,
    position: task.position,
    allowedTransitions: getAllowedTransitions(
      task.status,
      task.preBlockedStatus,
      hasUnfinishedBlockers
    ),
    blockedBy,
    assignees: [], // Populated once TaskAssignment is introduced in Module 06.
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

async function getTaskBlockers(taskId: mongoose.Types.ObjectId): Promise<TaskBlockerSummary[]> {
  const deps = await TaskDependency.find({ task: taskId }).populate(
    'blockedBy',
    'title status priority'
  );
  const blockedBy: TaskBlockerSummary[] = [];
  for (const dep of deps) {
    if (isPopulatedTask(dep.blockedBy)) {
      blockedBy.push(toBlockerSummary(dep.blockedBy));
    }
  }
  return blockedBy;
}

/**
 * Validates that a blocking task exists, differs from the target task,
 * belongs to the same project, and does not create a direct cycle.
 */
async function validateDependencyCandidate(
  targetTask: ITask,
  blockerId: string
): Promise<ITask> {
  if (targetTask._id.toString() === blockerId) {
    throw AppError.badRequest('A task cannot block itself');
  }

  const blockerTask = await Task.findById(blockerId);
  if (!blockerTask) {
    throw AppError.notFound('Blocking task not found');
  }

  if (!targetTask.project.equals(blockerTask.project)) {
    throw AppError.badRequest('Blocking task must belong to the same project');
  }

  const reverseExists = await TaskDependency.exists({
    task: blockerTask._id,
    blockedBy: targetTask._id,
  });
  if (reverseExists) {
    throw AppError.badRequest('Circular blocking dependency is not allowed');
  }

  return blockerTask;
}

/**
 * Loads a task by ID and verifies the user has access to its parent project.
 */
export async function getAccessibleTask(
  taskId: string,
  user: AuthenticatedUser
): Promise<ITask> {
  const task = await Task.findById(taskId);
  if (!task) {
    throw AppError.notFound('Task not found');
  }

  await assertProjectAccess(task.project.toString(), user);
  return task;
}

/**
 * Creates a task inside a project (always initialized to Backlog).
 */
export async function createTask(
  projectId: string,
  input: CreateTaskInput,
  user: AuthenticatedUser
): Promise<TaskDTO> {
  await assertProjectAccess(projectId, user);

  const uniqueBlockerIds = input.blockedByIds
    ? Array.from(new Set(input.blockedByIds))
    : [];

  if (uniqueBlockerIds.length > 0) {
    const blockers = await Task.find({ _id: { $in: uniqueBlockerIds } });
    if (blockers.length !== uniqueBlockerIds.length) {
      throw AppError.notFound('One or more specified blocking tasks were not found');
    }

    const crossProjectBlocker = blockers.find(
      (blocker) => blocker.project.toString() !== projectId
    );
    if (crossProjectBlocker) {
      throw AppError.badRequest('All blocking tasks must belong to the same project');
    }
  }

  const existingCount = await Task.countDocuments({ project: projectId });

  const task = await Task.create({
    project: projectId,
    title: input.title,
    description: input.description,
    status: 'Backlog',
    preBlockedStatus: null,
    priority: input.priority,
    dueDate: input.dueDate,
    position: existingCount,
  });

  const blockerSummaries: TaskBlockerSummary[] = [];
  if (uniqueBlockerIds.length > 0) {
    await TaskDependency.insertMany(
      uniqueBlockerIds.map((blockedBy) => ({
        task: task._id,
        blockedBy,
      }))
    );

    const createdBlockers = await Task.find({ _id: { $in: uniqueBlockerIds } });
    for (const blocker of createdBlockers) {
      blockerSummaries.push(toBlockerSummary(blocker));
    }
  }

  await task.populate('project', 'key name archived');
  return serializeTask(task, blockerSummaries);
}

/**
 * Lists all tasks belonging to a project, enriched with their blocking tasks.
 */
export async function listProjectTasks(
  projectId: string,
  user: AuthenticatedUser
): Promise<TaskDTO[]> {
  await assertProjectAccess(projectId, user);

  const tasks = await Task.find({ project: projectId })
    .populate('project', 'key name archived')
    .sort({ position: 1, createdAt: -1 });

  if (tasks.length === 0) {
    return [];
  }

  const taskIds = tasks.map((task) => task._id);
  const dependencies = await TaskDependency.find({ task: { $in: taskIds } }).populate(
    'blockedBy',
    'title status priority'
  );

  const blockersByTaskId = new Map<string, TaskBlockerSummary[]>();
  for (const dep of dependencies) {
    if (isPopulatedTask(dep.blockedBy)) {
      const key = dep.task.toString();
      const list = blockersByTaskId.get(key) ?? [];
      list.push(toBlockerSummary(dep.blockedBy));
      blockersByTaskId.set(key, list);
    }
  }

  return tasks.map((task) =>
    serializeTask(task, blockersByTaskId.get(task._id.toString()) ?? [])
  );
}

/**
 * Fetches full task detail including blocking tasks and tasks this task blocks.
 */
export async function getTaskById(
  taskId: string,
  user: AuthenticatedUser
): Promise<TaskDetailDTO> {
  const task = await getAccessibleTask(taskId, user);
  await task.populate('project', 'key name archived');

  const [blockedByDeps, blockingDeps] = await Promise.all([
    TaskDependency.find({ task: task._id }).populate('blockedBy', 'title status priority'),
    TaskDependency.find({ blockedBy: task._id }).populate('task', 'title status priority'),
  ]);

  const blockedBy: TaskBlockerSummary[] = [];
  for (const dep of blockedByDeps) {
    if (isPopulatedTask(dep.blockedBy)) {
      blockedBy.push(toBlockerSummary(dep.blockedBy));
    }
  }

  const blocking: TaskBlockerSummary[] = [];
  for (const dep of blockingDeps) {
    if (isPopulatedTask(dep.task)) {
      blocking.push(toBlockerSummary(dep.task));
    }
  }

  return {
    ...serializeTask(task, blockedBy),
    blocking,
  };
}

/**
 * Updates editable fields (title, description, priority, dueDate) on a task.
 */
export async function updateTask(
  taskId: string,
  input: UpdateTaskInput,
  user: AuthenticatedUser
): Promise<TaskDTO> {
  const task = await getAccessibleTask(taskId, user);

  if (input.title !== undefined) {
    task.title = input.title;
  }
  if (input.description !== undefined) {
    task.description = input.description;
  }
  if (input.priority !== undefined) {
    task.priority = input.priority;
  }
  if (input.dueDate !== undefined) {
    task.dueDate = input.dueDate;
  }

  await task.save();
  await task.populate('project', 'key name archived');

  const blockedBy = await getTaskBlockers(task._id);
  return serializeTask(task, blockedBy);
}

/**
 * Applies a validated lifecycle transition to a loaded Task document.
 * Shared by single-task status updates and Module 08 bulk status actions.
 */
export async function applyTaskStatusTransition(
  task: ITask,
  targetStatus: TaskStatus
): Promise<TaskDTO> {
  const blockedBy = await getTaskBlockers(task._id);
  const unfinishedBlockers = blockedBy.filter((blocker) => blocker.status !== 'Done');

  const outcome = validateStatusTransition(
    task.status,
    targetStatus,
    task.preBlockedStatus,
    unfinishedBlockers,
    task.completedAt ?? null
  );

  task.status = outcome.nextStatus;
  task.preBlockedStatus = outcome.nextPreBlockedStatus;
  task.completedAt = outcome.nextCompletedAt;

  await task.save();
  await task.populate('project', 'key name archived');

  return serializeTask(task, blockedBy);
}

/**
 * Transitions a task's status after verifying project access and lifecycle rules.
 */
export async function transitionTaskStatus(
  taskId: string,
  targetStatus: TaskStatus,
  user: AuthenticatedUser
): Promise<TaskDTO> {
  const task = await getAccessibleTask(taskId, user);
  return applyTaskStatusTransition(task, targetStatus);
}

/**
 * Deletes a task (manager-only) and cleans up dependency links.
 * Assignments and alerts cleanup will be wired in Modules 06 and 11.
 */
export async function deleteTask(taskId: string): Promise<void> {
  const task = await Task.findById(taskId);
  if (!task) {
    throw AppError.notFound('Task not found');
  }

  await Promise.all([
    TaskDependency.deleteMany({ $or: [{ task: task._id }, { blockedBy: task._id }] }),
    Task.deleteOne({ _id: task._id }),
  ]);
}

/**
 * Adds a same-project blocking task dependency to a task.
 */
export async function addTaskDependency(
  taskId: string,
  blockerId: string,
  user: AuthenticatedUser
): Promise<TaskDependencyDTO> {
  const targetTask = await getAccessibleTask(taskId, user);
  const blockerTask = await validateDependencyCandidate(targetTask, blockerId);

  const existing = await TaskDependency.findOne({
    task: targetTask._id,
    blockedBy: blockerTask._id,
  });
  if (existing) {
    throw AppError.conflict('This blocking dependency already exists');
  }

  const dependency = await TaskDependency.create({
    task: targetTask._id,
    blockedBy: blockerTask._id,
  });

  return {
    id: dependency._id.toString(),
    taskId: targetTask._id.toString(),
    blockedBy: toBlockerSummary(blockerTask),
  };
}

/**
 * Removes a blocking task dependency from a task.
 */
export async function removeTaskDependency(
  taskId: string,
  blockerId: string,
  user: AuthenticatedUser
): Promise<void> {
  const targetTask = await getAccessibleTask(taskId, user);

  const removed = await TaskDependency.findOneAndDelete({
    task: targetTask._id,
    blockedBy: blockerId,
  });
  if (!removed) {
    throw AppError.notFound('Blocking dependency not found');
  }
}
