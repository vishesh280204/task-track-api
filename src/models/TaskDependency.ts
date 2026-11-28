import mongoose, { Document, Schema } from 'mongoose';

export interface ITaskDependency extends Document {
  _id: mongoose.Types.ObjectId;
  task: mongoose.Types.ObjectId;
  blockedBy: mongoose.Types.ObjectId;
}

const taskDependencySchema = new Schema<ITaskDependency>({
  task: {
    type: Schema.Types.ObjectId,
    ref: 'Task',
    required: [true, 'Target task is required'],
  },
  blockedBy: {
    type: Schema.Types.ObjectId,
    ref: 'Task',
    required: [true, 'Blocking task is required'],
  },
});

taskDependencySchema.index({ task: 1, blockedBy: 1 }, { unique: true });
taskDependencySchema.index({ blockedBy: 1 });

export const TaskDependency = mongoose.model<ITaskDependency>(
  'TaskDependency',
  taskDependencySchema
);
