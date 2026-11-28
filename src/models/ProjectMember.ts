import mongoose, { Document, Schema } from 'mongoose';

export interface IProjectMember extends Document {
  _id: mongoose.Types.ObjectId;
  project: mongoose.Types.ObjectId;
  user: mongoose.Types.ObjectId;
  joinedAt: Date;
}

const projectMemberSchema = new Schema<IProjectMember>({
  project: {
    type: Schema.Types.ObjectId,
    ref: 'Project',
    required: [true, 'Project is required'],
  },
  user: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'User is required'],
  },
  joinedAt: {
    type: Date,
    default: Date.now,
  },
});

projectMemberSchema.index({ project: 1, user: 1 }, { unique: true });
projectMemberSchema.index({ user: 1 });

export const ProjectMember = mongoose.model<IProjectMember>(
  'ProjectMember',
  projectMemberSchema
);
