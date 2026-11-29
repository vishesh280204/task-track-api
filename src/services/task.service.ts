import mongoose from 'mongoose';
import { Alert } from '../models/Alert';
import { IProject } from '../models/Project';
import { ITask, Task } from '../models/Task';
import { TaskAssignment } from '../models/TaskAssignment';
import { TaskDependency } from '../models/TaskDependency';
import { IUser, User } from '../models/User';
import { AuthenticatedUser, PublicUser } from '../types/auth.types';
import { HistoryEntryDTO, RecordHistoryInput } from '../types/history.types';
import {
  TaskAssigneeDTO,
  TaskBlockerSummary,
  TaskDTO,
  TaskDependencyDTO,
  TaskDetailDTO,
  TaskProjectSummary,
  TaskStatus,
} from '../types/task.types';
import { AppError } from '../utils/AppError';
import { AddTaskCommentInput } from '../validators/history.validator';
import { CreateTaskInput, UpdateTaskInput } from '../validators/task.validator';
import {
  listHistoryEntriesByTask,
  recordHistoryEntries,
  recordHistoryEntry,
  toHistoryUserSnapshot,
} from './history.service';
import { assertProjectAccess, isProjectMember } from './project.service';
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

function isPopulatedUser(value: unknown): value is IUser {
  return (
    typeof value === 'object' &&
    value !== null &&
    '_id' in value &&
    'email' in value &&
    'name' in value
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
  blockedBy: TaskBlockerSummary[] = [],
  assignees: PublicUser[] = []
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
    assignees,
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

async function getAssigneesByTaskIds(
  taskIds: mongoose.Types.ObjectId[]
): Promise<Map<string, PublicUser[]>> {
  const map = new Map<string, PublicUser[]>();
  if (taskIds.length === 0) {
    return map;
  }

  const assignments = await TaskAssignment.find({ task: { $in: taskIds } })
    .populate('user')
    .sort({ assignedAt: 1 });

  for (const assignment of assignments) {
    if (isPopulatedUser(assignment.user)) {
      const key = assignment.task.toString();
      const list = map.get(key) ?? [];
      list.push(assignment.user.toPublicJSON());
      map.set(key, list);
    }
  }

  return map;
}

/**
 * Hydrates a list of Task documents (with project populated) into TaskDTOs
 * including blocking tasks and assignees in two batch queries.
 */
export async function serializeTasksBatch(tasks: ITask[]): Promise<TaskDTO[]> {
  if (tasks.length === 0) {
    return [];
  }

  const taskIds = tasks.map((task) => task._id);
  const [dependencies, assigneesByTaskId] = await Promise.all([
    TaskDependency.find({ task: { $in: taskIds } }).populate(
      'blockedBy',
      'title status priority'
    ),
    getAssigneesByTaskIds(taskIds),
  ]);

  const blockersByTaskId = new Map<string, TaskBlockerSummary[]>();
  for (const dep of dependencies) {
    if (isPopulatedTask(dep.blockedBy)) {
      const key = dep.task.toString();
      const list = blockersByTaskId.get(key) ?? [];
      list.push(toBlockerSummary(dep.blockedBy));
      blockersByTaskId.set(key, list);
    }
  }

  return tasks.map((task) => {
    const id = task._id.toString();
    return serializeTask(
      task,
      blockersByTaskId.get(id) ?? [],
      assigneesByTaskId.get(id) ?? []
    );
  });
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

  await recordHistoryEntry({
    taskId: task._id,
    userId: user.id,
    action: 'created',
  });

  await task.populate('project', 'key name archived');
  return serializeTask(task, blockerSummaries);
}

/**
 * Lists all tasks belonging to a project, enriched with blockers and assignees.
 */
export async function listProjectTasks(
  projectId: string,
  user: AuthenticatedUser
): Promise<TaskDTO[]> {
  await assertProjectAccess(projectId, user);

  const tasks = await Task.find({ project: projectId })
    .populate('project', 'key name archived')
    .sort({ position: 1, createdAt: -1 });

  return serializeTasksBatch(tasks);
}

/**
 * Fetches full task detail including blocking tasks, blocked tasks, and assignees.
 */
export async function getTaskById(
  taskId: string,
  user: AuthenticatedUser
): Promise<TaskDetailDTO> {
  const task = await getAccessibleTask(taskId, user);
  await task.populate('project', 'key name archived');

  const [blockedByDeps, blockingDeps, assigneesByTaskId] = await Promise.all([
    TaskDependency.find({ task: task._id }).populate('blockedBy', 'title status priority'),
    TaskDependency.find({ blockedBy: task._id }).populate('task', 'title status priority'),
    getAssigneesByTaskIds([task._id]),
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
    ...serializeTask(task, blockedBy, assigneesByTaskId.get(task._id.toString()) ?? []),
    blocking,
  };
}

function areDatesEqual(a: Date | null, b: Date | null): boolean {
  return (a ? a.getTime() : null) === (b ? b.getTime() : null);
}

/**
 * Applies editable field changes to a loaded Task document and appends
 * one immutable 'field_change' history entry per actually modified field.
 * Shared by single-task updates and bulk due-date updates.
 */
export async function applyTaskFieldUpdates(
  task: ITask,
  input: UpdateTaskInput,
  actorId: string
): Promise<void> {
  const historyChanges: RecordHistoryInput[] = [];

  if (input.title !== undefined && input.title !== task.title) {
    historyChanges.push({
      taskId: task._id,
      userId: actorId,
      action: 'field_change',
      field: 'title',
      oldValue: task.title,
      newValue: input.title,
    });
    task.title = input.title;
  }

  if (input.description !== undefined && input.description !== task.description) {
    historyChanges.push({
      taskId: task._id,
      userId: actorId,
      action: 'field_change',
      field: 'description',
      oldValue: task.description,
      newValue: input.description,
    });
    task.description = input.description;
  }

  if (input.priority !== undefined && input.priority !== task.priority) {
    historyChanges.push({
      taskId: task._id,
      userId: actorId,
      action: 'field_change',
      field: 'priority',
      oldValue: task.priority,
      newValue: input.priority,
    });
    task.priority = input.priority;
  }

  const dueDateChanged =
    input.dueDate !== undefined && !areDatesEqual(task.dueDate ?? null, input.dueDate);
  if (dueDateChanged) {
    historyChanges.push({
      taskId: task._id,
      userId: actorId,
      action: 'field_change',
      field: 'dueDate',
      oldValue: task.dueDate ?? null,
      newValue: input.dueDate,
    });
    task.dueDate = input.dueDate ?? null;
  }

  await task.save();
  await recordHistoryEntries(historyChanges);

  // Changing dueDate re-triggers overdue alerts (including previously dismissed ones).
  if (dueDateChanged) {
    await Alert.deleteMany({ task: task._id });
  }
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
  await applyTaskFieldUpdates(task, input, user.id);

  await task.populate('project', 'key name archived');

  const [blockedBy, assigneesByTaskId] = await Promise.all([
    getTaskBlockers(task._id),
    getAssigneesByTaskIds([task._id]),
  ]);
  return serializeTask(task, blockedBy, assigneesByTaskId.get(task._id.toString()) ?? []);
}

/**
 * Applies a validated lifecycle transition to a loaded Task document and logs history.
 * Shared by single-task status updates and Module 08 bulk status actions.
 */
export async function applyTaskStatusTransition(
  task: ITask,
  targetStatus: TaskStatus,
  actorId: string
): Promise<TaskDTO> {
  const blockedBy = await getTaskBlockers(task._id);
  const unfinishedBlockers = blockedBy.filter((blocker) => blocker.status !== 'Done');

  const previousStatus = task.status;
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

  await recordHistoryEntry({
    taskId: task._id,
    userId: actorId,
    action: 'status_change',
    field: 'status',
    oldValue: previousStatus,
    newValue: outcome.nextStatus,
  });

  await task.populate('project', 'key name archived');

  const assigneesByTaskId = await getAssigneesByTaskIds([task._id]);
  return serializeTask(task, blockedBy, assigneesByTaskId.get(task._id.toString()) ?? []);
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
  return applyTaskStatusTransition(task, targetStatus, user.id);
}

/**
 * Deletes a task (manager-only) and cleans up dependency, assignment, and alert links.
 */
export async function deleteTask(taskId: string): Promise<void> {
  const task = await Task.findById(taskId);
  if (!task) {
    throw AppError.notFound('Task not found');
  }

  await Promise.all([
    TaskDependency.deleteMany({ $or: [{ task: task._id }, { blockedBy: task._id }] }),
    TaskAssignment.deleteMany({ task: task._id }),
    Alert.deleteMany({ task: task._id }),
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

  await recordHistoryEntry({
    taskId: targetTask._id,
    userId: user.id,
    action: 'field_change',
    field: 'blockedBy',
    oldValue: null,
    newValue: {
      id: blockerTask._id.toString(),
      title: blockerTask.title,
    },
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

  const [blockerTask, removed] = await Promise.all([
    Task.findById(blockerId).select('title'),
    TaskDependency.findOneAndDelete({
      task: targetTask._id,
      blockedBy: blockerId,
    }),
  ]);
  if (!removed) {
    throw AppError.notFound('Blocking dependency not found');
  }

  await recordHistoryEntry({
    taskId: targetTask._id,
    userId: user.id,
    action: 'field_change',
    field: 'blockedBy',
    oldValue: {
      id: blockerId,
      title: blockerTask?.title ?? blockerId,
    },
    newValue: null,
  });
}

/**
 * Lists all users assigned to a task.
 */
export async function listTaskAssignees(
  taskId: string,
  user: AuthenticatedUser
): Promise<TaskAssigneeDTO[]> {
  const task = await getAccessibleTask(taskId, user);

  const assignments = await TaskAssignment.find({ task: task._id })
    .populate('user')
    .sort({ assignedAt: 1 });

  const result: TaskAssigneeDTO[] = [];
  for (const assignment of assignments) {
    if (isPopulatedUser(assignment.user)) {
      result.push({
        user: assignment.user.toPublicJSON(),
        assignedAt: assignment.assignedAt,
      });
    }
  }

  return result;
}

/**
 * Assigns a user to a loaded Task document after enforcing project membership.
 * Shared by single-task assignment and Module 08 bulk assignment operations.
 */
export async function assignUserToTaskDocument(
  task: ITask,
  targetUserId: string,
  actorId: string
): Promise<TaskAssigneeDTO> {
  const targetUser = await User.findById(targetUserId);
  if (!targetUser) {
    throw AppError.notFound('User not found');
  }

  const projectMember = await isProjectMember(task.project.toString(), targetUserId);
  if (!projectMember) {
    throw AppError.badRequest(
      'Only members of this task\'s project may be assigned to it',
      { projectId: task.project.toString(), userId: targetUserId },
      'NOT_PROJECT_MEMBER'
    );
  }

  const existing = await TaskAssignment.findOne({
    task: task._id,
    user: targetUser._id,
  });
  if (existing) {
    throw AppError.conflict('User is already assigned to this task');
  }

  const assignment = await TaskAssignment.create({
    task: task._id,
    user: targetUser._id,
  });

  await recordHistoryEntry({
    taskId: task._id,
    userId: actorId,
    action: 'assigned',
    field: 'assignee',
    oldValue: null,
    newValue: toHistoryUserSnapshot(targetUser),
  });

  return {
    user: targetUser.toPublicJSON(),
    assignedAt: assignment.assignedAt,
  };
}

/**
 * Assigns a project member to a task.
 */
export async function assignUserToTask(
  taskId: string,
  targetUserId: string,
  user: AuthenticatedUser
): Promise<TaskAssigneeDTO> {
  const task = await getAccessibleTask(taskId, user);
  return assignUserToTaskDocument(task, targetUserId, user.id);
}

/**
 * Unassigns a user from a loaded Task document and records an immutable history entry.
 * Shared by single-task unassignment and Module 08 bulk unassign operations.
 */
export async function unassignUserFromTaskDocument(
  task: ITask,
  targetUserId: string,
  actorId: string
): Promise<void> {
  const removed = await TaskAssignment.findOneAndDelete({
    task: task._id,
    user: targetUserId,
  });
  if (!removed) {
    throw AppError.notFound('User is not assigned to this task');
  }

  const [targetUser] = await Promise.all([
    User.findById(targetUserId).select('name email'),
    Alert.deleteMany({ task: task._id, user: targetUserId }),
  ]);
  await recordHistoryEntry({
    taskId: task._id,
    userId: actorId,
    action: 'unassigned',
    field: 'assignee',
    oldValue: targetUser
      ? toHistoryUserSnapshot(targetUser)
      : { id: targetUserId, name: 'Unknown User', email: '' },
    newValue: null,
  });
}

/**
 * Unassigns a user from a task.
 */
export async function unassignUserFromTask(
  taskId: string,
  targetUserId: string,
  user: AuthenticatedUser
): Promise<void> {
  const task = await getAccessibleTask(taskId, user);
  await unassignUserFromTaskDocument(task, targetUserId, user.id);
}

/**
 * Lists the full chronological history timeline (mutations and comments) for a task.
 */
export async function listTaskHistory(
  taskId: string,
  user: AuthenticatedUser
): Promise<HistoryEntryDTO[]> {
  const task = await getAccessibleTask(taskId, user);
  return listHistoryEntriesByTask(task._id);
}

/**
 * Appends an immutable comment entry to a task's timeline.
 */
export async function addTaskComment(
  taskId: string,
  input: AddTaskCommentInput,
  user: AuthenticatedUser
): Promise<HistoryEntryDTO> {
  const task = await getAccessibleTask(taskId, user);
  return recordHistoryEntry({
    taskId: task._id,
    userId: user.id,
    action: 'comment',
    comment: input.comment,
  });
}

/**
 * Lists all tasks assigned to the current user across all accessible projects
 * (excluding archived projects by default unless includeArchived is true).
 */
export async function listMyAssignedTasks(
  userId: string,
  includeArchived = false
): Promise<TaskDTO[]> {
  const assignments = await TaskAssignment.find({ user: userId })
    .select('task')
    .lean();

  if (assignments.length === 0) {
    return [];
  }

  const taskIds = assignments.map((assignment) => assignment.task);
  const tasks = await Task.find({ _id: { $in: taskIds } })
    .populate('project', 'key name archived')
    .sort({ updatedAt: -1 });

  const visibleTasks = includeArchived
    ? tasks
    : tasks.filter(
        (task) => !isPopulatedProject(task.project) || !task.project.archived
      );

  return serializeTasksBatch(visibleTasks);
}
