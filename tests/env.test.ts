import { parseEnv } from '../src/config/env';

describe('Environment Configuration (parseEnv)', () => {
  it('parses valid environment variables with defaults', () => {
    const parsed = parseEnv({
      MONGODB_URI: 'mongodb://127.0.0.1:27017/task_track',
    });

    expect(parsed.NODE_ENV).toBe('development');
    expect(parsed.PORT).toBe(5000);
    expect(parsed.MONGODB_URI).toBe('mongodb://127.0.0.1:27017/task_track');
    expect(parsed.corsOrigins).toEqual(['http://localhost:5173']);
  });

  it('splits comma-separated CORS origins cleanly', () => {
    const parsed = parseEnv({
      NODE_ENV: 'production',
      PORT: '8080',
      MONGODB_URI: 'mongodb+srv://cluster.mongodb.net/task_track',
      CORS_ORIGIN: 'https://app.example.com, https://admin.example.com',
    });

    expect(parsed.PORT).toBe(8080);
    expect(parsed.corsOrigins).toEqual([
      'https://app.example.com',
      'https://admin.example.com',
    ]);
  });

  it('throws a clear error when MONGODB_URI is missing or invalid', () => {
    expect(() => parseEnv({})).toThrow('Invalid environment configuration');
    expect(() => parseEnv({ MONGODB_URI: 'http://not-mongo' })).toThrow(
      'MONGODB_URI must start with mongodb:// or mongodb+srv://'
    );
  });

  it('throws a clear error when PORT is invalid', () => {
    expect(() =>
      parseEnv({
        PORT: 'not-a-port',
        MONGODB_URI: 'mongodb://127.0.0.1:27017/task_track',
      })
    ).toThrow('Invalid environment configuration');
  });
});
