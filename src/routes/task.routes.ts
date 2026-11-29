import { Router } from 'express';
import {
  addTaskDependency,
  createTask,
  deleteTask,
  getTaskById,
  listProjectTasks,
  removeTaskDependency,
  updateTask,
  updateTaskStatus,
} from '../controllers/task.controller';
import { authenticate, requireRole } from '../middleware/auth';
import { validateBody, validateParams } from '../middleware/validate';
import {
  addDependencySchema,
  createTaskSchema,
  projectTasksParamSchema,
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

export default taskRoutes;
