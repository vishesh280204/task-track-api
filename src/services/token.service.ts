import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { AuthTokens, TokenPayload, UserRole } from '../types/auth.types';
import { AppError } from '../utils/AppError';

interface JwtRawPayload {
  sub?: unknown;
  role?: unknown;
  type?: unknown;
}

function isValidRole(value: unknown): value is UserRole {
  return value === 'manager' || value === 'member';
}

function parseTokenPayload(decoded: string | jwt.JwtPayload, expectedType: 'access' | 'refresh'): TokenPayload {
  if (typeof decoded === 'string') {
    throw AppError.unauthorized(`Invalid ${expectedType} token`);
  }

  const raw = decoded as JwtRawPayload;
  if (
    typeof raw.sub !== 'string' ||
    !raw.sub ||
    !isValidRole(raw.role) ||
    raw.type !== expectedType
  ) {
    throw AppError.unauthorized(`Invalid ${expectedType} token`);
  }

  return {
    sub: raw.sub,
    role: raw.role,
    type: expectedType,
  };
}

/**
 * Generates a signed access and refresh JWT pair for an authenticated user.
 */
export function generateTokens(user: { id: string; role: UserRole }): AuthTokens {
  const accessOptions: SignOptions = {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn'],
  };
  const refreshOptions: SignOptions = {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN as SignOptions['expiresIn'],
  };

  const accessToken = jwt.sign(
    { sub: user.id, role: user.role, type: 'access' },
    env.JWT_SECRET,
    accessOptions
  );

  const refreshToken = jwt.sign(
    { sub: user.id, role: user.role, type: 'refresh' },
    env.JWT_REFRESH_SECRET,
    refreshOptions
  );

  return { accessToken, refreshToken };
}

/**
 * Verifies an access JWT and returns its typed payload.
 */
export function verifyAccessToken(token: string): TokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    return parseTokenPayload(decoded, 'access');
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw AppError.unauthorized('Invalid or expired access token');
  }
}

/**
 * Verifies a refresh JWT and returns its typed payload.
 */
export function verifyRefreshToken(token: string): TokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET);
    return parseTokenPayload(decoded, 'refresh');
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw AppError.unauthorized('Invalid or expired refresh token');
  }
}
