import mongoose, { PipelineStage } from 'mongoose';
import { Project } from '../models/Project';
import { Task } from '../models/Task';
import { TaskAssignment } from '../models/TaskAssignment';
import { AuthenticatedUser } from '../types/auth.types';
import { PaginatedTasksResult, TaskDTO } from '../types/task.types';
import { ListTasksQuery } from '../validators/task.validator';
import { getMemberProjectIds } from './project.service';
import { serializeTasksBatch } from './task.service';

interface TaskAggregateSpec {
  match: Record<string, unknown>;
  sortStage: Record<string, 1 | -1>;
  needsPriorityRank: boolean;
  needsDueDateOrder: boolean;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function resolveVisibleProjectIds(
  user: AuthenticatedUser,
  requestedProjectId?: string,
  includeArchived = false
): Promise<mongoose.Types.ObjectId[]> {
  const projectFilter: Record<string, unknown> = {};

  if (!includeArchived) {
    projectFilter.archived = false;
  }

  if (user.role !== 'manager') {
    const memberProjectIds = await getMemberProjectIds(user.id);
    if (memberProjectIds.length === 0) {
      return [];
    }

    if (requestedProjectId) {
      const hasAccess = memberProjectIds.some(
        (id) => id.toString() === requestedProjectId
      );
      if (!hasAccess) {
        return [];
      }
      projectFilter._id = new mongoose.Types.ObjectId(requestedProjectId);
    } else {
      projectFilter._id = { $in: memberProjectIds };
    }
  } else if (requestedProjectId) {
    projectFilter._id = new mongoose.Types.ObjectId(requestedProjectId);
  }

  const projects = await Project.find(projectFilter).select('_id').lean();
  return projects.map((project) => project._id);
}

/**
 * Builds the MongoDB aggregation match and sort stages for task queries,
 * enforcing role visibility, archived-project hiding, and filter combinations.
 */
async function buildTaskAggregateSpec(
  user: AuthenticatedUser,
  query: ListTasksQuery
): Promise<TaskAggregateSpec | null> {
  const includeArchived = query.includeArchived === 'true';
  const visibleProjectIds = await resolveVisibleProjectIds(
    user,
    query.project,
    includeArchived
  );

  if (visibleProjectIds.length === 0) {
    return null;
  }

  const andConditions: Record<string, unknown>[] = [
    { project: { $in: visibleProjectIds } },
  ];

  if (query.status && query.status.length > 0) {
    andConditions.push({ status: { $in: query.status } });
  }

  if (query.priority && query.priority.length > 0) {
    andConditions.push({ priority: { $in: query.priority } });
  }

  if (query.search) {
    const pattern = new RegExp(escapeRegex(query.search), 'i');
    andConditions.push({
      $or: [{ title: pattern }, { description: pattern }],
    });
  }

  if (query.assignee) {
    const assignments = await TaskAssignment.find({
      user: new mongoose.Types.ObjectId(query.assignee),
    })
      .select('task')
      .lean();
    const assignedTaskIds = assignments.map((assignment) => assignment.task);
    if (assignedTaskIds.length === 0) {
      return null;
    }
    andConditions.push({ _id: { $in: assignedTaskIds } });
  }

  const now = new Date();
  if (query.overdue === 'true') {
    andConditions.push({
      dueDate: { $ne: null, $lt: now },
      status: { $ne: 'Done' },
    });
  } else if (query.overdue === 'false') {
    andConditions.push({
      $or: [
        { dueDate: null },
        { dueDate: { $gte: now } },
        { status: 'Done' },
      ],
    });
  }

  const match =
    andConditions.length === 1 ? andConditions[0] : { $and: andConditions };

  const direction: 1 | -1 = query.sortOrder === 'asc' ? 1 : -1;

  if (query.sortBy === 'priority') {
    return {
      match,
      sortStage: { priorityRank: direction, updatedAt: -1, _id: 1 },
      needsPriorityRank: true,
      needsDueDateOrder: false,
    };
  }

  if (query.sortBy === 'dueDate') {
    return {
      match,
      sortStage: { hasDueDate: -1, dueDate: direction, updatedAt: -1, _id: 1 },
      needsPriorityRank: false,
      needsDueDateOrder: true,
    };
  }

  return {
    match,
    sortStage: { updatedAt: direction, _id: 1 },
    needsPriorityRank: false,
    needsDueDateOrder: false,
  };
}

function buildPrePaginationStages(spec: TaskAggregateSpec): PipelineStage[] {
  const stages: PipelineStage[] = [{ $match: spec.match }];

  if (spec.needsPriorityRank) {
    stages.push({
      $addFields: {
        priorityRank: {
          $switch: {
            branches: [
              { case: { $eq: ['$priority', 'Critical'] }, then: 4 },
              { case: { $eq: ['$priority', 'High'] }, then: 3 },
              { case: { $eq: ['$priority', 'Medium'] }, then: 2 },
            ],
            default: 1,
          },
        },
      },
    });
  }

  if (spec.needsDueDateOrder) {
    stages.push({
      $addFields: {
        hasDueDate: {
          $cond: [{ $ne: ['$dueDate', null] }, 1, 0],
        },
      },
    });
  }

  stages.push({ $sort: spec.sortStage });
  return stages;
}

async function hydrateOrderedTasks(orderedIds: mongoose.Types.ObjectId[]): Promise<TaskDTO[]> {
  if (orderedIds.length === 0) {
    return [];
  }

  const docs = await Task.find({ _id: { $in: orderedIds } }).populate(
    'project',
    'key name archived'
  );
  const byId = new Map(docs.map((doc) => [doc._id.toString(), doc]));
  const orderedDocs = orderedIds
    .map((id) => byId.get(id.toString()))
    .filter((doc): doc is NonNullable<typeof doc> => doc !== undefined);

  return serializeTasksBatch(orderedDocs);
}

/**
 * Queries tasks globally across all visible projects with server-side search,
 * filtering, semantic sorting, and pagination.
 */
export async function queryTasks(
  user: AuthenticatedUser,
  query: ListTasksQuery
): Promise<PaginatedTasksResult> {
  const spec = await buildTaskAggregateSpec(user, query);
  if (!spec) {
    return {
      tasks: [],
      total: 0,
      page: query.page,
      limit: query.limit,
      totalPages: 0,
    };
  }

  const skip = (query.page - 1) * query.limit;
  const baseStages = buildPrePaginationStages(spec);

  const [facetResult] = await Task.aggregate<{
    items: Array<{ _id: mongoose.Types.ObjectId }>;
    totalCount: Array<{ count: number }>;
  }>([
    ...baseStages,
    {
      $facet: {
        items: [{ $skip: skip }, { $limit: query.limit }, { $project: { _id: 1 } }],
        totalCount: [{ $count: 'count' }],
      },
    },
  ]);

  const total = facetResult?.totalCount[0]?.count ?? 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);
  const orderedIds = (facetResult?.items ?? []).map((item) => item._id);
  const tasks = await hydrateOrderedTasks(orderedIds);

  return {
    tasks,
    total,
    page: query.page,
    limit: query.limit,
    totalPages,
  };
}

/**
 * Returns all matching tasks without pagination for CSV export (Module 08).
 */
export async function queryAllFilteredTasks(
  user: AuthenticatedUser,
  query: ListTasksQuery
): Promise<TaskDTO[]> {
  const spec = await buildTaskAggregateSpec(user, query);
  if (!spec) {
    return [];
  }

  const baseStages = buildPrePaginationStages(spec);
  const items = await Task.aggregate<{ _id: mongoose.Types.ObjectId }>([
    ...baseStages,
    { $project: { _id: 1 } },
  ]);

  return hydrateOrderedTasks(items.map((item) => item._id));
}
