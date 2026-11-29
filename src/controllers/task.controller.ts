import { Request, Response } from 'express';
import * as taskService from '../services/task.service';
import * as taskBulkService from '../services/taskBulk.service';
import * as taskQueryService from '../services/taskQuery.service';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { formatCsvRow, TASK_CSV_HEADERS, taskToCsvRow } from '../utils/csv';
import { AddTaskCommentInput } from '../validators/history.validator';
import {
  AddDependencyInput,
  AssignTaskUserInput,
  BulkTasksInput,
  CreateTaskInput,
  ListTasksQuery,
  UpdateTaskInput,
  UpdateTaskStatusInput,
} from '../validators/task.validator';

export const listTasks = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const query = req.query as unknown as ListTasksQuery;
    const result = await taskQueryService.queryTasks(req.user, query);

    res.status(200).json({
      success: true,
      data: result,
    });
  }
);

export const exportTasksCsv = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const query = req.query as unknown as ListTasksQuery;
    const tasks = await taskQueryService.queryAllFilteredTasks(req.user, query);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="tasks-export.csv"');
    res.status(200);

    res.write(formatCsvRow(TASK_CSV_HEADERS));
    for (const task of tasks) {
      res.write(taskToCsvRow(task));
    }
    res.end();
  }
);

export const bulkUpdateTasks = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const input = req.body as BulkTasksInput;
    const result = await taskBulkService.bulkUpdateTasks(input, req.user);

    res.status(200).json({
      success: true,
      data: result,
    });
  }
);

export const createTask = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const input = req.body as CreateTaskInput;
    const task = await taskService.createTask(req.params.projectId, input, req.user);

    res.status(201).json({
      success: true,
      data: { task },
    });
  }
);

export const listProjectTasks = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const tasks = await taskService.listProjectTasks(req.params.projectId, req.user);

    res.status(200).json({
      success: true,
      data: { tasks },
    });
  }
);

export const getTaskById = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const task = await taskService.getTaskById(req.params.id, req.user);

    res.status(200).json({
      success: true,
      data: { task },
    });
  }
);

export const updateTask = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const input = req.body as UpdateTaskInput;
    const task = await taskService.updateTask(req.params.id, input, req.user);

    res.status(200).json({
      success: true,
      data: { task },
    });
  }
);

export const updateTaskStatus = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const { status } = req.body as UpdateTaskStatusInput;
    const task = await taskService.transitionTaskStatus(
      req.params.id,
      status,
      req.user
    );

    res.status(200).json({
      success: true,
      data: { task },
    });
  }
);

export const deleteTask = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    await taskService.deleteTask(req.params.id);

    res.status(200).json({
      success: true,
      data: { message: 'Task deleted' },
    });
  }
);

export const addTaskDependency = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const { blockedById } = req.body as AddDependencyInput;
    const dependency = await taskService.addTaskDependency(
      req.params.id,
      blockedById,
      req.user
    );

    res.status(201).json({
      success: true,
      data: { dependency },
    });
  }
);

export const removeTaskDependency = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    await taskService.removeTaskDependency(
      req.params.id,
      req.params.blockerId,
      req.user
    );

    res.status(200).json({
      success: true,
      data: { message: 'Blocking dependency removed' },
    });
  }
);

export const listTaskAssignees = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const assignees = await taskService.listTaskAssignees(req.params.id, req.user);

    res.status(200).json({
      success: true,
      data: { assignees },
    });
  }
);

export const assignTaskUser = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const { userId } = req.body as AssignTaskUserInput;
    const assignee = await taskService.assignUserToTask(req.params.id, userId, req.user);

    res.status(201).json({
      success: true,
      data: { assignee },
    });
  }
);

export const unassignTaskUser = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    await taskService.unassignUserFromTask(req.params.id, req.params.userId, req.user);

    res.status(200).json({
      success: true,
      data: { message: 'User unassigned from task' },
    });
  }
);

export const getTaskHistory = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const history = await taskService.listTaskHistory(req.params.id, req.user);

    res.status(200).json({
      success: true,
      data: { history },
    });
  }
);

export const addTaskComment = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const input = req.body as AddTaskCommentInput;
    const entry = await taskService.addTaskComment(req.params.id, input, req.user);

    res.status(201).json({
      success: true,
      data: { entry },
    });
  }
);
