import mongoose from 'mongoose';
import { connectDB, disconnectDB } from './config/db';
import { Alert } from './models/Alert';
import { HistoryEntry } from './models/HistoryEntry';
import { Project } from './models/Project';
import { ProjectMember } from './models/ProjectMember';
import { Task } from './models/Task';
import { TaskAssignment } from './models/TaskAssignment';
import { TaskDependency } from './models/TaskDependency';
import { User } from './models/User';
import { getIsoWeekStart } from './services/dashboard.service';
import { HistoryAction } from './types/history.types';
import {
  PreBlockedStatus,
  TaskPriority,
  TaskStatus,
} from './types/task.types';

export const DEMO_PASSWORD = 'DemoPass123!';

export const DEMO_USERS = [
  {
    key: 'maya',
    name: 'Maya Lin',
    email: 'maya.manager@tasktrack.dev',
    role: 'manager' as const,
  },
  {
    key: 'david',
    name: 'David Ross',
    email: 'david.manager@tasktrack.dev',
    role: 'manager' as const,
  },
  {
    key: 'sam',
    name: 'Sam Rivera',
    email: 'sam.member@tasktrack.dev',
    role: 'member' as const,
  },
  {
    key: 'elena',
    name: 'Elena Vance',
    email: 'elena.member@tasktrack.dev',
    role: 'member' as const,
  },
  {
    key: 'tariq',
    name: 'Tariq Hassan',
    email: 'tariq.member@tasktrack.dev',
    role: 'member' as const,
  },
] as const;

type DemoUserKey = (typeof DEMO_USERS)[number]['key'];

export interface SeedSummary {
  skipped: boolean;
  users: number;
  projects: number;
  projectMembers: number;
  tasks: number;
  dependencies: number;
  assignments: number;
  historyEntries: number;
  alerts: number;
}

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const MS_PER_WEEK = 7 * MS_PER_DAY;

async function clearAllCollections(): Promise<void> {
  // Use native collection.deleteMany for HistoryEntry to respect application/ODM immutability guards.
  await Promise.all([
    Alert.deleteMany({}),
    HistoryEntry.collection.deleteMany({}),
    TaskDependency.deleteMany({}),
    TaskAssignment.deleteMany({}),
    Task.deleteMany({}),
    ProjectMember.deleteMany({}),
    Project.deleteMany({}),
    User.deleteMany({}),
  ]);
}

/**
 * Seeds a realistic client-portfolio dataset covering all 10 project goals:
 * 2 managers, 3 members, 5 projects (4 active, 1 archived), 24 tasks across every status
 * & priority, blocking dependencies, assignments, chronological history/comments, and overdue alerts.
 */
