import { Router } from 'express';
import {
  addProjectMember,
  archiveProject,
  createProject,
  getProjectById,
  listProjectMembers,
  listProjects,
  removeProjectMember,
  restoreProject,
  updateProject,
} from '../controllers/project.controller';
import { authenticate, requireRole } from '../middleware/auth';
import { validateBody, validateParams, validateQuery } from '../middleware/validate';
import { projectTaskRoutes } from './task.routes';
import {
  addMemberSchema,
  createProjectSchema,
  listProjectsQuerySchema,
  projectIdParamSchema,
  projectMemberParamsSchema,
  updateProjectSchema,
} from '../validators/project.validator';

const router = Router();

router.use(authenticate);

router.post(
  '/',
  requireRole('manager'),
  validateBody(createProjectSchema),
  createProject
);
router.get('/', validateQuery(listProjectsQuerySchema), listProjects);
router.get('/:id', validateParams(projectIdParamSchema), getProjectById);
router.put(
  '/:id',
  requireRole('manager'),
  validateParams(projectIdParamSchema),
  validateBody(updateProjectSchema),
  updateProject
);
router.patch(
  '/:id/archive',
  requireRole('manager'),
  validateParams(projectIdParamSchema),
  archiveProject
);
router.patch(
  '/:id/restore',
  requireRole('manager'),
  validateParams(projectIdParamSchema),
  restoreProject
);

router.get(
  '/:id/members',
  validateParams(projectIdParamSchema),
  listProjectMembers
);
router.post(
  '/:id/members',
  requireRole('manager'),
  validateParams(projectIdParamSchema),
  validateBody(addMemberSchema),
  addProjectMember
);
router.delete(
  '/:id/members/:userId',
  requireRole('manager'),
  validateParams(projectMemberParamsSchema),
  removeProjectMember
);

router.use('/:projectId/tasks', projectTaskRoutes);

export default router;
