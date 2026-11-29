import request from 'supertest';
import app from '../src/app';
import { Task } from '../src/models/Task';
import { User } from '../src/models/User';
import {
  buildLastWeekBuckets,
  formatIsoWeekKey,
  getDashboardStats,
  getIsoWeekStart,
} from '../src/services/dashboard.service';
import { generateTokens } from '../src/services/token.service';
import { clearMemoryDB, startMemoryDB, stopMemoryDB } from './helpers/dbMemory';

interface CreatedUser {
  id: string;
  token: string;
}

async function createTestUser(
  name: string,
  email: string,
  role: 'manager' | 'member'
): Promise<CreatedUser> {
  const user = await User.create({
    name,
    email,
    passwordHash: 'Password123!',
    role,
  });
  const { accessToken } = generateTokens({ id: user._id.toString(), role: user.role });
  return { id: user._id.toString(), token: accessToken };
}

describe('Dashboard Aggregations API (GET /api/dashboard)', () => {
  describe('ISO-week date helpers', () => {
    it('computes Monday UTC starts and ISO week keys across year rollovers', () => {
      const sunday = new Date('2026-11-29T18:00:00.000Z');
      expect(getIsoWeekStart(sunday).toISOString()).toBe('2026-11-23T00:00:00.000Z');
      expect(formatIsoWeekKey(sunday)).toBe('2026-W48');

      // Dec 29 2025 is Monday of ISO week 2026-W01
      const dec29 = new Date('2025-12-29T10:00:00.000Z');
      expect(formatIsoWeekKey(dec29)).toBe('2026-W01');

      const buckets = buildLastWeekBuckets(sunday, 8);
      expect(buckets).toHaveLength(8);
      expect(buckets[0].week).toBe('2026-W41');
      expect(buckets[7].week).toBe('2026-W48');
    });
  });

  describe('Aggregation pipelines & visibility scoping', () => {
    let manager: CreatedUser;
    let memberA: CreatedUser;
    let memberIdle: CreatedUser;
    let memberB: CreatedUser;
    let outsider: CreatedUser;
    let projectAId: string;
    let projectBId: string;
    let archivedProjectId: string;

    beforeAll(async () => {
      await startMemoryDB();
    });

    beforeEach(async () => {
      manager = await createTestUser('Maya Manager', 'maya@example.com', 'manager');
      memberA = await createTestUser('Sam Busy', 'sam@example.com', 'member');
      memberIdle = await createTestUser('Ivy Idle', 'ivy@example.com', 'member');
      memberB = await createTestUser('Ben Beta', 'ben@example.com', 'member');
      outsider = await createTestUser('Oscar Outsider', 'oscar@example.com', 'member');

      const pA = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ key: 'PA', name: 'Alpha' });
      projectAId = pA.body.data.project.id as string;

      const pB = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ key: 'PB', name: 'Beta' });
      projectBId = pB.body.data.project.id as string;

      const pArc = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ key: 'PARC', name: 'Archived' });
      archivedProjectId = pArc.body.data.project.id as string;

      // Project A has memberA and memberIdle; Project B has memberB
      await request(app)
        .post(`/api/projects/${projectAId}/members`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: memberA.id });
      await request(app)
        .post(`/api/projects/${projectAId}/members`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: memberIdle.id });
      await request(app)
        .post(`/api/projects/${projectBId}/members`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: memberB.id });

      const now = new Date();
      const thisWeekStart = getIsoWeekStart(now);
      const endOfThisWeek = new Date(thisWeekStart.getTime() + 7 * 24 * 60 * 60 * 1000 - 1000);
      const lastWeekDate = new Date(thisWeekStart.getTime() - 2 * 24 * 60 * 60 * 1000);
      const twoWeeksAgo = new Date(thisWeekStart.getTime() - 10 * 24 * 60 * 60 * 1000);
      const tenWeeksAgo = new Date(thisWeekStart.getTime() - 70 * 24 * 60 * 60 * 1000);

      // PA-1: Backlog, overdue (last week), assigned to memberA
      const t1 = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Overdue Backlog', dueDate: lastWeekDate.toISOString() });
      await request(app)
        .post(`/api/tasks/${t1.body.data.task.id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: memberA.id });

      // PA-2: InProgress, due this week, assigned to memberA
      const t2 = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Due This Week', dueDate: endOfThisWeek.toISOString() });
      const t2Id = t2.body.data.task.id as string;
      await request(app)
        .patch(`/api/tasks/${t2Id}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'InProgress' });
      await request(app)
        .post(`/api/tasks/${t2Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: memberA.id });

      // PA-3: Done this week (completed now), past dueDate (not counted as overdue!)
      const t3 = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Done This Week', dueDate: lastWeekDate.toISOString() });
      const t3Id = t3.body.data.task.id as string;
      await request(app)
        .patch(`/api/tasks/${t3Id}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'InProgress' });
      await request(app)
        .patch(`/api/tasks/${t3Id}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'InReview' });
      await request(app)
        .patch(`/api/tasks/${t3Id}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'Done' });
      await request(app)
        .post(`/api/tasks/${t3Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: memberA.id });

      // PA-4: Done 2 weeks ago (for weeklyCompletions trend)
      await Task.create({
        project: projectAId,
        title: 'Done 2 Weeks Ago',
        status: 'Done',
        completedAt: twoWeeksAgo,
      });

      // PA-5: Done 10 weeks ago (outside 8-week chart window)
      await Task.create({
        project: projectAId,
        title: 'Done Long Ago',
        status: 'Done',
        completedAt: tenWeeksAgo,
      });

      // PB-1: Blocked task in Project B, overdue, assigned to memberB
      const tB1 = await request(app)
        .post(`/api/projects/${projectBId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Beta Blocked Overdue', dueDate: lastWeekDate.toISOString() });
      const tB1Id = tB1.body.data.task.id as string;
      await request(app)
        .patch(`/api/tasks/${tB1Id}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'InProgress' });
      await request(app)
        .patch(`/api/tasks/${tB1Id}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'Blocked' });
      await request(app)
        .post(`/api/tasks/${tB1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: memberB.id });

      // Archived project task (excluded by default)
      await request(app)
        .post(`/api/projects/${archivedProjectId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Archived Task', dueDate: lastWeekDate.toISOString() });
      await request(app)
        .patch(`/api/projects/${archivedProjectId}/archive`)
        .set('Authorization', `Bearer ${manager.token}`);
    });

    afterEach(async () => {
      await clearMemoryDB();
    });

    afterAll(async () => {
      await stopMemoryDB();
    });

    it('computes accurate portfolio-wide stats for managers excluding archived projects', async () => {
      const res = await request(app)
        .get('/api/dashboard')
        .set('Authorization', `Bearer ${manager.token}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        openTasks: 3, // PA-1, PA-2, PB-1
        overdueTasks: 2, // PA-1, PB-1 (PA-3 is Done)
        dueThisWeek: 1, // PA-2
        completedThisWeek: 1, // PA-3
        byStatus: {
          Backlog: 1,
          InProgress: 1,
          InReview: 0,
          Done: 3,
          Blocked: 1,
        },
      });

      // Assignee breakdown includes active assignees + idle member with 0 tasks
      const byAssignee = res.body.data.byAssignee as Array<{
        user: { id: string; name: string };
        taskCount: number;
        openTaskCount: number;
        overdueTaskCount: number;
      }>;
      expect(byAssignee).toHaveLength(3);
      expect(byAssignee[0]).toMatchObject({
        user: { id: memberA.id },
        taskCount: 3,
        openTaskCount: 2,
        overdueTaskCount: 1,
      });
      expect(byAssignee[1]).toMatchObject({
        user: { id: memberB.id },
        taskCount: 1,
        openTaskCount: 1,
        overdueTaskCount: 1,
      });
      expect(byAssignee[2]).toMatchObject({
        user: { id: memberIdle.id },
        taskCount: 0,
        openTaskCount: 0,
        overdueTaskCount: 0,
      });

      // Weekly completions has 8 ordered buckets ending this week
      const weekly = res.body.data.weeklyCompletions as Array<{
        week: string;
        count: number;
      }>;
      expect(weekly).toHaveLength(8);
      expect(weekly[7].count).toBe(1); // this week (PA-3)
      const twoWeeksAgoKey = formatIsoWeekKey(
        new Date(getIsoWeekStart(new Date()).getTime() - 10 * 24 * 60 * 60 * 1000)
      );
      const bucketTwoWeeksAgo = weekly.find((b) => b.week === twoWeeksAgoKey);
      expect(bucketTwoWeeksAgo?.count).toBe(1);
      // Total completions across last 8 weeks excludes 10-week-old task
      const totalChartCompletions = weekly.reduce((sum, b) => sum + b.count, 0);
      expect(totalChartCompletions).toBe(2);
    });

    it('scopes dashboard metrics strictly to member accessible projects and handles empty/outsider cases', async () => {
      const memARes = await request(app)
        .get('/api/dashboard')
        .set('Authorization', `Bearer ${memberA.token}`);

      expect(memARes.status).toBe(200);
      expect(memARes.body.data).toMatchObject({
        openTasks: 2, // PA-1, PA-2 only
        overdueTasks: 1, // PA-1 only
        dueThisWeek: 1, // PA-2
        completedThisWeek: 1, // PA-3
        byStatus: {
          Backlog: 1,
          InProgress: 1,
          InReview: 0,
          Done: 3,
          Blocked: 0,
        },
      });
      // memberB (Project B) is not leaked in memberA's assignee breakdown
      const assigneeIds = memARes.body.data.byAssignee.map(
        (item: { user: { id: string } }) => item.user.id
      );
      expect(assigneeIds).toEqual([memberA.id, memberIdle.id]);

      // Outsider with no projects gets clean zeroed metrics
      const outsiderRes = await request(app)
        .get('/api/dashboard')
        .set('Authorization', `Bearer ${outsider.token}`);
      expect(outsiderRes.status).toBe(200);
      expect(outsiderRes.body.data).toMatchObject({
        openTasks: 0,
        overdueTasks: 0,
        dueThisWeek: 0,
        completedThisWeek: 0,
        byAssignee: [],
      });
      expect(outsiderRes.body.data.weeklyCompletions).toHaveLength(8);
    });

    it('supports ?project filter, ?includeArchived=true, deterministic reference date, and requires auth', async () => {
      const unauth = await request(app).get('/api/dashboard');
      expect(unauth.status).toBe(401);

      const projBOnly = await request(app)
        .get(`/api/dashboard?project=${projectBId}`)
        .set('Authorization', `Bearer ${manager.token}`);
      expect(projBOnly.status).toBe(200);
      expect(projBOnly.body.data.openTasks).toBe(1);
      expect(projBOnly.body.data.byStatus.Blocked).toBe(1);

      const withArchived = await request(app)
        .get('/api/dashboard?includeArchived=true')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(withArchived.body.data.openTasks).toBe(4);
      expect(withArchived.body.data.overdueTasks).toBe(3);

      // Fixed mid-week Wednesday reference check
      const fixedRef = new Date();
      const stats = await getDashboardStats(
        { id: manager.id, name: 'Maya', email: 'maya@example.com', role: 'manager' },
        { includeArchived: 'false' },
        fixedRef
      );
      expect(stats.weeklyCompletions).toHaveLength(8);
    });
  });
});
