import mongoose from 'mongoose';
import { ProjectMember } from '../models/ProjectMember';
import { Task } from '../models/Task';
import { TaskAssignment } from '../models/TaskAssignment';
import { User } from '../models/User';
import { AuthenticatedUser } from '../types/auth.types';
import {
  AssigneeBreakdownItem,
  DashboardStatsDTO,
  StatusBreakdown,
  WeeklyCompletionPoint,
} from '../types/dashboard.types';
import { TaskStatus } from '../types/task.types';
import { DashboardQuery } from '../validators/dashboard.validator';
import { resolveVisibleProjectIds } from './taskQuery.service';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_WEEK = 7 * MS_PER_DAY;
const WEEKS_IN_CHART = 8;

/**
 * Returns the Monday 00:00:00.000 UTC start of the ISO-8601 week containing `date`.
 */
export function getIsoWeekStart(date: Date): Date {
  const start = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  );
  const day = start.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  start.setUTCDate(start.getUTCDate() + diffToMonday);
  return start;
}

/**
 * Formats a Date into an ISO-8601 week label matching MongoDB's `%G-W%V` (e.g. "2026-W48").
 */
export function formatIsoWeekKey(date: Date): string {
  const weekStart = getIsoWeekStart(date);
  const thursday = new Date(weekStart.getTime() + 3 * MS_PER_DAY);
  const isoYear = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const firstWeekStart = getIsoWeekStart(jan4);
  const weekNumber =
    Math.round((weekStart.getTime() - firstWeekStart.getTime()) / MS_PER_WEEK) + 1;
  return `${isoYear}-W${String(weekNumber).padStart(2, '0')}`;
}

/**
 * Builds an ordered list of the last `weekCount` ISO weeks ending with the week
 * containing `referenceDate`.
 */
export function buildLastWeekBuckets(
  referenceDate: Date,
  weekCount: number = WEEKS_IN_CHART
): Array<{ week: string; weekStart: Date }> {
  const currentWeekStart = getIsoWeekStart(referenceDate);
  const buckets: Array<{ week: string; weekStart: Date }> = [];

  for (let offset = weekCount - 1; offset >= 0; offset -= 1) {
    const weekStart = new Date(currentWeekStart.getTime() - offset * MS_PER_WEEK);
    buckets.push({
      week: formatIsoWeekKey(weekStart),
      weekStart,
    });
  }

  return buckets;
}

function createEmptyStatusBreakdown(): StatusBreakdown {
  return {
    Backlog: 0,
    InProgress: 0,
    InReview: 0,
    Done: 0,
    Blocked: 0,
  };
}

interface TaskFacetAggregateRow {
  openTasks: Array<{ count: number }>;
  overdueTasks: Array<{ count: number }>;
  dueThisWeek: Array<{ count: number }>;
  completedThisWeek: Array<{ count: number }>;
  byStatus: Array<{ _id: TaskStatus; count: number }>;
  weeklyCompletions: Array<{ _id: string; count: number }>;
}

interface AssigneeAggregateRow {
  _id: mongoose.Types.ObjectId;
  taskCount: number;
  openTaskCount: number;
  overdueTaskCount: number;
}

