import { Request, Response } from 'express';
import { FilterQuery } from 'mongoose';
import { IUser, User } from '../models/User';
import { asyncHandler } from '../utils/asyncHandler';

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
