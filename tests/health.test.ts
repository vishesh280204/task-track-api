import request from 'supertest';
import app from '../src/app';

describe('Health Check & Core App Middleware', () => {
  it('GET /api/health returns 200 with service status and metadata', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      status: 'ok',
      environment: 'test',
      database: {
        status: expect.stringMatching(/^(disconnected|connected|connecting|disconnecting)$/),
      },
    });
    expect(typeof res.body.data.uptime).toBe('number');
    expect(Number.isNaN(Date.parse(res.body.data.timestamp))).toBe(false);
  });

  it('includes security headers from helmet', async () => {
    const res = await request(app).get('/api/health');

    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('returns 404 structured error for unknown routes', async () => {
    const res = await request(app).get('/api/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: {
        message: 'Route GET /api/does-not-exist not found',
        code: 'NOT_FOUND',
      },
    });
  });

  it('returns 400 structured error for malformed JSON body', async () => {
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{"broken": ');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      success: false,
      error: {
        message: 'Malformed JSON request body',
        code: 'INVALID_JSON',
      },
    });
  });
});
