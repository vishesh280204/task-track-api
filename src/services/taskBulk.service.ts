import { ITask, Task } from '../models/Task';
import { TaskAssignment } from '../models/TaskAssignment';
import { AuthenticatedUser } from '../types/auth.types';
import { BulkTaskResponse, BulkTaskResultItem } from '../types/task.types';
import { AppError } from '../utils/AppError';
import { BulkTasksInput } from '../validators/task.validator';
import { assertProjectAccess } from './project.service';
import {
  applyTaskStatusTransition,
  assignUserToTaskDocument,
} from './task.service';

async function executeActionOnTask(
  task: ITask,
  input: BulkTasksInput
): Promise<void> {
  switch (input.action) {
    case 'status':
      await applyTaskStatusTransition(task, input.value);
      return;
    case 'assign':
      await assignUserToTaskDocument(task, input.value);
      return;
    case 'unassign': {
      const removed = await TaskAssignment.findOneAndDelete({
        task: task._id,
        user: input.value,
      });
      if (!removed) {
        throw AppError.notFound('User is not assigned to this task');
      }
      return;
    }
    case 'dueDate':
      task.dueDate = input.value;
      await task.save();
      return;
  }
}

/**
 * Applies a single action (status move, assign, unassign, or dueDate update) across
 * many tasks independently, reporting per-task success and rejection reasons.
 */
export async function bulkUpdateTasks(
  input: BulkTasksInput,
  user: AuthenticatedUser
): Promise<BulkTaskResponse> {
  const results: BulkTaskResultItem[] = [];
  let succeeded = 0;
  let failed = 0;

  for (const taskId of input.taskIds) {
    try {
      const task = await Task.findById(taskId);
      if (!task) {
        throw AppError.notFound('Task not found');
      }

      await assertProjectAccess(task.project.toString(), user);
      await executeActionOnTask(task, input);

      results.push({ taskId, success: true });
      succeeded += 1;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unexpected error processing task';
      results.push({ taskId, success: false, error: message });
      failed += 1;
    }
  }

  return {
    results,
    summary: {
      total: input.taskIds.length,
      succeeded,
      failed,
    },
  };
}