async function computeAssigneeBreakdown(
  visibleProjectIds: mongoose.Types.ObjectId[],
  now: Date
): Promise<AssigneeBreakdownItem[]> {
  const [assigneeCounts, memberUserIds] = await Promise.all([
    TaskAssignment.aggregate<AssigneeAggregateRow>([
      {
        $lookup: {
          from: Task.collection.name,
          localField: 'task',
          foreignField: '_id',
          as: 'taskDoc',
        },
      },
      { $unwind: '$taskDoc' },
      {
        $match: {
          'taskDoc.project': { $in: visibleProjectIds },
        },
      },
      {
        $group: {
          _id: '$user',
          taskCount: { $sum: 1 },
          openTaskCount: {
            $sum: {
              $cond: [{ $ne: ['$taskDoc.status', 'Done'] }, 1, 0],
            },
          },
          overdueTaskCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ['$taskDoc.status', 'Done'] },
                    { $ne: ['$taskDoc.dueDate', null] },
                    { $lt: ['$taskDoc.dueDate', now] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    ProjectMember.find({ project: { $in: visibleProjectIds } }).distinct('user'),
  ]);

  const countsByUserId = new Map<string, AssigneeAggregateRow>();
  for (const row of assigneeCounts) {
    countsByUserId.set(row._id.toString(), row);
  }

  const uniqueUserIds = new Set<string>();
  for (const id of memberUserIds) {
    uniqueUserIds.add(id.toString());
  }
  for (const row of assigneeCounts) {
    uniqueUserIds.add(row._id.toString());
  }

  if (uniqueUserIds.size === 0) {
    return [];
  }

  const users = await User.find({
    _id: { $in: Array.from(uniqueUserIds) },
  });

  const items: AssigneeBreakdownItem[] = users.map((userDoc) => {
    const counts = countsByUserId.get(userDoc._id.toString());
    return {
      user: userDoc.toPublicJSON(),
      taskCount: counts?.taskCount ?? 0,
      openTaskCount: counts?.openTaskCount ?? 0,
      overdueTaskCount: counts?.overdueTaskCount ?? 0,
    };
  });

  items.sort((a, b) => {
    if (b.openTaskCount !== a.openTaskCount) {
      return b.openTaskCount - a.openTaskCount;
    }
    if (b.taskCount !== a.taskCount) {
      return b.taskCount - a.taskCount;
    }
    return a.user.name.localeCompare(b.user.name);
  });

  return items;
}

/**
 * Computes aggregated dashboard headline counts, status breakdown, assignee
 * workload breakdown, and 8-week completion trend scoped to visible projects.
 */
export async function getDashboardStats(
  user: AuthenticatedUser,
  query: DashboardQuery,
  referenceNow: Date = new Date()
): Promise<DashboardStatsDTO> {
  const weekBuckets = buildLastWeekBuckets(referenceNow, WEEKS_IN_CHART);
  const currentWeekStart = getIsoWeekStart(referenceNow);
  const nextWeekStart = new Date(currentWeekStart.getTime() + MS_PER_WEEK);
  const eightWeeksStart = weekBuckets[0].weekStart;

  const visibleProjectIds = await resolveVisibleProjectIds(
    user,
    query.project,
    query.includeArchived === 'true'
  );

  if (visibleProjectIds.length === 0) {
    return {
      openTasks: 0,
      overdueTasks: 0,
      dueThisWeek: 0,
      completedThisWeek: 0,
      byStatus: createEmptyStatusBreakdown(),
      byAssignee: [],
      weeklyCompletions: weekBuckets.map((bucket) => ({
        week: bucket.week,
        weekStart: bucket.weekStart.toISOString(),
        count: 0,
      })),
    };
  }

  const [facetResults, byAssignee] = await Promise.all([
    Task.aggregate<TaskFacetAggregateRow>([
      {
        $match: {
          project: { $in: visibleProjectIds },
        },
      },
      {
        $facet: {
          openTasks: [
            { $match: { status: { $ne: 'Done' } } },
            { $count: 'count' },
          ],
          overdueTasks: [
            {
              $match: {
                status: { $ne: 'Done' },
                dueDate: { $ne: null, $lt: referenceNow },
              },
            },
            { $count: 'count' },
          ],
          dueThisWeek: [
            {
              $match: {
                status: { $ne: 'Done' },
                dueDate: { $gte: currentWeekStart, $lt: nextWeekStart },
              },
            },
            { $count: 'count' },
          ],
          completedThisWeek: [
            {
              $match: {
                status: 'Done',
                completedAt: { $gte: currentWeekStart, $lt: nextWeekStart },
              },
            },
            { $count: 'count' },
          ],
          byStatus: [
            {
              $group: {
                _id: '$status',
                count: { $sum: 1 },
              },
            },
          ],
          weeklyCompletions: [
            {
              $match: {
                status: 'Done',
                completedAt: { $gte: eightWeeksStart, $lt: nextWeekStart },
              },
            },
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: '%G-W%V',
                    date: '$completedAt',
                  },
                },
                count: { $sum: 1 },
              },
            },
          ],
        },
      },
    ]),
    computeAssigneeBreakdown(visibleProjectIds, referenceNow),
  ]);

  const facet = facetResults[0];
  const byStatus = createEmptyStatusBreakdown();
  for (const row of facet?.byStatus ?? []) {
    if (row._id in byStatus) {
      byStatus[row._id] = row.count;
    }
  }

  const completionsByWeek = new Map<string, number>();
  for (const row of facet?.weeklyCompletions ?? []) {
    completionsByWeek.set(row._id, row.count);
  }

  const weeklyCompletions: WeeklyCompletionPoint[] = weekBuckets.map((bucket) => ({
    week: bucket.week,
    weekStart: bucket.weekStart.toISOString(),
    count: completionsByWeek.get(bucket.week) ?? 0,
  }));

  return {
    openTasks: facet?.openTasks[0]?.count ?? 0,
    overdueTasks: facet?.overdueTasks[0]?.count ?? 0,
    dueThisWeek: facet?.dueThisWeek[0]?.count ?? 0,
    completedThisWeek: facet?.completedThisWeek[0]?.count ?? 0,
    byStatus,
    byAssignee,
    weeklyCompletions,
  };
}
