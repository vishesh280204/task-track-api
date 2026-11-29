import { Request, Response } from 'express';
import * as alertService from '../services/alert.service';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';

export const listAlerts = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const result = await alertService.listUserAlerts(req.user.id);

    res.status(200).json({
      success: true,
      data: result,
    });
  }
);

export const getAlertsCount = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const result = await alertService.getUserAlertCount(req.user.id);

    res.status(200).json({
      success: true,
      data: result,
    });
  }
);

export const dismissAlert = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw AppError.unauthorized();
    }

    const alert = await alertService.dismissAlert(req.params.id, req.user.id);

    res.status(200).json({
      success: true,
      data: { alert },
    });
  }
);
