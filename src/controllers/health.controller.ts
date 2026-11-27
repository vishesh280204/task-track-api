import { Request, Response } from 'express';
import { getDatabaseStatus } from '../config/db';
import { env } from '../config/env';
import { ApiSuccessResponse, HealthCheckData } from '../types/api.types';

/**
 * Reports service liveness, uptime, environment, and Mongoose connection state.
 */
export function getHealth(_req: Request, res: Response): void {
  const payload: ApiSuccessResponse<HealthCheckData> = {
    success: true,
    data: {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      environment: env.NODE_ENV,
      database: {
        status: getDatabaseStatus(),
      },
    },
  };

  res.status(200).json(payload);
}
