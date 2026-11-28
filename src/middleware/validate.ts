import { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { z, ZodTypeAny } from 'zod';

export const objectIdSchema = z
  .string()
  .trim()
  .refine((value) => mongoose.Types.ObjectId.isValid(value), {
    message: 'Invalid resource ID format',
  });

/**
 * Validates req.body against a Zod schema, assigning parsed/transformed data
 * back to req.body or forwarding any ZodError to the global error handler.
 */
export function validateBody(schema: ZodTypeAny) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      next(parsed.error);
      return;
    }
    req.body = parsed.data;
    next();
  };
}

/**
 * Validates req.params against a Zod schema, assigning parsed data back to
 * req.params or forwarding any ZodError to the global error handler.
 */
export function validateParams(schema: ZodTypeAny) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.params);
    if (!parsed.success) {
      next(parsed.error);
      return;
    }
    req.params = parsed.data as Request['params'];
    next();
  };
}

/**
 * Validates req.query against a Zod schema, assigning parsed data back to
 * req.query or forwarding any ZodError to the global error handler.
 */
export function validateQuery(schema: ZodTypeAny) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      next(parsed.error);
      return;
    }
    req.query = parsed.data as Request['query'];
    next();
  };
}
