import request from 'supertest';
import app from '../src/app';
import { Task } from '../src/models/Task';
import { User } from '../src/models/User';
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

describe('Global Task Search, Filter, Sort & Pagination (GET /api/tasks)', () => {
  let manager: CreatedUser;
  let memberA: CreatedUser;
  let memberB: CreatedUser;
  let projectAId: string;
  let projectBId: string;
  let archivedProjectId: string;

  let taskAlphaOverdueId: string;
  let taskAlphaDonePastDueId: string;
  let taskAlphaFutureId: string;
  let taskBetaNoDueId: string;
  let taskArchivedId: string;

  beforeAll(async () => {
    await startMemoryDB();
  });

  beforeEach(async () => {
    manager = await createTestUser('Maya Manager', 'maya@example.com', 'manager');
    memberA = await createTestUser('Sam Member', 'sam@example.com', 'member');
    memberB = await createTestUser('Alex Member', 'alex@example.com', 'member');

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

    // memberA is on PA & PARC; memberB is on PB only
    await request(app)
      .post(`/api/projects/${projectAId}/members`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: memberA.id });
    await request(app)
      .post(`/api/projects/${archivedProjectId}/members`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: memberA.id });
    await request(app)
      .post(`/api/projects/${projectBId}/members`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: memberB.id });

    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    // 1. Overdue InProgress Critical in Project A (assigned to memberA)
    const t1 = await request(app)
      .post(`/api/projects/${projectAId}/tasks`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        title: '[Urgent] Fix billing webhook',
        description: 'Stripe signature check fails',
        priority: 'Critical',
        dueDate: yesterday,
      });
    taskAlphaOverdueId = t1.body.data.task.id as string;
    await request(app)
      .patch(`/api/tasks/${taskAlphaOverdueId}/status`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ status: 'InProgress' });
    await request(app)
      .post(`/api/tasks/${taskAlphaOverdueId}/assignees`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: memberA.id });

    // 2. Done task with past dueDate in Project A (must NOT count as overdue)
    const t2 = await request(app)
      .post(`/api/projects/${projectAId}/tasks`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        title: 'Ship onboarding docs',
        description: 'Add billing webhook notes',
        priority: 'Low',
        dueDate: twoDaysAgo,
      });
    taskAlphaDonePastDueId = t2.body.data.task.id as string;
    await request(app)
      .patch(`/api/tasks/${taskAlphaDonePastDueId}/status`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ status: 'InProgress' });
    await request(app)
      .patch(`/api/tasks/${taskAlphaDonePastDueId}/status`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ status: 'InReview' });
    await request(app)
      .patch(`/api/tasks/${taskAlphaDonePastDueId}/status`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ status: 'Done' });

    // 3. Future dueDate High in Project A
    const t3 = await request(app)
      .post(`/api/projects/${projectAId}/tasks`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        title: 'Design analytics chart',
        description: 'Weekly completion metrics',
        priority: 'High',
        dueDate: nextWeek,
      });
    taskAlphaFutureId = t3.body.data.task.id as string;

    // 4. Medium priority with null dueDate in Project B (assigned to memberB)
    const t4 = await request(app)
      .post(`/api/projects/${projectBId}/tasks`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        title: 'Refactor auth guard',
        description: 'Clean up middleware helpers',
        priority: 'Medium',
        dueDate: null,
      });
    taskBetaNoDueId = t4.body.data.task.id as string;
    await request(app)
      .post(`/api/tasks/${taskBetaNoDueId}/assignees`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: memberB.id });

    // 5. Task in archived project
    const t5 = await request(app)
      .post(`/api/projects/${archivedProjectId}/tasks`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ title: 'Legacy cleanup', priority: 'Low' });
    taskArchivedId = t5.body.data.task.id as string;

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

  describe('Visibility & Auth', () => {
    it('requires authentication and enforces per-project visibility plus archived exclusion', async () => {
      const unauth = await request(app).get('/api/tasks');
      expect(unauth.status).toBe(401);

      const mgrRes = await request(app)
        .get('/api/tasks')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(mgrRes.status).toBe(200);
      expect(mgrRes.body.data.total).toBe(4);
      const mgrIds = mgrRes.body.data.tasks.map((t: { id: string }) => t.id);
      expect(mgrIds).not.toContain(taskArchivedId);

      const mgrArchivedRes = await request(app)
        .get('/api/tasks?includeArchived=true')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(mgrArchivedRes.body.data.total).toBe(5);

      // memberA only sees Project A's 3 active tasks
      const memARes = await request(app)
        .get('/api/tasks')
        .set('Authorization', `Bearer ${memberA.token}`);
      expect(memARes.body.data.total).toBe(3);
      const memAIds = memARes.body.data.tasks.map((t: { id: string }) => t.id);
      expect(memAIds).not.toContain(taskBetaNoDueId);

      // memberA querying Project B directly returns 0 matches (no leak)
      const forbiddenProjFilter = await request(app)
        .get(`/api/tasks?project=${projectBId}`)
        .set('Authorization', `Bearer ${memberA.token}`);
      expect(forbiddenProjFilter.status).toBe(200);
      expect(forbiddenProjFilter.body.data).toEqual({
        tasks: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
      });
    });
  });

  describe('Search & Filters', () => {
    it('searches case-insensitively across titles and descriptions and safely escapes regex characters', async () => {
      const searchWebhook = await request(app)
        .get('/api/tasks?search=billing%20webhook')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(searchWebhook.status).toBe(200);
      expect(searchWebhook.body.data.total).toBe(2);
      const ids = searchWebhook.body.data.tasks.map((t: { id: string }) => t.id);
      expect(ids).toContain(taskAlphaOverdueId); // matched in title
      expect(ids).toContain(taskAlphaDonePastDueId); // matched in description

      const regexCharsRes = await request(app)
        .get('/api/tasks?search=%5BUrgent%5D')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(regexCharsRes.status).toBe(200);
      expect(regexCharsRes.body.data.total).toBe(1);
      expect(regexCharsRes.body.data.tasks[0].id).toBe(taskAlphaOverdueId);
    });

    it('filters by project, status, priority, assignee, overdue, and combinations', async () => {
      const byProject = await request(app)
        .get(`/api/tasks?project=${projectBId}`)
        .set('Authorization', `Bearer ${manager.token}`);
      expect(byProject.body.data.total).toBe(1);
      expect(byProject.body.data.tasks[0].id).toBe(taskBetaNoDueId);

      const byMultiStatus = await request(app)
        .get('/api/tasks?status=InProgress,Done')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(byMultiStatus.body.data.total).toBe(2);

      const byPriority = await request(app)
        .get('/api/tasks?priority=Critical,High')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(byPriority.body.data.total).toBe(2);

      const byAssignee = await request(app)
        .get(`/api/tasks?assignee=${memberA.id}`)
        .set('Authorization', `Bearer ${manager.token}`);
      expect(byAssignee.body.data.total).toBe(1);
      expect(byAssignee.body.data.tasks[0].id).toBe(taskAlphaOverdueId);

      // overdue=true excludes Done tasks even with past dueDate
      const overdueTrue = await request(app)
        .get('/api/tasks?overdue=true')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(overdueTrue.body.data.total).toBe(1);
      expect(overdueTrue.body.data.tasks[0].id).toBe(taskAlphaOverdueId);

      const overdueFalse = await request(app)
        .get('/api/tasks?overdue=false')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(overdueFalse.body.data.total).toBe(3);

      // Combined filters
      const combined = await request(app)
        .get(
          `/api/tasks?project=${projectAId}&status=InProgress&priority=Critical&assignee=${memberA.id}&overdue=true&search=stripe`
        )
        .set('Authorization', `Bearer ${manager.token}`);
      expect(combined.body.data.total).toBe(1);
      expect(combined.body.data.tasks[0].id).toBe(taskAlphaOverdueId);
    });

    it('rejects invalid filter/query parameters with 400 VALIDATION_ERROR', async () => {
      const badStatus = await request(app)
        .get('/api/tasks?status=NotAStatus')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(badStatus.status).toBe(400);

      const badLimit = await request(app)
        .get('/api/tasks?limit=500')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(badLimit.status).toBe(400);
    });
  });

  describe('Semantic Sorting & Pagination', () => {
    it('sorts semantically by priority (Critical > High > Medium > Low)', async () => {
      const descRes = await request(app)
        .get('/api/tasks?sortBy=priority&sortOrder=desc')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(
        descRes.body.data.tasks.map((t: { priority: string }) => t.priority)
      ).toEqual(['Critical', 'High', 'Medium', 'Low']);

      const ascRes = await request(app)
        .get('/api/tasks?sortBy=priority&sortOrder=asc')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(
        ascRes.body.data.tasks.map((t: { priority: string }) => t.priority)
      ).toEqual(['Low', 'Medium', 'High', 'Critical']);
    });

    it('sorts by dueDate placing null dueDates last', async () => {
      const ascRes = await request(app)
        .get('/api/tasks?sortBy=dueDate&sortOrder=asc')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(ascRes.body.data.tasks.map((t: { id: string }) => t.id)).toEqual([
        taskAlphaDonePastDueId, // 2 days ago
        taskAlphaOverdueId,     // 1 day ago
        taskAlphaFutureId,      // next week
        taskBetaNoDueId,        // null dueDate last
      ]);

      const descRes = await request(app)
        .get('/api/tasks?sortBy=dueDate&sortOrder=desc')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(descRes.body.data.tasks.map((t: { id: string }) => t.id)).toEqual([
        taskAlphaFutureId,
        taskAlphaOverdueId,
        taskAlphaDonePastDueId,
        taskBetaNoDueId,
      ]);
    });

    it('sorts by updatedAt and paginates accurately with total and totalPages', async () => {
      const base = new Date('2026-11-01T00:00:00.000Z').getTime();
      await Task.updateOne(
        { _id: taskAlphaDonePastDueId },
        { $set: { updatedAt: new Date(base + 1000) } },
        { timestamps: false }
      );
      await Task.updateOne(
        { _id: taskAlphaFutureId },
        { $set: { updatedAt: new Date(base + 2000) } },
        { timestamps: false }
      );
      await Task.updateOne(
        { _id: taskBetaNoDueId },
        { $set: { updatedAt: new Date(base + 3000) } },
        { timestamps: false }
      );
      await Task.updateOne(
        { _id: taskAlphaOverdueId },
        { $set: { updatedAt: new Date(base + 4000) } },
        { timestamps: false }
      );

      const page1 = await request(app)
        .get('/api/tasks?sortBy=updatedAt&sortOrder=desc&page=1&limit=2')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(page1.status).toBe(200);
      expect(page1.body.data).toMatchObject({
        total: 4,
        page: 1,
        limit: 2,
        totalPages: 2,
      });
      expect(page1.body.data.tasks.map((t: { id: string }) => t.id)).toEqual([
        taskAlphaOverdueId,
        taskBetaNoDueId,
      ]);

      const page2 = await request(app)
        .get('/api/tasks?sortBy=updatedAt&sortOrder=desc&page=2&limit=2')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(page2.body.data).toMatchObject({
        total: 4,
        page: 2,
        limit: 2,
        totalPages: 2,
      });
      expect(page2.body.data.tasks.map((t: { id: string }) => t.id)).toEqual([
        taskAlphaFutureId,
        taskAlphaDonePastDueId,
      ]);

      const page3 = await request(app)
        .get('/api/tasks?sortBy=updatedAt&sortOrder=desc&page=3&limit=2')
        .set('Authorization', `Bearer ${manager.token}`);
      expect(page3.body.data).toMatchObject({
        tasks: [],
        total: 4,
        page: 3,
        limit: 2,
        totalPages: 2,
      });
    });
  });
});
