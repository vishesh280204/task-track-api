import request from 'supertest';
import app from '../src/app';
import { User } from '../src/models/User';
import { clearMemoryDB, startMemoryDB, stopMemoryDB } from './helpers/dbMemory';

describe('Authentication API (/api/auth)', () => {
  beforeAll(async () => {
    await startMemoryDB();
  });

  afterEach(async () => {
    await clearMemoryDB();
  });

  afterAll(async () => {
    await stopMemoryDB();
  });

  describe('POST /api/auth/register', () => {
    it('registers a new member account, hashes password, and returns JWT pair', async () => {
      const res = await request(app).post('/api/auth/register').send({
        name: 'Alice Member',
        email: 'Alice@Example.com',
        password: 'Password123!',
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user).toMatchObject({
        id: expect.any(String),
        name: 'Alice Member',
        email: 'alice@example.com',
        role: 'member',
      });
      expect(res.body.data.user.passwordHash).toBeUndefined();
      expect(typeof res.body.data.tokens.accessToken).toBe('string');
      expect(typeof res.body.data.tokens.refreshToken).toBe('string');

      const stored = await User.findOne({ email: 'alice@example.com' }).select('+passwordHash');
      expect(stored).not.toBeNull();
      expect(stored?.passwordHash).not.toBe('Password123!');
      expect(await stored?.comparePassword('Password123!')).toBe(true);
    });

    it('rejects duplicate email registration with 409 CONFLICT', async () => {
      await User.create({
        name: 'Existing User',
        email: 'dup@example.com',
        passwordHash: 'Password123!',
        role: 'member',
      });

      const res = await request(app).post('/api/auth/register').send({
        name: 'Second User',
        email: 'DUP@example.com',
        password: 'Password123!',
      });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('CONFLICT');
    });

    it('rejects self-registration as manager with 403 FORBIDDEN', async () => {
      const res = await request(app).post('/api/auth/register').send({
        name: 'Sneaky User',
        email: 'sneaky@example.com',
        password: 'Password123!',
        role: 'manager',
      });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('validates email format and password minimum length', async () => {
      const res = await request(app).post('/api/auth/register').send({
        name: 'A',
        email: 'not-an-email',
        password: 'short',
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.body.error.details)).toBe(true);
      expect(res.body.error.details).toHaveLength(3);
    });
  });

  describe('POST /api/auth/login', () => {
    beforeEach(async () => {
      await User.create({
        name: 'Bob Manager',
        email: 'bob@example.com',
        passwordHash: 'SecretPass99!',
        role: 'manager',
      });
    });

    it('authenticates valid credentials and returns user plus tokens', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'BOB@example.com',
        password: 'SecretPass99!',
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user).toMatchObject({
        name: 'Bob Manager',
        email: 'bob@example.com',
        role: 'manager',
      });
      expect(res.body.data.user.passwordHash).toBeUndefined();
      expect(res.body.data.tokens.accessToken).toBeTruthy();
      expect(res.body.data.tokens.refreshToken).toBeTruthy();
    });

    it('rejects wrong password with 401 UNAUTHORIZED', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'bob@example.com',
        password: 'WrongPassword!',
      });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('rejects unknown email with 401 UNAUTHORIZED', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'nobody@example.com',
        password: 'SecretPass99!',
      });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('GET /api/auth/me', () => {
    it('returns current user profile for a valid Bearer access token', async () => {
      const registerRes = await request(app).post('/api/auth/register').send({
        name: 'Clara Member',
        email: 'clara@example.com',
        password: 'Password123!',
      });

      const { accessToken } = registerRes.body.data.tokens;
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user).toMatchObject({
        name: 'Clara Member',
        email: 'clara@example.com',
        role: 'member',
      });
    });

    it('rejects missing or invalid authorization headers with 401', async () => {
      const missingRes = await request(app).get('/api/auth/me');
      expect(missingRes.status).toBe(401);
      expect(missingRes.body.error.code).toBe('UNAUTHORIZED');

      const badTokenRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer invalid.jwt.token');
      expect(badTokenRes.status).toBe(401);
      expect(badTokenRes.body.error.code).toBe('UNAUTHORIZED');
    });

    it('rejects using a refresh token as an access token', async () => {
      const registerRes = await request(app).post('/api/auth/register').send({
        name: 'Dan Member',
        email: 'dan@example.com',
        password: 'Password123!',
      });

      const { refreshToken } = registerRes.body.data.tokens;
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${refreshToken}`);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('rejects token when user has been deleted', async () => {
      const registerRes = await request(app).post('/api/auth/register').send({
        name: 'Temp User',
        email: 'temp@example.com',
        password: 'Password123!',
      });

      const { accessToken } = registerRes.body.data.tokens;
      await User.deleteOne({ email: 'temp@example.com' });

      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('POST /api/auth/refresh', () => {
    it('rotates tokens when given a valid refresh token', async () => {
      const registerRes = await request(app).post('/api/auth/register').send({
        name: 'Eve Member',
        email: 'eve@example.com',
        password: 'Password123!',
      });

      const { refreshToken } = registerRes.body.data.tokens;
      const res = await request(app).post('/api/auth/refresh').send({ refreshToken });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user.email).toBe('eve@example.com');
      expect(typeof res.body.data.tokens.accessToken).toBe('string');
      expect(typeof res.body.data.tokens.refreshToken).toBe('string');
    });

    it('rejects using an access token or invalid string on /refresh', async () => {
      const registerRes = await request(app).post('/api/auth/register').send({
        name: 'Frank Member',
        email: 'frank@example.com',
        password: 'Password123!',
      });

      const { accessToken } = registerRes.body.data.tokens;
      const accessOnRefresh = await request(app)
        .post('/api/auth/refresh')
        .send({ refreshToken: accessToken });
      expect(accessOnRefresh.status).toBe(401);

      const invalidRes = await request(app)
        .post('/api/auth/refresh')
        .send({ refreshToken: 'tampered.token.value' });
      expect(invalidRes.status).toBe(401);
    });
  });
});
