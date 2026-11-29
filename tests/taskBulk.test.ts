import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app';
import { Task } from '../src/models/Task';
import { User } from '../src/models/User';
import { generateTokens } from '../src/services/token.service';
import { escapeCsvCell, formatCsvRow } from '../src/utils/csv';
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

describe('Bulk Task Operations & CSV Export (/api/tasks/bulk, /api/tasks/export)', () => {
  describe('CSV Utility Formatting & Injection Safety', () => {
    it('escapes quotes, commas, newlines, and spreadsheet formula prefixes', () => {
      expect(escapeCsvCell('simple')).toBe('simple');
      expect(escapeCsvCell('hello, "world"')).toBe('"hello, ""world"""');
      expect(escapeCsvCell('line1\nline2')).toBe('"line1\nline2"');
      expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
      expect(escapeCsvCell('+1-555')).toBe("'+1-555");
      expect(escapeCsvCell(null)).toBe('');
      expect(formatCsvRow(['a', 'b,c'])).toBe('a,"b,c"\r\n');
    });
  });

  describe('HTTP Integration Tests', () => {
    let manager: CreatedUser;
    let memberA: CreatedUser;
    let memberB: CreatedUser;
    let projectAId: string;
    let projectBId: string;
    let taskReadyInReviewId: string;
    let taskBlockedInReviewId: string;
    let taskBacklogBlockerId: string;
    let taskProjectBId: string;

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
        .send({ key: 'PA', name: 'Project Alpha' });
      projectAId = pA.body.data.project.id as string;

      const pB = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ key: 'PB', name: 'Project Beta' });
      projectBId = pB.body.data.project.id as string;

      // memberA is on Project A only; memberB is on Project B only
      await request(app)
        .post(`/api/projects/${projectAId}/members`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: memberA.id });
      await request(app)
        .post(`/api/projects/${projectBId}/members`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: memberB.id });

      // Blocker in Backlog
      const tBlocker = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Backlog Blocker', priority: 'Medium' });
      taskBacklogBlockerId = tBlocker.body.data.task.id as string;

      // Task in InReview with NO blockers
      const tReady = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({
          title: 'Ready, "Quoted" Task',
          description: '=FORMULA_CHECK',
          priority: 'High',
        });
      taskReadyInReviewId = tReady.body.data.task.id as string;
      await request(app)
        .patch(`/api/tasks/${taskReadyInReviewId}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'InProgress' });
      await request(app)
        .patch(`/api/tasks/${taskReadyInReviewId}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'InReview' });

      // Task in InReview blocked by Backlog Blocker
      const tBlocked = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({
          title: 'Blocked Review Task',
          priority: 'Critical',
          blockedByIds: [taskBacklogBlockerId],
        });
      taskBlockedInReviewId = tBlocked.body.data.task.id as string;
      await request(app)
        .patch(`/api/tasks/${taskBlockedInReviewId}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'InProgress' });
      await request(app)
        .patch(`/api/tasks/${taskBlockedInReviewId}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'InReview' });

      // Task in Project B
      const tProjB = await request(app)
        .post(`/api/projects/${projectBId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Beta Only Task', priority: 'Low' });
      taskProjectBId = tProjB.body.data.task.id as string;
    });

    afterEach(async () => {
      await clearMemoryDB();
    });

    afterAll(async () => {
      await stopMemoryDB();
    });

    describe('PATCH /api/tasks/bulk', () => {
      it('reports per-task success and rejection reasons for bulk status transitions', async () => {
        const missingId = new mongoose.Types.ObjectId().toString();

        const res = await request(app)
          .patch('/api/tasks/bulk')
          .set('Authorization', `Bearer ${manager.token}`)
          .send({
            taskIds: [
              taskReadyInReviewId,
              taskBlockedInReviewId,
              taskBacklogBlockerId,
              missingId,
              taskReadyInReviewId, // duplicate deduplicated
            ],
            action: 'status',
            value: 'Done',
          });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.data.summary).toEqual({
          total: 4,
          succeeded: 1,
          failed: 3,
        });

        const results = res.body.data.results as Array<{
          taskId: string;
          success: boolean;
          error?: string;
        }>;
        expect(results).toHaveLength(4);
        expect(results[0]).toEqual({ taskId: taskReadyInReviewId, success: true });
        expect(results[1]).toMatchObject({
          taskId: taskBlockedInReviewId,
          success: false,
          error: expect.stringContaining('Backlog Blocker'),
        });
        expect(results[2]).toMatchObject({
          taskId: taskBacklogBlockerId,
          success: false,
          error: expect.stringContaining('Backlog'),
        });
        expect(results[3]).toEqual({
          taskId: missingId,
          success: false,
          error: 'Task not found',
        });

        // Verify partial update persisted in DB
        const updatedReady = await Task.findById(taskReadyInReviewId);
        const stillReview = await Task.findById(taskBlockedInReviewId);
        expect(updatedReady?.status).toBe('Done');
        expect(stillReview?.status).toBe('InReview');
      });

      it('reports per-task results for bulk assign (membership + duplicate checks) and unassign', async () => {
        // Pre-assign memberA to taskReadyInReviewId
        await request(app)
          .post(`/api/tasks/${taskReadyInReviewId}/assignees`)
          .set('Authorization', `Bearer ${manager.token}`)
          .send({ userId: memberA.id });

        const assignRes = await request(app)
          .patch('/api/tasks/bulk')
          .set('Authorization', `Bearer ${manager.token}`)
          .send({
            taskIds: [taskBacklogBlockerId, taskReadyInReviewId, taskProjectBId],
            action: 'assign',
            value: memberA.id,
          });

        expect(assignRes.status).toBe(200);
        expect(assignRes.body.data.summary).toEqual({
          total: 3,
          succeeded: 1,
          failed: 2,
        });
        expect(assignRes.body.data.results[0]).toEqual({
          taskId: taskBacklogBlockerId,
          success: true,
        });
        expect(assignRes.body.data.results[1]).toMatchObject({
          taskId: taskReadyInReviewId,
          success: false,
          error: 'User is already assigned to this task',
        });
        expect(assignRes.body.data.results[2]).toMatchObject({
          taskId: taskProjectBId,
          success: false,
          error: expect.stringContaining('Only members'),
        });

        const unassignRes = await request(app)
          .patch('/api/tasks/bulk')
          .set('Authorization', `Bearer ${manager.token}`)
          .send({
            taskIds: [taskReadyInReviewId, taskBlockedInReviewId],
            action: 'unassign',
            value: memberA.id,
          });
        expect(unassignRes.status).toBe(200);
        expect(unassignRes.body.data.summary).toEqual({
          total: 2,
          succeeded: 1,
          failed: 1,
        });
      });

      it('updates or clears dueDate in bulk while enforcing per-task project access', async () => {
        const newDue = '2026-12-31T00:00:00.000Z';
        const res = await request(app)
          .patch('/api/tasks/bulk')
          .set('Authorization', `Bearer ${memberA.token}`)
          .send({
            taskIds: [taskReadyInReviewId, taskProjectBId],
            action: 'dueDate',
            value: newDue,
          });

        expect(res.status).toBe(200);
        expect(res.body.data.summary).toEqual({
          total: 2,
          succeeded: 1,
          failed: 1,
        });
        expect(res.body.data.results[0]).toEqual({
          taskId: taskReadyInReviewId,
          success: true,
        });
        expect(res.body.data.results[1]).toMatchObject({
          taskId: taskProjectBId,
          success: false,
          error: expect.stringContaining('access'),
        });

        const updated = await Task.findById(taskReadyInReviewId);
        expect(updated?.dueDate?.toISOString()).toBe(newDue);

        const clearRes = await request(app)
          .patch('/api/tasks/bulk')
          .set('Authorization', `Bearer ${memberA.token}`)
          .send({
            taskIds: [taskReadyInReviewId],
            action: 'dueDate',
            value: null,
          });
        expect(clearRes.status).toBe(200);
        const cleared = await Task.findById(taskReadyInReviewId);
        expect(cleared?.dueDate).toBeNull();
      });

      it('rejects malformed bulk payloads and unauthenticated calls', async () => {
        const unauth = await request(app).patch('/api/tasks/bulk').send({});
        expect(unauth.status).toBe(401);

        const emptyIds = await request(app)
          .patch('/api/tasks/bulk')
          .set('Authorization', `Bearer ${manager.token}`)
          .send({ taskIds: [], action: 'status', value: 'Done' });
        expect(emptyIds.status).toBe(400);
      });
    });

    describe('GET /api/tasks/export', () => {
      it('streams filtered CSV respecting project visibility, escaping, and formula protection', async () => {
        await request(app)
          .post(`/api/tasks/${taskReadyInReviewId}/assignees`)
          .set('Authorization', `Bearer ${manager.token}`)
          .send({ userId: memberA.id });

        // MemberA exports all visible tasks (only Project A's 3 tasks, not Project B's task)
        const exportRes = await request(app)
          .get('/api/tasks/export')
          .set('Authorization', `Bearer ${memberA.token}`);

        expect(exportRes.status).toBe(200);
        expect(exportRes.headers['content-type']).toContain('text/csv');
        expect(exportRes.headers['content-disposition']).toContain(
          'attachment; filename="tasks-export.csv"'
        );

        const lines = exportRes.text.trim().split('\r\n');
        expect(lines).toHaveLength(4); // header + 3 Project A tasks
        expect(lines[0]).toContain('ID,Project Key,Project Name,Title');
        expect(exportRes.text).toContain('"Ready, ""Quoted"" Task"');
        expect(exportRes.text).toContain("'=FORMULA_CHECK");
        expect(exportRes.text).toContain('Sam Member <sam@example.com>');
        expect(exportRes.text).not.toContain('Beta Only Task');

        // Filtered export (?priority=Critical)
        const filteredCsv = await request(app)
          .get('/api/tasks/export?priority=Critical')
          .set('Authorization', `Bearer ${manager.token}`);
        expect(filteredCsv.status).toBe(200);
        const filteredLines = filteredCsv.text.trim().split('\r\n');
        expect(filteredLines).toHaveLength(2); // header + 1 Critical task
        expect(filteredLines[1]).toContain('Blocked Review Task');
      });

      it('requires authentication on /api/tasks/export', async () => {
        const res = await request(app).get('/api/tasks/export');
        expect(res.status).toBe(401);
      });
    });
  });
});
