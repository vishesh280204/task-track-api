import { Request, Response } from 'express';
import { FilterQuery } from 'mongoose';
import { IUser, User } from '../models/User';
import { listMyAssignedTasks } from '../services/task.service';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { MyTasksQuery } from '../validators/task.validator';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Lists users in the workspace (public fields only) with optional text search
 * across name and email, used for owner/member/assignee pickers.
 */
export const listUsers = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const filter: FilterQuery<IUser> = {};

    if (search) {
      const pattern = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: pattern }, { email: pattern }];
    }

    const users = await User.find(filter).sort({ name: 1 });

    res.status(200).json({
      success: true,
      data: {
        users: users.map((user) => user.toPublicJSON()),
      },
    });
  }
);

/**
 * Lists all tasks assigned to the authenticated user across projects.
 */
export const getMyTasks = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const { includeArchived } = req.query as MyTasksQuery;
    const tasks = await listMyAssignedTasks(req.user.id, includeArchived === 'true');

    res.status(200).json({
      success: true,
      data: { tasks },
    });
  }
);
