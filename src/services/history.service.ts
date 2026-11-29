import mongoose from 'mongoose';
import { HistoryEntry, IHistoryEntry } from '../models/HistoryEntry';
import { IUser } from '../models/User';
import { PublicUser } from '../types/auth.types';
import {
  HistoryEntryDTO,
  HistoryUserSnapshot,
  RecordHistoryInput,
} from '../types/history.types';

function isPopulatedUser(value: unknown): value is IUser {
  return (
    typeof value === 'object' &&
    value !== null &&
    '_id' in value &&
    'email' in value &&
    'name' in value
  );
}

/**
 * Formats a user document into a compact immutable snapshot stored inside
 * assigned/unassigned history payloads so timelines keep identity context.
 */
export function toHistoryUserSnapshot(
  user: Pick<IUser, '_id' | 'name' | 'email'>
): HistoryUserSnapshot {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
  };
}

function serializeActor(
  userField: mongoose.Types.ObjectId | IUser,
  fallbackTimestamp: Date
): PublicUser {
  if (isPopulatedUser(userField)) {
    return userField.toPublicJSON();
  }

  return {
    id: userField.toString(),
    name: 'Unknown User',
    email: '',
    role: 'member',
    createdAt: fallbackTimestamp,
    updatedAt: fallbackTimestamp,
  };
}

export function serializeHistoryEntry(entry: IHistoryEntry): HistoryEntryDTO {
  return {
    id: entry._id.toString(),
    taskId: entry.task.toString(),
    user: serializeActor(
      entry.user as mongoose.Types.ObjectId | IUser,
      entry.createdAt
    ),
    action: entry.action,
    field: entry.field ?? null,
    oldValue: entry.oldValue ?? null,
    newValue: entry.newValue ?? null,
    comment: entry.comment ?? null,
    createdAt: entry.createdAt,
  };
}

/**
 * Appends a single immutable history entry (mutation event or comment) and returns its DTO.
 */
export async function recordHistoryEntry(
  input: RecordHistoryInput
): Promise<HistoryEntryDTO> {
  const entry = await HistoryEntry.create({
    task: input.taskId,
    user: input.userId,
    action: input.action,
    field: input.field ?? null,
    oldValue: input.oldValue ?? null,
    newValue: input.newValue ?? null,
    comment: input.comment ?? null,
  });

  await entry.populate('user');
  return serializeHistoryEntry(entry);
}

/**
 * Appends multiple immutable history entries in creation order (no-op when empty).
 */
export async function recordHistoryEntries(
  inputs: RecordHistoryInput[]
): Promise<void> {
  if (inputs.length === 0) {
    return;
  }

  await HistoryEntry.insertMany(
    inputs.map((input) => ({
      task: input.taskId,
      user: input.userId,
      action: input.action,
      field: input.field ?? null,
      oldValue: input.oldValue ?? null,
      newValue: input.newValue ?? null,
      comment: input.comment ?? null,
    }))
  );
}

/**
 * Lists the full chronological timeline for a task (oldest entry first).
 */
export async function listHistoryEntriesByTask(
  taskId: string | mongoose.Types.ObjectId
): Promise<HistoryEntryDTO[]> {
  const entries = await HistoryEntry.find({ task: taskId })
    .populate('user')
    .sort({ createdAt: 1, _id: 1 });

  return entries.map(serializeHistoryEntry);
}
