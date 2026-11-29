import request from 'supertest';
import app from '../src/app';
import { User } from '../src/models/User';
import {
  getAllowedTransitions,
  validateStatusTransition,
} from '../src/services/taskLifecycle.service';
import { generateTokens } from '../src/services/token.service';
import { TaskStatus } from '../src/types/task.types';
import { AppError } from '../src/utils/AppError';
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

describe('Task Lifecycle State Machine & API (PATCH /api/tasks/:id/status)', () => {
  describe('Pure state-machine unit tests', () => {
    it('computes allowedTransitions accurately for every status and blocker state', () => {
      expect(getAllowedTransitions('Backlog', null, false)).toEqual(['InProgress']);
      expect(getAllowedTransitions('InProgress', null, false)).toEqual([
        'InReview',
        'Blocked',
      ]);
      expect(getAllowedTransitions('InReview', null, false)).toEqual([
        'Done',
        'Blocked',
      ]);
      expect(getAllowedTransitions('InReview', null, true)).toEqual(['Blocked']);
      expect(getAllowedTransitions('Blocked', 'InProgress', false)).toEqual([
        'InProgress',
      ]);
      expect(getAllowedTransitions('Blocked', 'InReview', false)).toEqual(['InReview']);
      expect(getAllowedTransitions('Done', null, false)).toEqual(['Backlog']);
    });

    it('rejects every illegal state transition with a clear AppError message', () => {
      const illegalCases: Array<{
        from: TaskStatus;
        to: TaskStatus;
        pre: 'InProgress' | 'InReview' | null;
      }> = [
        { from: 'Backlog', to: 'Backlog', pre: null },
        { from: 'Backlog', to: 'InReview', pre: null },
        { from: 'Backlog', to: 'Done', pre: null },
        { from: 'Backlog', to: 'Blocked', pre: null },
        { from: 'InProgress', to: 'Backlog', pre: null },
        { from: 'InProgress', to: 'InProgress', pre: null },
        { from: 'InProgress', to: 'Done', pre: null },
        { from: 'InReview', to: 'Backlog', pre: null },
        { from: 'InReview', to: 'InProgress', pre: null },
        { from: 'InReview', to: 'InReview', pre: null },
        { from: 'Done', to: 'InProgress', pre: null },
        { from: 'Done', to: 'InReview', pre: null },
        { from: 'Done', to: 'Done', pre: null },
        { from: 'Done', to: 'Blocked', pre: null },
        { from: 'Blocked', to: 'Backlog', pre: 'InProgress' },
        { from: 'Blocked', to: 'InReview', pre: 'InProgress' },
        { from: 'Blocked', to: 'Done', pre: 'InProgress' },
        { from: 'Blocked', to: 'Blocked', pre: 'InProgress' },
        { from: 'Blocked', to: 'Backlog', pre: 'InReview' },
        { from: 'Blocked', to: 'InProgress', pre: 'InReview' },
        { from: 'Blocked', to: 'Done', pre: 'InReview' },
      ];

      for (const testCase of illegalCases) {
        expect(() =>
          validateStatusTransition(testCase.from, testCase.to, testCase.pre, [])
        ).toThrow(AppError);
      }
    });
  });

  describe('HTTP Integration Tests (/api/tasks/:id/status)', () => {
    let manager: CreatedUser;
    let memberA: CreatedUser;
    let outsider: CreatedUser;
    let projectId: string;
    let taskId: string;

    beforeAll(async () => {
      await startMemoryDB();
    });

    beforeEach(async () => {
      manager = await createTestUser('Maya Manager', 'maya@example.com', 'manager');
      memberA = await createTestUser('Sam Member', 'sam@example.com', 'member');
      outsider = await createTestUser('Tina Outsider', 'tina@example.com', 'member');

      const projRes = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ key: 'LIFE', name: 'Lifecycle Project' });
      projectId = projRes.body.data.project.id as string;

      await request(app)
        .post(`/api/projects/${projectId}/members`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: memberA.id });

      const taskRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Core Workflow Task' });
      taskId = taskRes.body.data.task.id as string;
    });

    afterEach(async () => {
      await clearMemoryDB();
    });

    afterAll(async () => {
      await stopMemoryDB();
    });

    it('follows full happy path Backlog -> InProgress -> InReview -> Done and reopens to Backlog', async () => {
      const toInProgress = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'InProgress' });
      expect(toInProgress.status).toBe(200);
      expect(toInProgress.body.data.task).toMatchObject({
        status: 'InProgress',
        preBlockedStatus: null,
        completedAt: null,
        allowedTransitions: ['InReview', 'Blocked'],
      });

      const toInReview = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'InReview' });
      expect(toInReview.status).toBe(200);
      expect(toInReview.body.data.task).toMatchObject({
        status: 'InReview',
        allowedTransitions: ['Done', 'Blocked'],
      });

      const toDone = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'Done' });
      expect(toDone.status).toBe(200);
      expect(toDone.body.data.task).toMatchObject({
        status: 'Done',
        allowedTransitions: ['Backlog'],
      });
      expect(toDone.body.data.task.completedAt).toBeTruthy();

      const reopen = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'Backlog' });
      expect(reopen.status).toBe(200);
      expect(reopen.body.data.task).toMatchObject({
        status: 'Backlog',
        completedAt: null,
        allowedTransitions: ['InProgress'],
      });
    });

    it('blocks from InProgress and unblocks strictly back to InProgress', async () => {
      await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'InProgress' });

      const blocked = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'Blocked' });
      expect(blocked.status).toBe(200);
      expect(blocked.body.data.task).toMatchObject({
        status: 'Blocked',
        preBlockedStatus: 'InProgress',
        allowedTransitions: ['InProgress'],
      });

      // Cannot unblock to InReview when blocked from InProgress
      const wrongUnblock = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'InReview' });
      expect(wrongUnblock.status).toBe(400);
      expect(wrongUnblock.body.error.code).toBe('ILLEGAL_TRANSITION');
      expect(wrongUnblock.body.error.message).toContain('InProgress');

      const unblocked = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'InProgress' });
      expect(unblocked.status).toBe(200);
      expect(unblocked.body.data.task).toMatchObject({
        status: 'InProgress',
        preBlockedStatus: null,
        allowedTransitions: ['InReview', 'Blocked'],
      });
    });

    it('blocks from InReview and unblocks strictly back to InReview', async () => {
      await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'InProgress' });
      await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'InReview' });

      const blocked = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'Blocked' });
      expect(blocked.status).toBe(200);
      expect(blocked.body.data.task).toMatchObject({
        status: 'Blocked',
        preBlockedStatus: 'InReview',
        allowedTransitions: ['InReview'],
      });

      const wrongUnblock = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'InProgress' });
      expect(wrongUnblock.status).toBe(400);
      expect(wrongUnblock.body.error.message).toContain('InReview');

      const unblocked = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'InReview' });
      expect(unblocked.status).toBe(200);
      expect(unblocked.body.data.task).toMatchObject({
        status: 'InReview',
        preBlockedStatus: null,
      });
    });

    it('rejects illegal jumps with explanatory error messages', async () => {
      const jumpRes = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'Done' });

      expect(jumpRes.status).toBe(400);
      expect(jumpRes.body.error.code).toBe('ILLEGAL_TRANSITION');
      expect(jumpRes.body.error.message).toContain('Backlog');
      expect(jumpRes.body.error.message).toContain('InProgress');
    });

    it('prevents moving to Done when any blocking task is unfinished and allows once blocker finishes', async () => {
      const blockerRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Prerequisite API Task' });
      const blockerId = blockerRes.body.data.task.id as string;

      await request(app)
        .post(`/api/tasks/${taskId}/dependencies`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ blockedById: blockerId });

      // Advance target task to InReview
      await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'InProgress' });
      const inReviewRes = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'InReview' });

      // Interface sees Done is NOT currently legal
      expect(inReviewRes.body.data.task.allowedTransitions).toEqual(['Blocked']);

      // Direct move to Done rejected by server with blocker reason
      const blockedDoneRes = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'Done' });
      expect(blockedDoneRes.status).toBe(400);
      expect(blockedDoneRes.body.error.code).toBe('BLOCKED_BY_DEPENDENCY');
      expect(blockedDoneRes.body.error.message).toContain('Prerequisite API Task');

      // Finish the blocking task
      await request(app)
        .patch(`/api/tasks/${blockerId}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'InProgress' });
      await request(app)
        .patch(`/api/tasks/${blockerId}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'InReview' });
      await request(app)
        .patch(`/api/tasks/${blockerId}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status: 'Done' });

      // Task detail now offers Done as a legal transition
      const detailAfterBlockerDone = await request(app)
        .get(`/api/tasks/${taskId}`)
        .set('Authorization', `Bearer ${memberA.token}`);
      expect(detailAfterBlockerDone.body.data.task.allowedTransitions).toEqual([
        'Done',
        'Blocked',
      ]);

      // Target task can now move to Done
      const doneRes = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'Done' });
      expect(doneRes.status).toBe(200);
      expect(doneRes.body.data.task.status).toBe('Done');
    });

    it('enforces auth, project access, and enum validation', async () => {
      const unauth = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .send({ status: 'InProgress' });
      expect(unauth.status).toBe(401);

      const denied = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${outsider.token}`)
        .send({ status: 'InProgress' });
      expect(denied.status).toBe(403);

      const badEnum = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status: 'InvalidState' });
      expect(badEnum.status).toBe(400);
    });
  });
});
