import request from 'supertest';
import app from '../src/app';
import { HistoryEntry } from '../src/models/HistoryEntry';
import { User } from '../src/models/User';
import { generateTokens } from '../src/services/token.service';
import { clearMemoryDB, startMemoryDB, stopMemoryDB } from './helpers/dbMemory';

interface CreatedUser {
  id: string;
  name: string;
  email: string;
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
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    token: accessToken,
  };
}

describe('Task History Timeline & Comments API (Module 10)', () => {
  let manager: CreatedUser;
  let memberA: CreatedUser;
  let memberB: CreatedUser;
  let outsider: CreatedUser;
  let projectId: string;
  let taskId: string;

  beforeAll(async () => {
    await startMemoryDB();
  });

  beforeEach(async () => {
    manager = await createTestUser('Maya Manager', 'maya@example.com', 'manager');
    memberA = await createTestUser('Sam Member', 'sam@example.com', 'member');
    memberB = await createTestUser('Alex Member', 'alex@example.com', 'member');
    outsider = await createTestUser('Tina Outsider', 'tina@example.com', 'member');

    const projectRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ key: 'HIS', name: 'History Project' });
    projectId = projectRes.body.data.project.id as string;

    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: memberA.id });

    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: memberB.id });

    const taskRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .send({
        title: 'Audit History Task',
        description: 'Initial scope',
        priority: 'Medium',
      });
    taskId = taskRes.body.data.task.id as string;
  });

  afterEach(async () => {
    await clearMemoryDB();
  });

  afterAll(async () => {
    await stopMemoryDB();
  });

  it('records creation, field changes (skipping no-ops), lifecycle status moves, and dependencies chronologically', async () => {
    const dueIso = '2026-12-20T12:00:00.000Z';

    // Update multiple fields
    await request(app)
      .put(`/api/tasks/${taskId}`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        title: 'Audit History Task v2',
        priority: 'High',
        dueDate: dueIso,
      });

    // Repeat identical title & dueDate -> should NOT generate duplicate field_change entries
    await request(app)
      .put(`/api/tasks/${taskId}`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        title: 'Audit History Task v2',
        dueDate: dueIso,
      });

    // Clear dueDate -> generates field_change back to null
    await request(app)
      .put(`/api/tasks/${taskId}`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .send({ dueDate: null });

    // Failed transition (Backlog -> Done) must NOT log history
    const invalidMove = await request(app)
      .patch(`/api/tasks/${taskId}/status`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .send({ status: 'Done' });
    expect(invalidMove.status).toBe(400);

    // Valid status transitions: Backlog -> InProgress -> Blocked -> InProgress -> InReview -> Done
    for (const status of ['InProgress', 'Blocked', 'InProgress', 'InReview', 'Done']) {
      const moveRes = await request(app)
        .patch(`/api/tasks/${taskId}/status`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ status });
      expect(moveRes.status).toBe(200);
    }

    // Add and remove blocking dependency
    const blockerRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ title: 'Upstream Spec' });
    const blockerId = blockerRes.body.data.task.id as string;

    await request(app)
      .post(`/api/tasks/${taskId}/dependencies`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ blockedById: blockerId });

    await request(app)
      .delete(`/api/tasks/${taskId}/dependencies/${blockerId}`)
      .set('Authorization', `Bearer ${manager.token}`);

    const historyRes = await request(app)
      .get(`/api/tasks/${taskId}/history`)
      .set('Authorization', `Bearer ${memberA.token}`);

    expect(historyRes.status).toBe(200);
    const history = historyRes.body.data.history as Array<{
      action: string;
      field: string | null;
      oldValue: unknown;
      newValue: unknown;
      user: { id: string; email: string };
    }>;

    // 1 created + 3 field updates + 1 clear dueDate + 5 status moves + 2 dependency updates = 12 entries
    expect(history).toHaveLength(12);

    expect(history[0]).toMatchObject({
      action: 'created',
      field: null,
      oldValue: null,
      newValue: null,
      user: { id: memberA.id },
    });

    expect(history[1]).toMatchObject({
      action: 'field_change',
      field: 'title',
      oldValue: 'Audit History Task',
      newValue: 'Audit History Task v2',
      user: { id: manager.id },
    });

    expect(history[2]).toMatchObject({
      action: 'field_change',
      field: 'priority',
      oldValue: 'Medium',
      newValue: 'High',
      user: { id: manager.id },
    });

    expect(history[3].action).toBe('field_change');
    expect(history[3].field).toBe('dueDate');
    expect(history[3].oldValue).toBeNull();
    expect(new Date(history[3].newValue as string).toISOString()).toBe(dueIso);

    expect(history[4].action).toBe('field_change');
    expect(history[4].field).toBe('dueDate');
    expect(new Date(history[4].oldValue as string).toISOString()).toBe(dueIso);
    expect(history[4].newValue).toBeNull();

    expect(
      history.slice(5, 10).map((entry) => ({
        action: entry.action,
        oldValue: entry.oldValue,
        newValue: entry.newValue,
      }))
    ).toEqual([
      { action: 'status_change', oldValue: 'Backlog', newValue: 'InProgress' },
      { action: 'status_change', oldValue: 'InProgress', newValue: 'Blocked' },
      { action: 'status_change', oldValue: 'Blocked', newValue: 'InProgress' },
      { action: 'status_change', oldValue: 'InProgress', newValue: 'InReview' },
      { action: 'status_change', oldValue: 'InReview', newValue: 'Done' },
    ]);

    expect(history[10]).toMatchObject({
      action: 'field_change',
      field: 'blockedBy',
      oldValue: null,
      newValue: { id: blockerId, title: 'Upstream Spec' },
    });

    expect(history[11]).toMatchObject({
      action: 'field_change',
      field: 'blockedBy',
      oldValue: { id: blockerId, title: 'Upstream Spec' },
      newValue: null,
    });
  });

  it('records assigned and unassigned events across direct actions and project member removal cascade', async () => {
    const idleTaskRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ title: 'Unassigned Control Task' });
    const idleTaskId = idleTaskRes.body.data.task.id as string;

    // Assign memberA and memberB
    await request(app)
      .post(`/api/tasks/${taskId}/assignees`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .send({ userId: memberA.id });

    await request(app)
      .post(`/api/tasks/${taskId}/assignees`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .send({ userId: memberB.id });

    // Direct unassign of memberA
    await request(app)
      .delete(`/api/tasks/${taskId}/assignees/${memberA.id}`)
      .set('Authorization', `Bearer ${manager.token}`);

    // Remove memberB from project -> cascades unassignment from taskId, but NOT idleTaskId
    const removeMemberRes = await request(app)
      .delete(`/api/projects/${projectId}/members/${memberB.id}`)
      .set('Authorization', `Bearer ${manager.token}`);
    expect(removeMemberRes.status).toBe(200);

    const historyRes = await request(app)
      .get(`/api/tasks/${taskId}/history`)
      .set('Authorization', `Bearer ${manager.token}`);
    expect(historyRes.status).toBe(200);

    const actions = historyRes.body.data.history as Array<{
      action: string;
      oldValue: unknown;
      newValue: unknown;
      user: { id: string };
    }>;
    expect(actions.map((entry) => entry.action)).toEqual([
      'created',
      'assigned',
      'assigned',
      'unassigned',
      'unassigned',
    ]);
    expect(actions[1].newValue).toMatchObject({ id: memberA.id, email: memberA.email });
    expect(actions[2].newValue).toMatchObject({ id: memberB.id, email: memberB.email });
    expect(actions[3]).toMatchObject({
      oldValue: { id: memberA.id, email: memberA.email },
      newValue: null,
      user: { id: manager.id },
    });
    expect(actions[4]).toMatchObject({
      oldValue: { id: memberB.id, email: memberB.email },
      newValue: null,
      user: { id: manager.id },
    });

    // Control task only has 'created' (no bogus cascade unassignment entry)
    const idleHistoryRes = await request(app)
      .get(`/api/tasks/${idleTaskId}/history`)
      .set('Authorization', `Bearer ${manager.token}`);
    expect(idleHistoryRes.body.data.history).toHaveLength(1);
    expect(idleHistoryRes.body.data.history[0].action).toBe('created');
  });

  it('records history entries for successful bulk mutations and omits failed bulk tasks', async () => {
    const task2Res = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ title: 'Bulk Target 2' });
    const task2Id = task2Res.body.data.task.id as string;

    // Move task1 to InProgress first, leave task2 in Backlog
    await request(app)
      .patch(`/api/tasks/${taskId}/status`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ status: 'InProgress' });

    // Bulk move both to InReview -> task1 succeeds, task2 fails (Backlog -> InReview invalid)
    const bulkStatusRes = await request(app)
      .patch('/api/tasks/bulk')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        taskIds: [taskId, task2Id],
        action: 'status',
        value: 'InReview',
      });
    expect(bulkStatusRes.status).toBe(200);
    expect(bulkStatusRes.body.data.summary).toEqual({
      total: 2,
      succeeded: 1,
      failed: 1,
    });

    const bulkDue = '2026-12-30T10:00:00.000Z';
    await request(app)
      .patch('/api/tasks/bulk')
      .set('Authorization', `Bearer ${memberA.token}`)
      .send({
        taskIds: [taskId],
        action: 'dueDate',
        value: bulkDue,
      });

    await request(app)
      .patch('/api/tasks/bulk')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        taskIds: [taskId],
        action: 'assign',
        value: memberB.id,
      });

    await request(app)
      .patch('/api/tasks/bulk')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        taskIds: [taskId],
        action: 'unassign',
        value: memberB.id,
      });

    const task1HistoryRes = await request(app)
      .get(`/api/tasks/${taskId}/history`)
      .set('Authorization', `Bearer ${memberA.token}`);
    expect(
      task1HistoryRes.body.data.history.map((e: { action: string }) => e.action)
    ).toEqual([
      'created',
      'status_change',
      'status_change',
      'field_change',
      'assigned',
      'unassigned',
    ]);

    // Failed bulk status on task2 logged nothing beyond 'created'
    const task2HistoryRes = await request(app)
      .get(`/api/tasks/${task2Id}/history`)
      .set('Authorization', `Bearer ${manager.token}`);
    expect(task2HistoryRes.body.data.history).toHaveLength(1);
    expect(task2HistoryRes.body.data.history[0].action).toBe('created');
  });

  it('supports adding comments into the timeline and enforces project visibility and validation', async () => {
    const commentRes = await request(app)
      .post(`/api/tasks/${taskId}/comments`)
      .set('Authorization', `Bearer ${memberB.token}`)
      .send({ comment: '  Blocked waiting for client sign-off.  ' });

    expect(commentRes.status).toBe(201);
    expect(commentRes.body.data.entry).toMatchObject({
      taskId,
      action: 'comment',
      field: null,
      oldValue: null,
      newValue: null,
      comment: 'Blocked waiting for client sign-off.',
      user: { id: memberB.id, email: memberB.email },
    });

    const emptyCommentRes = await request(app)
      .post(`/api/tasks/${taskId}/comments`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .send({ comment: '   ' });
    expect(emptyCommentRes.status).toBe(400);

    const outsiderComment = await request(app)
      .post(`/api/tasks/${taskId}/comments`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ comment: 'Should be forbidden' });
    expect(outsiderComment.status).toBe(403);

    const outsiderHistory = await request(app)
      .get(`/api/tasks/${taskId}/history`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outsiderHistory.status).toBe(403);

    const unauthHistory = await request(app).get(`/api/tasks/${taskId}/history`);
    expect(unauthHistory.status).toBe(401);

    const timelineRes = await request(app)
      .get(`/api/tasks/${taskId}/history`)
      .set('Authorization', `Bearer ${memberA.token}`);
    expect(timelineRes.status).toBe(200);
    expect(timelineRes.body.data.history).toHaveLength(2);
    expect(timelineRes.body.data.history[0].action).toBe('created');
    expect(timelineRes.body.data.history[1]).toMatchObject({
      action: 'comment',
      comment: 'Blocked waiting for client sign-off.',
    });
  });

  it('prevents editing or deleting history entries and comments via API and Mongoose, even by managers', async () => {
    const commentRes = await request(app)
      .post(`/api/tasks/${taskId}/comments`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .send({ comment: 'Permanent audit note' });
    const entryId = commentRes.body.data.entry.id as string;

    // No PUT/PATCH/DELETE endpoints exist on history or comments (even for managers)
    const httpAttempts = await Promise.all([
      request(app)
        .put(`/api/tasks/${taskId}/history`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ comment: 'Tampered' }),
      request(app)
        .patch(`/api/tasks/${taskId}/history/${entryId}`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ comment: 'Tampered' }),
      request(app)
        .delete(`/api/tasks/${taskId}/history/${entryId}`)
        .set('Authorization', `Bearer ${manager.token}`),
      request(app)
        .put(`/api/tasks/${taskId}/comments/${entryId}`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ comment: 'Tampered' }),
      request(app)
        .delete(`/api/tasks/${taskId}/comments/${entryId}`)
        .set('Authorization', `Bearer ${manager.token}`),
    ]);

    for (const res of httpAttempts) {
      expect(res.status).toBe(404);
    }

    // Schema-level immutability guards block direct Mongoose mutations/deletions
    const existingDoc = await HistoryEntry.findById(entryId);
    expect(existingDoc).not.toBeNull();

    existingDoc!.comment = 'Tampered comment';
    await expect(existingDoc!.save()).rejects.toThrow(/immutable/i);
    await expect(
      HistoryEntry.updateOne({ _id: entryId }, { comment: 'Tampered' })
    ).rejects.toThrow(/immutable/i);
    await expect(
      HistoryEntry.findByIdAndUpdate(entryId, { comment: 'Tampered' })
    ).rejects.toThrow(/immutable/i);
    await expect(HistoryEntry.deleteOne({ _id: entryId })).rejects.toThrow(/immutable/i);
    await expect(HistoryEntry.findByIdAndDelete(entryId)).rejects.toThrow(/immutable/i);

    // Timeline remains intact
    const timelineRes = await request(app)
      .get(`/api/tasks/${taskId}/history`)
      .set('Authorization', `Bearer ${manager.token}`);
    expect(timelineRes.status).toBe(200);
    expect(timelineRes.body.data.history).toHaveLength(2);
    expect(timelineRes.body.data.history[1].comment).toBe('Permanent audit note');
  });
});
