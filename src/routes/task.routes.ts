import { Router } from 'express';
import {
  addTaskComment,
  addTaskDependency,
  assignTaskUser,
  bulkUpdateTasks,
  createTask,
  deleteTask,
  exportTasksCsv,
  getTaskById,
  getTaskHistory,
  listProjectTasks,
  listTaskAssignees,
  listTasks,
  removeTaskDependency,
  unassignTaskUser,
  updateTask,
  updateTaskStatus,
} from '../controllers/task.controller';
import { authenticate, requireRole } from '../middleware/auth';
import { validateBody, validateParams, validateQuery } from '../middleware/validate';
import { addTaskCommentSchema } from '../validators/history.validator';
import {
  addDependencySchema,
  assignTaskUserSchema,
  bulkTasksSchema,
  createTaskSchema,
  exportTasksQuerySchema,
  listTasksQuerySchema,
  projectTasksParamSchema,
  taskAssigneeParamsSchema,
  taskDependencyParamsSchema,
  taskIdParamSchema,
  updateTaskSchema,
  updateTaskStatusSchema,
} from '../validators/task.validator';

export const projectTaskRoutes = Router({ mergeParams: true });

projectTaskRoutes.use(authenticate);
projectTaskRoutes.post(
  '/',
  validateParams(projectTasksParamSchema),
  validateBody(createTaskSchema),
  createTask
);
projectTaskRoutes.get(
  '/',
  validateParams(projectTasksParamSchema),
  listProjectTasks
);

const taskRoutes = Router();

taskRoutes.use(authenticate);
taskRoutes.get('/', validateQuery(listTasksQuerySchema), listTasks);
taskRoutes.get('/export', validateQuery(exportTasksQuerySchema), exportTasksCsv);
taskRoutes.patch('/bulk', validateBody(bulkTasksSchema), bulkUpdateTasks);
taskRoutes.get('/:id', validateParams(taskIdParamSchema), getTaskById);
taskRoutes.put(
  '/:id',
  validateParams(taskIdParamSchema),
  validateBody(updateTaskSchema),
  updateTask
);
taskRoutes.patch(
  '/:id/status',
  validateParams(taskIdParamSchema),
  validateBody(updateTaskStatusSchema),
  updateTaskStatus
);
taskRoutes.delete(
  '/:id',
  requireRole('manager'),
  validateParams(taskIdParamSchema),
  deleteTask
);
taskRoutes.post(
  '/:id/dependencies',
  validateParams(taskIdParamSchema),
  validateBody(addDependencySchema),
  addTaskDependency
);
taskRoutes.delete(
  '/:id/dependencies/:blockerId',
  validateParams(taskDependencyParamsSchema),
  removeTaskDependency
);
taskRoutes.get(
  '/:id/assignees',
  validateParams(taskIdParamSchema),
  listTaskAssignees
);
taskRoutes.post(
  '/:id/assignees',
  validateParams(taskIdParamSchema),
  validateBody(assignTaskUserSchema),
  assignTaskUser
);
taskRoutes.delete(
  '/:id/assignees/:userId',
  validateParams(taskAssigneeParamsSchema),
  unassignTaskUser
);
taskRoutes.get(
  '/:id/history',
  validateParams(taskIdParamSchema),
  getTaskHistory
);
taskRoutes.post(
  '/:id/comments',
  validateParams(taskIdParamSchema),
  validateBody(addTaskCommentSchema),
  addTaskComment
);

export default taskRoutes;
