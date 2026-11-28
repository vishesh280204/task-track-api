import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { authenticate, requireRole } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/errorHandler';
import { User } from '../src/models/User';
import { generateTokens } from '../src/services/token.service';
import { AppError } from '../src/utils/AppError';
import { clearMemoryDB, startMemoryDB, stopMemoryDB } from './helpers/dbMemory';

describe('Auth & Role Guard Middleware', () => {
  describe('requireRole unit behavior', () => {
    const res = {} as Response;

    it('rejects unauthenticated requests with 401 AppError', () => {
      const req = {} as Request;
      const next = jest.fn() as NextFunction;

      requireRole('manager')(req, res, next);

      expect(next).toHaveBeenCalledWith(expect.any(AppError));
      const err = (next as jest.Mock).mock.calls[0][0] as AppError;
      expect(err.statusCode).toBe(401);
    });

    it('rejects member role on manager-only route with 403 AppError', () => {
      const req = {
        user: { id: 'u1', name: 'Member', email: 'm@example.com', role: 'member' },
      } as Request;
      const next = jest.fn() as NextFunction;

      requireRole('manager')(req, res, next);

      expect(next).toHaveBeenCalledWith(expect.any(AppError));
      const err = (next as jest.Mock).mock.calls[0][0] as AppError;
      expect(err.statusCode).toBe(403);
      expect(err.code).toBe('FORBIDDEN');
    });

    it('allows manager role on manager-only route', () => {
      const req = {
        user: { id: 'u2', name: 'Manager', email: 'mgr@example.com', role: 'manager' },
      } as Request;
      const next = jest.fn() as NextFunction;

      requireRole('manager')(req, res, next);

      expect(next).toHaveBeenCalledWith();
    });
  });

  describe('Protected manager-only route enforcement (HTTP)', () => {
    const protectedTestApp = express();
    protectedTestApp.get(
      '/manager-only',
      authenticate,
      requireRole('manager'),
      (req, res) => {
        res.status(200).json({ success: true, user: req.user });
      }
    );
    protectedTestApp.use(errorHandler);

    beforeAll(async () => {
      await startMemoryDB();
    });

    afterEach(async () => {
      await clearMemoryDB();
    });

    afterAll(async () => {
      await stopMemoryDB();
    });

    it('returns 401 when no token is provided', async () => {
      const res = await request(protectedTestApp).get('/manager-only');
      expect(res.status).toBe(401);
    });

    it('returns 403 when a member tries to access a manager-only endpoint', async () => {
      const member = await User.create({
        name: 'Regular Member',
        email: 'member@example.com',
        passwordHash: 'Password123!',
        role: 'member',
      });
      const { accessToken } = generateTokens({ id: member._id.toString(), role: member.role });

      const res = await request(protectedTestApp)
        .get('/manager-only')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('returns 200 when a manager accesses a manager-only endpoint', async () => {
      const manager = await User.create({
        name: 'Project Manager',
        email: 'manager@example.com',
        passwordHash: 'Password123!',
        role: 'manager',
      });
      const { accessToken } = generateTokens({
        id: manager._id.toString(),
        role: manager.role,
      });

      const res = await request(protectedTestApp)
        .get('/manager-only')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.user.role).toBe('manager');
    });
  });
});
