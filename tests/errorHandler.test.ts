import { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler';
import { AppError } from '../src/utils/AppError';
import { asyncHandler } from '../src/utils/asyncHandler';

function createMockResponse(): Response {
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  return res as unknown as Response;
}

describe('Error Handling Middleware & Utilities', () => {
  const mockReq = { method: 'GET', originalUrl: '/api/missing' } as Request;
  const mockNext = jest.fn() as NextFunction;

  it('notFoundHandler forwards a 404 AppError', () => {
    notFoundHandler(mockReq, createMockResponse(), mockNext);

    expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
    const err = (mockNext as jest.Mock).mock.calls[0][0] as AppError;
    expect(err.statusCode).toBe(404);
    expect(err.code).toBe('NOT_FOUND');
  });

  it('formats AppError instances with statusCode, code, and details', () => {
    const res = createMockResponse();
    const err = AppError.badRequest('Invalid input', { field: 'title' });

    errorHandler(err, mockReq, res, mockNext);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: {
        message: 'Invalid input',
        code: 'BAD_REQUEST',
        details: { field: 'title' },
      },
    });
  });

  it('formats ZodError as 400 VALIDATION_ERROR', () => {
    const res = createMockResponse();
    const schema = z.object({ email: z.string().email() });
    const parsed = schema.safeParse({ email: 'not-an-email' });
    if (parsed.success) throw new Error('Expected validation failure');

    errorHandler(parsed.error, mockReq, res, mockNext);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: {
        message: 'Request validation failed',
        code: 'VALIDATION_ERROR',
        details: [{ path: 'email', message: expect.any(String) }],
      },
    });
  });

  it('formats Mongoose CastError as 400 INVALID_ID', () => {
    const res = createMockResponse();
    const err = new mongoose.Error.CastError('ObjectId', 'bad-id', '_id');

    errorHandler(err, mockReq, res, mockNext);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: {
        message: 'Invalid value for _id: bad-id',
        code: 'INVALID_ID',
      },
    });
  });

  it('formats Mongo duplicate key error (11000) as 409 CONFLICT', () => {
    const res = createMockResponse();
    const err = Object.assign(new Error('E11000 duplicate key'), {
      code: 11000,
      keyValue: { email: 'user@example.com' },
    });

    errorHandler(err, mockReq, res, mockNext);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: {
        message: 'Duplicate value for email',
        code: 'CONFLICT',
        details: { email: 'user@example.com' },
      },
    });
  });

  it('returns 500 INTERNAL_ERROR for unexpected errors', () => {
    const res = createMockResponse();

    errorHandler(new Error('Something broke'), mockReq, res, mockNext);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: {
        message: 'Something broke',
        code: 'INTERNAL_ERROR',
      },
    });
  });

  it('asyncHandler forwards rejected promises to next', async () => {
    const boom = new Error('Async failure');
    const next = jest.fn();
    const handler = asyncHandler(async () => {
      throw boom;
    });

    handler(mockReq, createMockResponse(), next);
    await new Promise((resolve) => setImmediate(resolve));

    expect(next).toHaveBeenCalledWith(boom);
  });
});