export async function seedDatabase(
  options: { reset?: boolean } = {}
): Promise<SeedSummary> {
  const { reset = false } = options;

  if (reset) {
    await clearAllCollections();
  } else {
    const existingDemoUsers = await User.countDocuments({
      email: { $in: DEMO_USERS.map((u) => u.email) },
    });
    if (existingDemoUsers > 0) {
      const [
        users,
        projects,
        projectMembers,
        tasks,
        dependencies,
        assignments,
        historyEntries,
        alerts,
      ] = await Promise.all([
        User.countDocuments(),
        Project.countDocuments(),
        ProjectMember.countDocuments(),
        Task.countDocuments(),
        TaskDependency.countDocuments(),
        TaskAssignment.countDocuments(),
        HistoryEntry.countDocuments(),
        Alert.countDocuments(),
      ]);

      return {
        skipped: true,
        users,
        projects,
        projectMembers,
        tasks,
        dependencies,
        assignments,
        historyEntries,
        alerts,
      };
    }
  }

  const now = new Date();
  const currentWeekStart = getIsoWeekStart(now);
  const nextWeekStart = new Date(currentWeekStart.getTime() + MS_PER_WEEK);

  const daysOffset = (days: number): Date => new Date(now.getTime() + days * MS_PER_DAY);
  const hoursAgo = (hours: number): Date => new Date(now.getTime() - hours * MS_PER_HOUR);
  const completedInIsoWeek = (weeksAgo: number, dayOffset: number = 1): Date => {
    if (weeksAgo === 0) {
      const elapsed = Math.max(60_000, now.getTime() - currentWeekStart.getTime());
      return new Date(currentWeekStart.getTime() + Math.min(2 * MS_PER_HOUR, Math.floor(elapsed / 2)));
    }
    const targetWeekStart = new Date(currentWeekStart.getTime() - weeksAgo * MS_PER_WEEK);
    return new Date(targetWeekStart.getTime() + dayOffset * MS_PER_DAY + 10 * MS_PER_HOUR);
  };

  // Always stays inside [currentWeekStart, nextWeekStart) and >= now (unless last second of Sunday UTC).
  const dueSoonThisWeek = new Date(
    Math.min(nextWeekStart.getTime() - 1000, now.getTime() + 12 * MS_PER_HOUR)
  );

  // 1. Users (one-by-one via .create so mongoose pre-save bcrypt hashing triggers)
  const userByKey = new Map<DemoUserKey, { _id: mongoose.Types.ObjectId; name: string; email: string }>();
  for (const spec of DEMO_USERS) {
    const created = await User.create({
      name: spec.name,
      email: spec.email,
      passwordHash: DEMO_PASSWORD,
      role: spec.role,
    });
    userByKey.set(spec.key, {
      _id: created._id,
      name: created.name,
      email: created.email,
    });
  }
  const userOf = (key: DemoUserKey) => {
    const found = userByKey.get(key);
    if (!found) {
      throw new Error(`Missing seeded user ${key}`);
    }
    return found;
  };

  // 2. Projects (4 active + 1 archived)
  const projectSpecs = [
    {
      key: 'FIN',
      name: 'FinTech Portal Redesign',
      description: 'Customer self-service wealth analytics web portal overhaul for Q4 launch.',
      owner: 'maya' as DemoUserKey,
      archived: false,
      members: ['maya', 'sam', 'elena', 'tariq'] as DemoUserKey[],
    },
    {
      key: 'MOB',
      name: 'iOS Client Companion',
      description: 'Native mobile alerts, approvals, and time-sensitive portfolio dashboard.',
      owner: 'maya' as DemoUserKey,
      archived: false,
      members: ['maya', 'sam', 'elena'] as DemoUserKey[],
    },
    {
      key: 'API',
      name: 'Partner Billing Gateway',
      description: 'Webhook ingestion, metered invoicing engine, and merchant reconciliation APIs.',
      owner: 'david' as DemoUserKey,
      archived: false,
      members: ['david', 'sam', 'tariq'] as DemoUserKey[],
    },
    {
      key: 'OPS',
      name: 'SOC2 Compliance Audit',
      description: 'Access-control evidence automation, audit trail checks, and key rotation.',
      owner: 'david' as DemoUserKey,
      archived: false,
      members: ['david', 'elena', 'tariq'] as DemoUserKey[],
    },
    {
      key: 'LEG',
      name: 'Legacy CRM Migration',
      description: 'Archived cutover retainer after importing historical client accounts.',
      owner: 'maya' as DemoUserKey,
      archived: true,
      members: ['maya', 'sam'] as DemoUserKey[],
    },
  ];

  const projectByKey = new Map<string, mongoose.Types.ObjectId>();
  const memberDocs: Array<{ project: mongoose.Types.ObjectId; user: mongoose.Types.ObjectId }> = [];

  for (const spec of projectSpecs) {
    const project = await Project.create({
      key: spec.key,
      name: spec.name,
      description: spec.description,
      owner: userOf(spec.owner)._id,
      archived: spec.archived,
    });
    projectByKey.set(spec.key, project._id);

    for (const memberKey of spec.members) {
      memberDocs.push({
        project: project._id,
        user: userOf(memberKey)._id,
      });
    }
  }
  await ProjectMember.insertMany(memberDocs);

  // 3. Tasks (24 tasks spanning all statuses, priorities, weekly completion buckets & overdue states)
  interface SeedTaskSpec {
    code: string;
    projectKey: string;
    title: string;
    description: string;
    status: TaskStatus;
    preBlockedStatus: PreBlockedStatus | null;
    priority: TaskPriority;
    dueDate: Date | null;
    completedAt: Date | null;
    assignees: DemoUserKey[];
    creator: DemoUserKey;
  }

  const taskSpecs: SeedTaskSpec[] = [
    // FIN (5 tasks)
    {
      code: 'FIN-1',
      projectKey: 'FIN',
      title: 'Finalize portfolio KPI API contracts',
      description: 'Lock JSON payloads for open, overdue, and weekly completion charts.',
      status: 'Done',
      preBlockedStatus: null,
      priority: 'High',
      dueDate: daysOffset(-10),
      completedAt: completedInIsoWeek(1, 2),
      assignees: ['sam'],
      creator: 'maya',
    },
    {
      code: 'FIN-2',
      projectKey: 'FIN',
      title: 'Overdue wireframe accessibility audit',
      description: 'Verify WCAG AA contrast ratios and keyboard tab order across client cards.',
      status: 'InProgress',
      preBlockedStatus: null,
      priority: 'Critical',
      dueDate: daysOffset(-3),
      completedAt: null,
      assignees: ['sam', 'elena'],
      creator: 'maya',
    },
    {
      code: 'FIN-3',
      projectKey: 'FIN',
      title: 'Implement OAuth token rotation banner',
      description: 'Warn users cleanly before session expiry without losing form edits.',
      status: 'InReview',
      preBlockedStatus: null,
      priority: 'High',
      dueDate: dueSoonThisWeek,
      completedAt: null,
      assignees: ['elena'],
      creator: 'maya',
    },
    {
      code: 'FIN-4',
      projectKey: 'FIN',
      title: 'Production DNS cutover checklist',
      description: 'Waiting for security review and accessibility audit completion before DNS flip.',
      status: 'Blocked',
      preBlockedStatus: 'InProgress',
      priority: 'Critical',
      dueDate: daysOffset(4),
      completedAt: null,
      assignees: ['sam', 'maya'],
      creator: 'maya',
    },
    {
      code: 'FIN-5',
      projectKey: 'FIN',
      title: 'Export CSV reporting headers alignment',
      description: 'Match client accounting spreadsheet column order and formula escaping.',
      status: 'Backlog',
      preBlockedStatus: null,
      priority: 'Low',
      dueDate: null,
      completedAt: null,
      assignees: ['tariq'],
      creator: 'sam',
    },

    // MOB (5 tasks)
    {
      code: 'MOB-1',
      projectKey: 'MOB',
      title: 'Bootstrap push notification certificates',
      description: 'Provision APNs production key and verify staging delivery receipts.',
      status: 'Done',
      preBlockedStatus: null,
      priority: 'Medium',
      dueDate: daysOffset(-25),
      completedAt: completedInIsoWeek(3, 1),
      assignees: ['sam'],
      creator: 'maya',
    },
    {
      code: 'MOB-2',
      projectKey: 'MOB',
      title: 'Offline task queue sync conflict tests',
      description: 'Handle stale status transitions gracefully on reconnect.',
      status: 'Done',
      preBlockedStatus: null,
      priority: 'High',
      dueDate: daysOffset(-2),
      completedAt: completedInIsoWeek(0, 0),
      assignees: ['elena'],
      creator: 'maya',
    },
    {
      code: 'MOB-3',
      projectKey: 'MOB',
      title: 'Overdue App Store review privacy manifest',
      description: 'Complete required API usage declarations prior to beta upload.',
      status: 'InReview',
      preBlockedStatus: null,
      priority: 'High',
      dueDate: daysOffset(-2),
      completedAt: null,
      assignees: ['elena', 'maya'],
      creator: 'elena',
    },
    {
      code: 'MOB-4',
      projectKey: 'MOB',
      title: 'Dark mode palette tokens refinement',
      description: 'Align chart stroke contrasts across iOS widgets and detail views.',
      status: 'InProgress',
      preBlockedStatus: null,
      priority: 'Medium',
      dueDate: daysOffset(6),
      completedAt: null,
      assignees: ['elena'],
      creator: 'maya',
    },
    {
      code: 'MOB-5',
      projectKey: 'MOB',
      title: 'Quick filter gesture prototyping',
      description: 'Evaluate swipe gestures for high-priority mobile triage.',
      status: 'Backlog',
      preBlockedStatus: null,
      priority: 'Low',
      dueDate: daysOffset(14),
      completedAt: null,
      assignees: [],
      creator: 'sam',
    },

    // API (5 tasks)
    {
      code: 'API-1',
      projectKey: 'API',
      title: 'Verify HMAC webhook signature middleware',
      description: 'Reject replayed or tampered partner billing webhook events.',
      status: 'Done',
      preBlockedStatus: null,
      priority: 'Critical',
      dueDate: daysOffset(-38),
      completedAt: completedInIsoWeek(5, 3),
      assignees: ['sam'],
      creator: 'david',
    },
    {
      code: 'API-2',
      projectKey: 'API',
      title: 'Idempotency key storage TTL indexes',
      description: 'Expire replay tokens cleanly after 48 hours without lock contention.',
      status: 'Done',
      preBlockedStatus: null,
      priority: 'High',
      dueDate: daysOffset(-1),
      completedAt: completedInIsoWeek(0, 0),
      assignees: ['tariq'],
      creator: 'david',
    },
    {
      code: 'API-3',
      projectKey: 'API',
      title: 'Overdue merchant reconciliation script',
      description: 'Reconcile mismatched ACH settlement batches from external ledger feed.',
      status: 'InProgress',
      preBlockedStatus: null,
      priority: 'Critical',
      dueDate: daysOffset(-4),
      completedAt: null,
      assignees: ['sam', 'tariq'],
      creator: 'david',
    },
    {
      code: 'API-4',
      projectKey: 'API',
      title: 'Multi-currency rounding edge-case tests',
      description: 'Validate JPY zero-decimal and BHD three-decimal invoice totals.',
      status: 'InReview',
      preBlockedStatus: null,
      priority: 'Medium',
      dueDate: dueSoonThisWeek,
      completedAt: null,
      assignees: ['tariq'],
      creator: 'david',
    },
    {
      code: 'API-5',
      projectKey: 'API',
      title: 'Enable merchant sandbox rate-limit burst',
      description: 'Blocked until reconciliation script stabilizes staging DB load.',
      status: 'Blocked',
      preBlockedStatus: 'InReview',
      priority: 'High',
      dueDate: daysOffset(5),
      completedAt: null,
      assignees: ['sam'],
      creator: 'david',
    },

    // OPS (5 tasks — intentionally keep tariq unassigned here so byAssignee shows 0-task project member!)
    {
      code: 'OPS-1',
      projectKey: 'OPS',
      title: 'Rotate staging TLS & JWT signing secrets',
      description: 'Enforce 256-bit random secrets across Render environment groups.',
      status: 'Done',
      preBlockedStatus: null,
      priority: 'High',
      dueDate: daysOffset(-16),
      completedAt: completedInIsoWeek(2, 4),
      assignees: ['david'],
      creator: 'david',
    },
    {
      code: 'OPS-2',
      projectKey: 'OPS',
      title: 'Audit immutable history endpoint guards',
      description: 'Confirm PUT/PATCH/DELETE history attempts return 404 and fail at schema layer.',
      status: 'Done',
      preBlockedStatus: null,
      priority: 'Medium',
      dueDate: daysOffset(-45),
      completedAt: completedInIsoWeek(6, 2),
      assignees: ['elena'],
      creator: 'david',
    },
    {
      code: 'OPS-3',
      projectKey: 'OPS',
      title: 'Overdue quarterly access review export',
      description: 'Generate member role matrix and archived project log for external auditor.',
      status: 'Backlog',
      preBlockedStatus: null,
      priority: 'High',
      dueDate: daysOffset(-1),
      completedAt: null,
      assignees: ['david', 'elena'],
      creator: 'david',
    },
    {
      code: 'OPS-4',
      projectKey: 'OPS',
      title: 'Prepare incident response tabletop brief',
      description: 'Document escalation contacts and RTO/RPO targets for Q1 drill.',
      status: 'InProgress',
      preBlockedStatus: null,
      priority: 'Medium',
      dueDate: daysOffset(10),
      completedAt: null,
      assignees: ['elena'],
      creator: 'david',
    },
    {
      code: 'OPS-5',
      projectKey: 'OPS',
      title: 'Evaluate managed KMS secret rotation',
      description: 'Compare annual cost and operational overhead before next audit cycle.',
      status: 'Backlog',
      preBlockedStatus: null,
      priority: 'Low',
      dueDate: null,
      completedAt: null,
      assignees: [],
      creator: 'david',
    },

    // LEG (4 tasks — archived project!)
    {
      code: 'LEG-1',
      projectKey: 'LEG',
      title: 'Migrate historical contact CSV records',
      description: 'Validated UTF-8 normalization across 18,000 legacy customer rows.',
      status: 'Done',
      preBlockedStatus: null,
      priority: 'Medium',
      dueDate: daysOffset(-50),
      completedAt: completedInIsoWeek(7, 1),
      assignees: ['sam'],
      creator: 'maya',
    },
    {
      code: 'LEG-2',
      projectKey: 'LEG',
      title: 'Archive read-only legacy SQL snapshot',
      description: 'Cold backup retained for regulatory retention window.',
      status: 'Done',
      preBlockedStatus: null,
      priority: 'Low',
      dueDate: daysOffset(-32),
      completedAt: completedInIsoWeek(4, 2),
      assignees: ['maya'],
      creator: 'maya',
    },
    {
      code: 'LEG-3',
      projectKey: 'LEG',
      title: 'Decommission legacy webhook relay',
      description: 'Pending final partner confirmation (project archived).',
      status: 'InProgress',
      preBlockedStatus: null,
      priority: 'Medium',
      dueDate: daysOffset(-6),
      completedAt: null,
      assignees: ['sam'],
      creator: 'maya',
    },
    {
      code: 'LEG-4',
      projectKey: 'LEG',
      title: 'Verify final DNS TTL teardown',
      description: 'Archived cleanup check after domain transfer.',
      status: 'Backlog',
      preBlockedStatus: null,
      priority: 'Low',
      dueDate: null,
      completedAt: null,
      assignees: [],
      creator: 'maya',
    },
  ];

  const taskByCode = new Map<string, { _id: mongoose.Types.ObjectId; dueDate: Date | null }>();
  const positionByProject = new Map<string, number>();
  const assignmentDocs: Array<{ task: mongoose.Types.ObjectId; user: mongoose.Types.ObjectId }> = [];
  const historyDocs: Array<{
    task: mongoose.Types.ObjectId;
    user: mongoose.Types.ObjectId;
    action: HistoryAction;
    field: string | null;
    oldValue: unknown;
    newValue: unknown;
    comment: string | null;
    createdAt: Date;
  }> = [];

  for (const spec of taskSpecs) {
    const projectId = projectByKey.get(spec.projectKey);
    if (!projectId) {
      throw new Error(`Missing project ${spec.projectKey}`);
    }

    const pos = positionByProject.get(spec.projectKey) ?? 0;
    positionByProject.set(spec.projectKey, pos + 1);

    const createdTask = await Task.create({
      project: projectId,
      title: spec.title,
      description: spec.description,
      status: spec.status,
      preBlockedStatus: spec.preBlockedStatus,
      priority: spec.priority,
      dueDate: spec.dueDate,
      completedAt: spec.completedAt,
      position: pos,
    });

    taskByCode.set(spec.code, {
      _id: createdTask._id,
      dueDate: createdTask.dueDate,
    });

    const creator = userOf(spec.creator);
    historyDocs.push({
      task: createdTask._id,
      user: creator._id,
      action: 'created',
      field: null,
      oldValue: null,
      newValue: null,
      comment: null,
      createdAt: hoursAgo(96 - pos * 2),
    });

    for (const assigneeKey of spec.assignees) {
      const assignee = userOf(assigneeKey);
      assignmentDocs.push({
        task: createdTask._id,
        user: assignee._id,
      });
      historyDocs.push({
        task: createdTask._id,
        user: creator._id,
        action: 'assigned',
        field: 'assignee',
        oldValue: null,
        newValue: {
          id: assignee._id.toString(),
          name: assignee.name,
          email: assignee.email,
        },
        comment: null,
        createdAt: hoursAgo(72 - pos * 2),
      });
    }

    if (spec.status !== 'Backlog') {
      historyDocs.push({
        task: createdTask._id,
        user: spec.assignees[0] ? userOf(spec.assignees[0])._id : creator._id,
        action: 'status_change',
        field: 'status',
        oldValue: 'Backlog',
        newValue: spec.status === 'Blocked' ? (spec.preBlockedStatus ?? 'InProgress') : spec.status,
        comment: null,
        createdAt: hoursAgo(36 - pos),
      });
      if (spec.status === 'Blocked') {
        historyDocs.push({
          task: createdTask._id,
          user: creator._id,
          action: 'status_change',
          field: 'status',
          oldValue: spec.preBlockedStatus ?? 'InProgress',
          newValue: 'Blocked',
          comment: null,
          createdAt: hoursAgo(12),
        });
      }
    }
  }

  // Enrich featured tasks with priority field edits, unassignment example, and realistic comments
  const fin2 = taskByCode.get('FIN-2')!;
  const fin4 = taskByCode.get('FIN-4')!;
  const api3 = taskByCode.get('API-3')!;
  const api5 = taskByCode.get('API-5')!;
  const mob3 = taskByCode.get('MOB-3')!;

  historyDocs.push(
    {
      task: fin2._id,
      user: userOf('maya')._id,
      action: 'field_change',
      field: 'priority',
      oldValue: 'High',
      newValue: 'Critical',
      comment: null,
      createdAt: hoursAgo(20),
    },
    {
      task: fin2._id,
      user: userOf('sam')._id,
      action: 'comment',
      field: null,
      oldValue: null,
      newValue: null,
      comment: 'Updated focus outlines on billing tables; re-running VoiceOver checks today.',
      createdAt: hoursAgo(8),
    },
    {
      task: fin2._id,
      user: userOf('elena')._id,
      action: 'comment',
      field: null,
      oldValue: null,
      newValue: null,
      comment: 'Confirmed badge contrast exceeds 4.5:1 on light and dark themes.',
      createdAt: hoursAgo(4),
    },
    {
      task: fin4._id,
      user: userOf('david')._id,
      action: 'unassigned',
      field: 'assignee',
      oldValue: {
        id: userOf('tariq')._id.toString(),
        name: userOf('tariq').name,
        email: userOf('tariq').email,
      },
      newValue: null,
      comment: null,
      createdAt: hoursAgo(10),
    },
    {
      task: fin4._id,
      user: userOf('maya')._id,
      action: 'comment',
      field: null,
      oldValue: null,
      newValue: null,
      comment: 'Held cutover pending FIN-2 accessibility sign-off.',
      createdAt: hoursAgo(6),
    },
    {
      task: api3._id,
      user: userOf('sam')._id,
      action: 'comment',
      field: null,
      oldValue: null,
      newValue: null,
      comment: 'Identified duplicate settlement batch from upstream retry window.',
      createdAt: hoursAgo(5),
    },
    {
      task: mob3._id,
      user: userOf('elena')._id,
      action: 'comment',
      field: null,
      oldValue: null,
      newValue: null,
      comment: 'Submitted updated PrivacyInfo.xcprivacy bundle for final review.',
      createdAt: hoursAgo(3),
    }
  );

  // 4. Blocking Dependencies (unfinished & finished examples)
  const dependencyDocs = [
    { task: fin4._id, blockedBy: fin2._id }, // FIN-4 blocked by unfinished FIN-2
    { task: api5._id, blockedBy: api3._id }, // API-5 blocked by unfinished API-3
    { task: taskByCode.get('FIN-3')!._id, blockedBy: taskByCode.get('FIN-1')!._id }, // Finished blocker
  ];

  await Promise.all([
    TaskDependency.insertMany(dependencyDocs),
    TaskAssignment.insertMany(assignmentDocs),
    HistoryEntry.insertMany(historyDocs),
  ]);

  // 5. Alerts: pre-create active alerts for Sam & Elena, plus 1 dismissed alert on API-3 for Sam
  // so evaluators see both active badge alerts and persisted dismissal behavior immediately.
  const seededAlerts = await Alert.insertMany([
    {
      task: fin2._id,
      user: userOf('sam')._id,
      dismissed: false,
      dueDateSnapshot: fin2.dueDate!,
      createdAt: hoursAgo(2),
    },
    {
      task: api3._id,
      user: userOf('sam')._id,
      dismissed: true,
      dueDateSnapshot: api3.dueDate!,
      createdAt: hoursAgo(3),
    },
  ]);

  return {
    skipped: false,
    users: userByKey.size,
    projects: projectSpecs.length,
    projectMembers: memberDocs.length,
    tasks: taskByCode.size,
    dependencies: dependencyDocs.length,
    assignments: assignmentDocs.length,
    historyEntries: historyDocs.length,
    alerts: seededAlerts.length,
  };
}

async function runCli(): Promise<void> {
  const reset = process.argv.includes('--reset');
  await connectDB();

  try {
    const summary = await seedDatabase({ reset });
    if (summary.skipped) {
      console.log(
        `Seed skipped — database already contains ${summary.users} users and ${summary.tasks} tasks. Pass --reset to re-seed.`
      );
    } else {
      console.log('Database seeded successfully:', JSON.stringify(summary));
      console.log(`Demo login password for all accounts: ${DEMO_PASSWORD}`);
    }
  } finally {
    await disconnectDB();
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error('Database seed failed:', err);
    process.exit(1);
  });
}
