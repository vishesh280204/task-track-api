import request from 'supertest';
import app from '../src/app';
import { Alert } from '../src/models/Alert';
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

function daysFromNow(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000).toISOString();
}

describe('Overdue Alerts API (Module 11)', () => {
  let manager: CreatedUser;
  let memberA: CreatedUser;
  let memberB: CreatedUser;
  let projectId: string;
  let overdueTaskId: string;
  let futureTaskId: string;
  let noDueTaskId: string;
  let doneOverdueTaskId: string;

  beforeAll(async () => {
    await startMemoryDB();
  });

  beforeEach(async () => {
    manager = await createTestUser('Maya Manager', 'maya@example.com', 'manager');
    memberA = await createTestUser('Sam Member', 'sam@example.com', 'member');
    memberB = await createTestUser('Alex Member', 'alex@example.com', 'member');

    const projRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ key: 'ALR', name: 'Alerts Project' });
    projectId = projRes.body.data.project.id as string;

    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: memberA.id });
    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: memberB.id });

    const createTask = async (payload: Record<string, unknown>) => {
      const res = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send(payload);
      return res.body.data.task.id as string;
    };

    overdueTaskId = await createTask({
      title: 'Overdue Client Deliverable',
      priority: 'Critical',
      dueDate: daysFromNow(-3),
    });
    futureTaskId = await createTask({
      title: 'Future Milestone',
      dueDate: daysFromNow(5),
    });
    noDueTaskId = await createTask({
      title: 'Unscheduled Research',
    });
    doneOverdueTaskId = await createTask({
      title: 'Completed Past Due',
      dueDate: daysFromNow(-5),
    });

    // Move doneOverdueTask to Done
    for (const status of ['InProgress', 'InReview', 'Done']) {
      await request(app)
        .patch(`/api/tasks/${doneOverdueTaskId}/status`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ status });
    }

    // Assign all 4 tasks to memberA; assign overdueTaskId only? Keep memberB unassigned from overdueTaskId
    for (const tid of [overdueTaskId, futureTaskId, noDueTaskId, doneOverdueTaskId]) {
      await request(app)
        .post(`/api/tasks/${tid}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: memberA.id });
    }
  });

  afterEach(async () => {
    await clearMemoryDB();
  });

  afterAll(async () => {
    await stopMemoryDB();
  });

  it('generates overdue alerts strictly for active non-Done assigned tasks and matches /count concurrently', async () => {
    // Concurrent count + list queries must upsert cleanly without duplicate-key errors
    const [countRes, listRes, memberBList, unauthRes] = await Promise.all([
      request(app)
        .get('/api/alerts/count')
        .set('Authorization', `Bearer ${memberA.token}`),
      request(app)
        .get('/api/alerts')
        .set('Authorization', `Bearer ${memberA.token}`),
      request(app)
        .get('/api/alerts')
        .set('Authorization', `Bearer ${memberB.token}`),
      request(app).get('/api/alerts/count'),
    ]);

    expect(unauthRes.status).toBe(401);
    expect(countRes.status).toBe(200);
    expect(countRes.body.data.count).toBe(1);

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.count).toBe(1);
    expect(listRes.body.data.alerts).toHaveLength(1);
    expect(listRes.body.data.alerts[0]).toMatchObject({
      taskId: overdueTaskId,
      userId: memberA.id,
      dismissed: false,
      task: {
        id: overdueTaskId,
        title: 'Overdue Client Deliverable',
        priority: 'Critical',
        project: { id: projectId, key: 'ALR', name: 'Alerts Project', archived: false },
      },
    });

    // memberB has no assigned overdue tasks
    expect(memberBList.status).toBe(200);
    expect(memberBList.body.data).toEqual({ alerts: [], count: 0 });
  });

  it('allows an assigned user to dismiss their alert, rejects non-owners, and re-triggers when dueDate changes', async () => {
    const initialRes = await request(app)
      .get('/api/alerts')
      .set('Authorization', `Bearer ${memberA.token}`);
    const alertId = initialRes.body.data.alerts[0].id as string;

    // Even a manager cannot dismiss someone else's alert
    const otherDismiss = await request(app)
      .patch(`/api/alerts/${alertId}/dismiss`)
      .set('Authorization', `Bearer ${manager.token}`);
    expect(otherDismiss.status).toBe(403);

    // Assigned owner dismisses the alert
    const dismissRes = await request(app)
      .patch(`/api/alerts/${alertId}/dismiss`)
      .set('Authorization', `Bearer ${memberA.token}`);
    expect(dismissRes.status).toBe(200);
    expect(dismissRes.body.data.alert.dismissed).toBe(true);

    // Active alerts & badge count are now 0
    const afterDismissCount = await request(app)
      .get('/api/alerts/count')
      .set('Authorization', `Bearer ${memberA.token}`);
    expect(afterDismissCount.body.data.count).toBe(0);

    // Updating dueDate to another past date via PUT re-triggers the alert
    const updatedPastDue = daysFromNow(-1);
    await request(app)
      .put(`/api/tasks/${overdueTaskId}`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ dueDate: updatedPastDue });

    const retriggeredRes = await request(app)
      .get('/api/alerts')
      .set('Authorization', `Bearer ${memberA.token}`);
    expect(retriggeredRes.status).toBe(200);
    expect(retriggeredRes.body.data.count).toBe(1);
    expect(retriggeredRes.body.data.alerts[0].dismissed).toBe(false);
    expect(
      new Date(retriggeredRes.body.data.alerts[0].dueDateSnapshot).toISOString()
    ).toBe(updatedPastDue);

    // Dismiss again, then change dueDate via PATCH /api/tasks/bulk to verify bulk re-trigger
    const newAlertId = retriggeredRes.body.data.alerts[0].id as string;
    await request(app)
      .patch(`/api/alerts/${newAlertId}/dismiss`)
      .set('Authorization', `Bearer ${memberA.token}`);

    const bulkPastDue = daysFromNow(-2);
    await request(app)
      .patch('/api/tasks/bulk')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        taskIds: [overdueTaskId],
        action: 'dueDate',
        value: bulkPastDue,
      });

    const bulkRetriggerRes = await request(app)
      .get('/api/alerts/count')
      .set('Authorization', `Bearer ${memberA.token}`);
    expect(bulkRetriggerRes.body.data.count).toBe(1);
  });

  it('hides alerts when project is archived, returns them on restore, and clears alerts on Done or unassign/delete', async () => {
    // Archive project -> active alerts become 0
    await request(app)
      .patch(`/api/projects/${projectId}/archive`)
      .set('Authorization', `Bearer ${manager.token}`);

    const archivedAlerts = await request(app)
      .get('/api/alerts/count')
      .set('Authorization', `Bearer ${memberA.token}`);
    expect(archivedAlerts.body.data.count).toBe(0);

    // Restore project -> overdue alert reappears
    await request(app)
      .patch(`/api/projects/${projectId}/restore`)
      .set('Authorization', `Bearer ${manager.token}`);

    const restoredAlerts = await request(app)
      .get('/api/alerts')
      .set('Authorization', `Bearer ${memberA.token}`);
    expect(restoredAlerts.body.data.count).toBe(1);

    // Unassign memberA -> alert document is deleted
    await request(app)
      .delete(`/api/tasks/${overdueTaskId}/assignees/${memberA.id}`)
      .set('Authorization', `Bearer ${manager.token}`);

    const afterUnassign = await request(app)
      .get('/api/alerts/count')
      .set('Authorization', `Bearer ${memberA.token}`);
    expect(afterUnassign.body.data.count).toBe(0);
    expect(await Alert.countDocuments({ task: overdueTaskId, user: memberA.id })).toBe(0);

    // Re-assign memberB, trigger alert, then delete task -> Alert is cleaned up
    await request(app)
      .post(`/api/tasks/${overdueTaskId}/assignees`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: memberB.id });

    const bAlerts = await request(app)
      .get('/api/alerts/count')
      .set('Authorization', `Bearer ${memberB.token}`);
    expect(bAlerts.body.data.count).toBe(1);

    await request(app)
      .delete(`/api/tasks/${overdueTaskId}`)
      .set('Authorization', `Bearer ${manager.token}`);

    expect(await Alert.countDocuments({ task: overdueTaskId })).toBe(0);
  });
});
