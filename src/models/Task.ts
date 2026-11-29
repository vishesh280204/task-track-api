import mongoose, { Document, Schema } from 'mongoose';
import { PreBlockedStatus, TaskPriority, TaskStatus } from '../types/task.types';

export interface ITask extends Document {
  _id: mongoose.Types.ObjectId;
  project: mongoose.Types.ObjectId;
  title: string;
  description: string;
  status: TaskStatus;
  preBlockedStatus: PreBlockedStatus | null;
  priority: TaskPriority;
  dueDate: Date | null;
  completedAt: Date | null;
  position: number;
  createdAt: Date;
  updatedAt: Date;
}

const taskSchema = new Schema<ITask>(
  {
    project: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      required: [true, 'Project is required'],
    },
    title: {
      type: String,
      required: [true, 'Task title is required'],
      trim: true,
      minlength: [2, 'Task title must be at least 2 characters'],
      maxlength: [200, 'Task title cannot exceed 200 characters'],
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: [5000, 'Task description cannot exceed 5000 characters'],
    },
    status: {
      type: String,
      enum: ['Backlog', 'InProgress', 'InReview', 'Done', 'Blocked'],
      default: 'Backlog',
      required: true,
    },
    preBlockedStatus: {
      type: String,
      enum: ['InProgress', 'InReview'],
      default: null,
    },
    priority: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      default: 'Medium',
      required: true,
    },
    dueDate: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    position: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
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

taskSchema.index({ project: 1, status: 1 });
taskSchema.index({ dueDate: 1, status: 1 });
taskSchema.index({ project: 1, position: 1, createdAt: -1 });
taskSchema.index({ project: 1, updatedAt: -1 });

export const Task = mongoose.model<ITask>('Task', taskSchema);
