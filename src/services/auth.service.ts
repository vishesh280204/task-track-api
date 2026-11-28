import { User } from '../models/User';
import { AuthResult, PublicUser } from '../types/auth.types';
import { AppError } from '../utils/AppError';
import { LoginInput, RegisterInput } from '../validators/auth.validator';
import { generateTokens, verifyRefreshToken } from './token.service';

/**
 * Registers a new member account and returns public profile plus JWT pair.
 * Public registration is restricted to the 'member' role to prevent privilege escalation.
 */
export async function registerUser(input: RegisterInput): Promise<AuthResult> {
  if (input.role && input.role !== 'member') {
    throw AppError.forbidden('Managers cannot be created via public registration');
  }

  const existingUser = await User.findOne({ email: input.email });
  if (existingUser) {
    throw AppError.conflict('An account with this email already exists');
  }

  const user = await User.create({
    name: input.name,
    email: input.email,
    passwordHash: input.password,
    role: 'member',
  });

  const tokens = generateTokens({ id: user._id.toString(), role: user.role });

  return {
    user: user.toPublicJSON(),
    tokens,
  };
}

/**
 * Validates email and password credentials and returns user profile plus JWT pair.
 */
export async function loginUser(input: LoginInput): Promise<AuthResult> {
  const user = await User.findOne({ email: input.email }).select('+passwordHash');
  if (!user) {
    throw AppError.unauthorized('Invalid email or password');
  }

  const isPasswordValid = await user.comparePassword(input.password);
  if (!isPasswordValid) {
    throw AppError.unauthorized('Invalid email or password');
  }

  const tokens = generateTokens({ id: user._id.toString(), role: user.role });

  return {
    user: user.toPublicJSON(),
    tokens,
  };
}

/**
 * Exchanges a valid refresh token for a rotated access and refresh token pair.
 */
export async function refreshUserTokens(refreshToken: string): Promise<AuthResult> {
  const payload = verifyRefreshToken(refreshToken);

  const user = await User.findById(payload.sub);
  if (!user) {
    throw AppError.unauthorized('User no longer exists');
  }

  const tokens = generateTokens({ id: user._id.toString(), role: user.role });

  return {
    user: user.toPublicJSON(),
    tokens,
  };
}

/**
 * Loads the current authenticated user's public profile.
 */
export async function getCurrentUser(userId: string): Promise<PublicUser> {
  const user = await User.findById(userId);
  if (!user) {
    throw AppError.unauthorized('User no longer exists');
  }

  return user.toPublicJSON();
}
