import mongoose from 'mongoose';
import { connectDB, disconnectDB, getDatabaseStatus } from '../src/config/db';

describe('Database Connection Helper', () => {
  it('connectDB calls mongoose.connect with pooling options', async () => {
    const connectSpy = jest
      .spyOn(mongoose, 'connect')
      .mockResolvedValueOnce(mongoose);

    await connectDB('mongodb://127.0.0.1:27017/custom_db');

    expect(connectSpy).toHaveBeenCalledWith('mongodb://127.0.0.1:27017/custom_db', {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
    });
  });

  it('getDatabaseStatus maps mongoose readyState', () => {
    expect(getDatabaseStatus()).toBe('disconnected');
  });

  it('disconnectDB skips mongoose.disconnect when already disconnected', async () => {
    const disconnectSpy = jest
      .spyOn(mongoose, 'disconnect')
      .mockResolvedValueOnce(undefined);

    await disconnectDB();

    expect(disconnectSpy).not.toHaveBeenCalled();
  });
});
