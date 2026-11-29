import { Request, Response } from 'express';
import * as dashboardService from '../services/dashboard.service';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { DashboardQuery } from '../validators/dashboard.validator';

export const getDashboard = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const query = req.query as unknown as DashboardQuery;
    const dashboard = await dashboardService.getDashboardStats(req.user, query);

    res.status(200).json({
      success: true,
      data: dashboard,
    });
  }
);
