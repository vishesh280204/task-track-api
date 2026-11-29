import mongoose, { Document, Schema } from 'mongoose';

export interface IAlert extends Document {
  _id: mongoose.Types.ObjectId;
  task: mongoose.Types.ObjectId;
  user: mongoose.Types.ObjectId;
  dismissed: boolean;
  dueDateSnapshot: Date;
  createdAt: Date;
}

const alertSchema = new Schema<IAlert>(
  {
    task: {
      type: Schema.Types.ObjectId,
      ref: 'Task',
      required: [true, 'Task is required'],
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'User is required'],
    },
    dismissed: {
      type: Boolean,
      default: false,
      required: true,
    },
    dueDateSnapshot: {
      type: Date,
      required: [true, 'Due date snapshot is required'],
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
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

alertSchema.index({ task: 1, user: 1 }, { unique: true });
alertSchema.index({ user: 1, dismissed: 1 });

export const Alert = mongoose.model<IAlert>('Alert', alertSchema);
