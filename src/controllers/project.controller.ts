import { Request, Response } from 'express';
import * as projectService from '../services/project.service';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import {
  AddMemberInput,
  CreateProjectInput,
  ListProjectsQuery,
  UpdateProjectInput,
} from '../validators/project.validator';

export const createProject = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const input = req.body as CreateProjectInput;
    const project = await projectService.createProject(input, req.user.id);

    res.status(201).json({
      success: true,
      data: { project },
    });
  }
);

export const listProjects = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const query = req.query as ListProjectsQuery;
    const projects = await projectService.listProjects(req.user, query);

    res.status(200).json({
      success: true,
      data: { projects },
    });
  }
);

export const getProjectById = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const project = await projectService.getProjectById(req.params.id, req.user);

    res.status(200).json({
      success: true,
      data: { project },
    });
  }
);

export const updateProject = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const input = req.body as UpdateProjectInput;
    const project = await projectService.updateProject(req.params.id, input);

    res.status(200).json({
      success: true,
      data: { project },
    });
  }
);

export const archiveProject = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await projectService.setProjectArchived(req.params.id, true);

    res.status(200).json({
      success: true,
      data: { project },
    });
  }
);

export const restoreProject = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await projectService.setProjectArchived(req.params.id, false);

    res.status(200).json({
      success: true,
      data: { project },
    });
  }
);

export const listProjectMembers = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const members = await projectService.listProjectMembers(req.params.id, req.user);

    res.status(200).json({
      success: true,
      data: { members },
    });
  }
);

export const addProjectMember = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { userId } = req.body as AddMemberInput;
    const member = await projectService.addProjectMember(req.params.id, userId);

    res.status(201).json({
      success: true,
      data: { member },
    });
  }
);

export const removeProjectMember = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    await projectService.removeProjectMember(
      req.params.id,
      req.params.userId,
      req.user.id
    );

    res.status(200).json({
      success: true,
      data: { message: 'Member removed from project' },
    });
  }
);
