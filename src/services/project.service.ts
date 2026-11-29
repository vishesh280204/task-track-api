import mongoose, { FilterQuery } from 'mongoose';
import { Alert } from '../models/Alert';
import { IProject, Project } from '../models/Project';
import { ProjectMember } from '../models/ProjectMember';
import { Task } from '../models/Task';
import { TaskAssignment } from '../models/TaskAssignment';
import { IUser, User } from '../models/User';
import { AuthenticatedUser } from '../types/auth.types';
import {
  ProjectDTO,
  ProjectDetailDTO,
  ProjectMemberDTO,
  ProjectOwnerDTO,
} from '../types/project.types';
import { AppError } from '../utils/AppError';
import {
  CreateProjectInput,
  ListProjectsQuery,
  UpdateProjectInput,
} from '../validators/project.validator';
import { recordHistoryEntries, toHistoryUserSnapshot } from './history.service';

function isPopulatedUser(value: unknown): value is IUser {
  return (
    typeof value === 'object' &&
    value !== null &&
    '_id' in value &&
    'email' in value &&
    'name' in value
  );
}

function serializeOwner(owner: mongoose.Types.ObjectId | IUser): ProjectOwnerDTO {
  if (isPopulatedUser(owner)) {
    return {
      id: owner._id.toString(),
      name: owner.name,
      email: owner.email,
      role: owner.role,
    };
  }

  return {
    id: owner.toString(),
    name: 'Unknown User',
    email: '',
    role: 'member',
  };
}

