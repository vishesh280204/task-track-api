import mongoose from 'mongoose';
import { env } from './env';
import { DatabaseStatus } from '../types/api.types';

const READY_STATE_MAP: Record<number, DatabaseStatus> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

/**
 * Returns the current Mongoose connection state as a human-readable string.
 */
export function getDatabaseStatus(): DatabaseStatus {
  return READY_STATE_MAP[mongoose.connection.readyState] ?? 'disconnected';
}

/**
 * Connects to MongoDB using Mongoose with connection pooling configured.
 */
export async function connectDB(uri: string = env.MONGODB_URI): Promise<typeof mongoose> {
  return mongoose.connect(uri, {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 5000,
  });
}

/**
 * Gracefully closes the active Mongoose connection.
 */
export async function disconnectDB(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
