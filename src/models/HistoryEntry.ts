import mongoose, { Document, Schema } from 'mongoose';
import { HistoryAction } from '../types/history.types';
import { AppError } from '../utils/AppError';

export interface IHistoryEntry extends Document {
  _id: mongoose.Types.ObjectId;
  task: mongoose.Types.ObjectId;
  user: mongoose.Types.ObjectId;
  action: HistoryAction;
  field: string | null;
  oldValue: unknown;
  newValue: unknown;
  comment: string | null;
  createdAt: Date;
}

const HISTORY_ACTIONS: HistoryAction[] = [
  'created',
  'status_change',
  'field_change',
  'assigned',
  'unassigned',
  'comment',
];

const IMMUTABLE_MESSAGE =
  'History entries are immutable and cannot be modified or deleted';

const historyEntrySchema = new Schema<IHistoryEntry>(
  {
    task: {
      type: Schema.Types.ObjectId,
      ref: 'Task',
      required: [true, 'Task is required'],
      immutable: true,
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Actor user is required'],
      immutable: true,
    },
    action: {
      type: String,
      enum: HISTORY_ACTIONS,
      required: [true, 'History action is required'],
      immutable: true,
    },
    field: {
      type: String,
      default: null,
      immutable: true,
    },
    oldValue: {
      type: Schema.Types.Mixed,
      default: null,
      immutable: true,
    },
    newValue: {
      type: Schema.Types.Mixed,
      default: null,
      immutable: true,
    },
    comment: {
      type: String,
      trim: true,
      maxlength: [2000, 'Comment cannot exceed 2000 characters'],
      default: null,
      immutable: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
      immutable: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

historyEntrySchema.index({ task: 1, createdAt: 1 });

// Defense-in-depth immutability guards (in addition to exposing zero update/delete routes).
function createImmutableError(): AppError {
  return new AppError(IMMUTABLE_MESSAGE, 403, 'HISTORY_IMMUTABLE');
}

historyEntrySchema.pre('save', async function preventHistoryUpdate() {
  if (!this.isNew) {
    throw createImmutableError();
  }
});

async function preventHistoryMutationQuery(): Promise<never> {
  throw createImmutableError();
}

historyEntrySchema.pre(
  [
    'updateOne',
    'updateMany',
    'findOneAndUpdate',
    'replaceOne',
    'deleteOne',
    'deleteMany',
    'findOneAndDelete',
  ],
  preventHistoryMutationQuery
);

export const HistoryEntry = mongoose.model<IHistoryEntry>(
  'HistoryEntry',
  historyEntrySchema
);