function serializeProject(project: IProject): ProjectDTO {
  return {
    id: project._id.toString(),
    key: project.key,
    name: project.name,
    description: project.description,
    owner: serializeOwner(project.owner as mongoose.Types.ObjectId | IUser),
    archived: project.archived,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

/**
 * Returns all project IDs the given user belongs to via ProjectMember.
 */
export async function getMemberProjectIds(
  userId: string
): Promise<mongoose.Types.ObjectId[]> {
  const memberships = await ProjectMember.find({ user: userId }).select('project').lean();
  return memberships.map((membership) => membership.project);
}

/**
 * Checks whether the given user is a member of the specified project.
 */
export async function isProjectMember(
  projectId: string,
  userId: string
): Promise<boolean> {
  const exists = await ProjectMember.exists({ project: projectId, user: userId });
  return Boolean(exists);
}

/**
 * Loads a project by ID and enforces role-based visibility:
 * managers may access any project, whereas members must belong to the project.
 */
export async function assertProjectAccess(
  projectId: string,
  user: AuthenticatedUser
): Promise<IProject> {
  const project = await Project.findById(projectId);
  if (!project) {
    throw AppError.notFound('Project not found');
  }

  if (user.role !== 'manager') {
    const member = await isProjectMember(projectId, user.id);
    if (!member) {
      throw AppError.forbidden('You do not have access to this project');
    }
  }

  return project;
}

/**
 * Removes all task assignments for a user across tasks belonging to the given project
 * and records an immutable 'unassigned' history entry on each affected task.
 */
async function cascadeUnassignFromProjectTasks(
  projectId: string,
  userId: string,
  actorId: string
): Promise<void> {
  const projectTasks = await Task.find({ project: projectId }).select('_id').lean();
  if (projectTasks.length === 0) {
    return;
  }

  const taskIds = projectTasks.map((task) => task._id);
  const existingAssignments = await TaskAssignment.find({
    task: { $in: taskIds },
    user: userId,
  })
    .select('task')
    .lean();

  if (existingAssignments.length === 0) {
    return;
  }

  const [removedUser] = await Promise.all([
    User.findById(userId).select('name email'),
    TaskAssignment.deleteMany({
      _id: { $in: existingAssignments.map((assignment) => assignment._id) },
    }),
    Alert.deleteMany({
      task: { $in: existingAssignments.map((assignment) => assignment.task) },
      user: userId,
    }),
  ]);

  const targetSnapshot = removedUser
    ? toHistoryUserSnapshot(removedUser)
    : { id: userId, name: 'Unknown User', email: '' };

  await recordHistoryEntries(
    existingAssignments.map((assignment) => ({
      taskId: assignment.task,
      userId: actorId,
      action: 'unassigned',
      field: 'assignee',
      oldValue: targetSnapshot,
      newValue: null,
    }))
  );
}

/**
 * Creates a new project (manager-only) with unique key and validated owner.
 */
export async function createProject(
  input: CreateProjectInput,
  creatorId: string
): Promise<ProjectDTO> {
  const existing = await Project.findOne({ key: input.key });
  if (existing) {
    throw AppError.conflict(`Project with key "${input.key}" already exists`);
  }

  const ownerId = input.ownerId ?? creatorId;
  const owner = await User.findById(ownerId);
  if (!owner) {
    throw AppError.notFound('Specified project owner does not exist');
  }

  const project = await Project.create({
    key: input.key,
    name: input.name,
    description: input.description,
    owner: owner._id,
  });

  await project.populate('owner', 'name email role');
  return serializeProject(project);
}

/**
 * Lists projects visible to the current user. Archived projects are excluded
 * by default unless explicitly requested via query parameters.
 */
export async function listProjects(
  user: AuthenticatedUser,
  query: ListProjectsQuery
): Promise<ProjectDTO[]> {
  const filter: FilterQuery<IProject> = {};

  if (query.archived === 'true') {
    filter.archived = true;
  } else if (query.archived === 'false') {
    filter.archived = false;
  } else if (query.includeArchived !== 'true') {
    filter.archived = false;
  }

  if (user.role !== 'manager') {
    const projectIds = await getMemberProjectIds(user.id);
    filter._id = { $in: projectIds };
  }

  const projects = await Project.find(filter)
    .populate('owner', 'name email role')
    .sort({ createdAt: -1 });

  return projects.map(serializeProject);
}

/**
 * Fetches full details and member roster for a single accessible project.
 */
export async function getProjectById(
  projectId: string,
  user: AuthenticatedUser
): Promise<ProjectDetailDTO> {
  const project = await assertProjectAccess(projectId, user);
  await project.populate('owner', 'name email role');
  const members = await listProjectMembers(projectId, user);

  return {
    ...serializeProject(project),
    members,
  };
}

/**
 * Updates editable fields (key, name, description, owner) on a project.
 */
export async function updateProject(
  projectId: string,
  input: UpdateProjectInput
): Promise<ProjectDTO> {
  const project = await Project.findById(projectId);
  if (!project) {
    throw AppError.notFound('Project not found');
  }

  if (input.key !== undefined && input.key !== project.key) {
    const duplicate = await Project.findOne({
      key: input.key,
      _id: { $ne: project._id },
    });
    if (duplicate) {
      throw AppError.conflict(`Project with key "${input.key}" already exists`);
    }
    project.key = input.key;
  }

  if (input.name !== undefined) {
    project.name = input.name;
  }

  if (input.description !== undefined) {
    project.description = input.description;
  }

  if (input.ownerId !== undefined) {
    const newOwner = await User.findById(input.ownerId);
    if (!newOwner) {
      throw AppError.notFound('Specified project owner does not exist');
    }
    project.owner = newOwner._id;
  }

  await project.save();
  await project.populate('owner', 'name email role');
  return serializeProject(project);
}

/**
 * Sets a project's archived flag without modifying or deleting its tasks.
 */
export async function setProjectArchived(
  projectId: string,
  archived: boolean
): Promise<ProjectDTO> {
  const project = await Project.findByIdAndUpdate(
    projectId,
    { archived },
    { new: true }
  ).populate('owner', 'name email role');

  if (!project) {
    throw AppError.notFound('Project not found');
  }

  return serializeProject(project);
}

/**
 * Lists all members assigned to a project.
 */
export async function listProjectMembers(
  projectId: string,
  user: AuthenticatedUser
): Promise<ProjectMemberDTO[]> {
  await assertProjectAccess(projectId, user);

  const memberships = await ProjectMember.find({ project: projectId })
    .populate('user')
    .sort({ joinedAt: 1 });

  const result: ProjectMemberDTO[] = [];
  for (const membership of memberships) {
    if (isPopulatedUser(membership.user)) {
      result.push({
        user: membership.user.toPublicJSON(),
        joinedAt: membership.joinedAt,
      });
    }
  }

  return result;
}

/**
 * Adds a user to a project's member roster.
 */
export async function addProjectMember(
  projectId: string,
  userId: string
): Promise<ProjectMemberDTO> {
  const [project, targetUser] = await Promise.all([
    Project.findById(projectId),
    User.findById(userId),
  ]);

  if (!project) {
    throw AppError.notFound('Project not found');
  }
  if (!targetUser) {
    throw AppError.notFound('User not found');
  }

  const existing = await ProjectMember.findOne({ project: projectId, user: userId });
  if (existing) {
    throw AppError.conflict('User is already a member of this project');
  }

  const membership = await ProjectMember.create({
    project: projectId,
    user: userId,
  });

  return {
    user: targetUser.toPublicJSON(),
    joinedAt: membership.joinedAt,
  };
}

/**
 * Removes a user from a project and cascades unassignment from that project's tasks.
 */
export async function removeProjectMember(
  projectId: string,
  userId: string,
  actorId: string
): Promise<void> {
  const project = await Project.findById(projectId);
  if (!project) {
    throw AppError.notFound('Project not found');
  }

  const removed = await ProjectMember.findOneAndDelete({
    project: projectId,
    user: userId,
  });
  if (!removed) {
    throw AppError.notFound('User is not a member of this project');
  }

  await cascadeUnassignFromProjectTasks(projectId, userId, actorId);
}
