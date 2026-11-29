import mongoose, { AnyBulkWriteOperation } from 'mongoose';
import { Alert, IAlert } from '../models/Alert';
import { IProject } from '../models/Project';
import { ITask, Task } from '../models/Task';
import { TaskAssignment } from '../models/TaskAssignment';
import {
  AlertCountResponse,
  AlertDTO,
  AlertListResponse,
  AlertTaskSummary,
} from '../types/alert.types';
import { TaskProjectSummary } from '../types/task.types';
import { AppError } from '../utils/AppError';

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

function serializeAlertTask(task: ITask): AlertTaskSummary {
  const projectField = task.project as mongoose.Types.ObjectId | IProject;
  let projectId: string;
  let project: TaskProjectSummary | undefined;

  if (isPopulatedProject(projectField)) {
    projectId = projectField._id.toString();
    project = {
      id: projectField._id.toString(),
      key: projectField.key,
      name: projectField.name,
      archived: projectField.archived,
    };
  } else {
    projectId = projectField.toString();
  }

  return {
    id: task._id.toString(),
    projectId,
    ...(project ? { project } : {}),
    title: task.title,
    status: task.status,
    priority: task.priority,
    dueDate: task.dueDate,
  };
}

function serializeAlert(alert: IAlert, task: ITask): AlertDTO {
  return {
    id: alert._id.toString(),
    taskId: task._id.toString(),
    task: serializeAlertTask(task),
    userId: alert.user.toString(),
    dismissed: alert.dismissed,
    dueDateSnapshot: alert.dueDateSnapshot,
    createdAt: alert.createdAt,
  };
}

/**
 * Synchronizes overdue alerts for tasks currently assigned to `userId`
 * (excluding Done tasks and archived projects) and returns active alerts
 * ordered oldest-due first.
 */
async function syncAndLoadActiveUserAlerts(userId: string): Promise<AlertDTO[]> {
  const assignments = await TaskAssignment.find({ user: userId })
    .select('task')
    .lean();
  if (assignments.length === 0) {
    return [];
  }

  const now = new Date();
  const assignedTaskIds = assignments.map((assignment) => assignment.task);
  const candidateTasks = await Task.find({
    _id: { $in: assignedTaskIds },
    status: { $ne: 'Done' },
    dueDate: { $ne: null, $lt: now },
  }).populate('project', 'key name archived');

  const eligibleTasks = candidateTasks.filter(
    (task) => !isPopulatedProject(task.project) || !task.project.archived
  );
  if (eligibleTasks.length === 0) {
    return [];
  }

  const eligibleTaskMap = new Map<string, ITask>();
  for (const task of eligibleTasks) {
    eligibleTaskMap.set(task._id.toString(), task);
  }
  const eligibleTaskIds = eligibleTasks.map((task) => task._id);

  const existingAlerts = await Alert.find({
    user: userId,
    task: { $in: eligibleTaskIds },
  }).lean();
  const existingByTaskId = new Map(
    existingAlerts.map((alert) => [alert.task.toString(), alert])
  );

  const bulkOps: AnyBulkWriteOperation<IAlert>[] = [];
  for (const task of eligibleTasks) {
    if (!task.dueDate) {
      continue;
    }

    const existing = existingByTaskId.get(task._id.toString());
    if (!existing) {
      bulkOps.push({
        updateOne: {
          filter: { task: task._id, user: new mongoose.Types.ObjectId(userId) },
          update: {
            $setOnInsert: {
              task: task._id,
              user: new mongoose.Types.ObjectId(userId),
              dismissed: false,
              dueDateSnapshot: task.dueDate,
              createdAt: now,
            },
          },
          upsert: true,
        },
      });
    } else if (existing.dueDateSnapshot.getTime() !== task.dueDate.getTime()) {
      // Defense-in-depth re-trigger if dueDate drifted without deleting prior alert.
      bulkOps.push({
        updateOne: {
          filter: { _id: existing._id },
          update: {
            $set: {
              dismissed: false,
              dueDateSnapshot: task.dueDate,
            },
          },
        },
      });
    }
  }

  if (bulkOps.length > 0) {
    await Alert.bulkWrite(bulkOps);
  }

  const activeAlerts = await Alert.find({
    user: userId,
    dismissed: false,
    task: { $in: eligibleTaskIds },
  });

  const dtos: AlertDTO[] = [];
  for (const alert of activeAlerts) {
    const task = eligibleTaskMap.get(alert.task.toString());
    if (task) {
      dtos.push(serializeAlert(alert, task));
    }
  }

  dtos.sort((a, b) => {
    const dueDiff = a.dueDateSnapshot.getTime() - b.dueDateSnapshot.getTime();
    if (dueDiff !== 0) {
      return dueDiff;
    }
    return a.createdAt.getTime() - b.createdAt.getTime();
  });

  return dtos;
}

/**
 * Generates any missing overdue alerts for the user and returns active alerts + count.
 */
export async function listUserAlerts(userId: string): Promise<AlertListResponse> {
  const alerts = await syncAndLoadActiveUserAlerts(userId);
  return {
    alerts,
    count: alerts.length,
  };
}

/**
 * Generates any missing overdue alerts for the user and returns the active badge count.
 */
export async function getUserAlertCount(
  userId: string
): Promise<AlertCountResponse> {
  const alerts = await syncAndLoadActiveUserAlerts(userId);
  return {
    count: alerts.length,
  };
}

/**
 * Dismisses an alert owned by the authenticated user for a task they are assigned to.
 */
export async function dismissAlert(
  alertId: string,
  userId: string
): Promise<AlertDTO> {
  const alert = await Alert.findById(alertId);
  if (!alert) {
    throw AppError.notFound('Alert not found');
  }

  if (alert.user.toString() !== userId) {
    throw AppError.forbidden('You can only dismiss alerts belonging to you');
  }

  const isAssigned = await TaskAssignment.exists({
    task: alert.task,
    user: userId,
  });
  if (!isAssigned) {
    throw AppError.forbidden(
      'You can only dismiss alerts for tasks you are assigned to'
    );
  }

  const task = await Task.findById(alert.task).populate('project', 'key name archived');
  if (!task || !isPopulatedTask(task)) {
    throw AppError.notFound('Associated task not found');
  }

  alert.dismissed = true;
  await alert.save();

  return serializeAlert(alert, task);
}
