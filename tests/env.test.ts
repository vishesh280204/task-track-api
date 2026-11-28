import { parseEnv } from '../src/config/env';

const BASE_ENV = {
  MONGODB_URI: 'mongodb://127.0.0.1:27017/task_track',
  JWT_SECRET: 'test_access_secret_key_123456',
  JWT_REFRESH_SECRET: 'test_refresh_secret_key_123456',
};

describe('Environment Configuration (parseEnv)', () => {
  it('parses valid environment variables with defaults', () => {
    const parsed = parseEnv(BASE_ENV);

    expect(parsed.NODE_ENV).toBe('development');
    expect(parsed.PORT).toBe(5000);
    expect(parsed.MONGODB_URI).toBe('mongodb://127.0.0.1:27017/task_track');
    expect(parsed.corsOrigins).toEqual(['http://localhost:5173']);
    expect(parsed.JWT_ACCESS_EXPIRES_IN).toBe('15m');
    expect(parsed.JWT_REFRESH_EXPIRES_IN).toBe('7d');
    expect(parsed.BCRYPT_SALT_ROUNDS).toBe(10);
  });

  it('splits comma-separated CORS origins cleanly', () => {
    const parsed = parseEnv({
      ...BASE_ENV,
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
    expect(() =>
      parseEnv({
        JWT_SECRET: BASE_ENV.JWT_SECRET,
        JWT_REFRESH_SECRET: BASE_ENV.JWT_REFRESH_SECRET,
      })
    ).toThrow('Invalid environment configuration');

    expect(() =>
      parseEnv({
        ...BASE_ENV,
        MONGODB_URI: 'http://not-mongo',
      })
    ).toThrow('MONGODB_URI must start with mongodb:// or mongodb+srv://');
  });

  it('throws a clear error when PORT is invalid', () => {
    expect(() =>
      parseEnv({
        ...BASE_ENV,
        PORT: 'not-a-port',
      })
    ).toThrow('Invalid environment configuration');
  });

  it('throws a clear error when JWT secrets are missing or too short', () => {
    expect(() =>
      parseEnv({
        MONGODB_URI: BASE_ENV.MONGODB_URI,
      })
    ).toThrow('Invalid environment configuration');

    expect(() =>
      parseEnv({
        ...BASE_ENV,
        JWT_SECRET: 'too_short',
      })
    ).toThrow('JWT_SECRET must be at least 16 characters');
  });
});
