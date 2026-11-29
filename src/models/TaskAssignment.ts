import mongoose, { Document, Schema } from 'mongoose';

export interface ITaskAssignment extends Document {
  _id: mongoose.Types.ObjectId;
  task: mongoose.Types.ObjectId;
  user: mongoose.Types.ObjectId;
  assignedAt: Date;
}

const taskAssignmentSchema = new Schema<ITaskAssignment>({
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
  assignedAt: {
    type: Date,
    default: Date.now,
  },
});

taskAssignmentSchema.index({ task: 1, user: 1 }, { unique: true });
taskAssignmentSchema.index({ user: 1 });

export const TaskAssignment = mongoose.model<ITaskAssignment>(
  'TaskAssignment',
  taskAssignmentSchema
);
