import request from 'supertest';
import app from '../src/app';
import { HistoryEntry } from '../src/models/HistoryEntry';
import { Task } from '../src/models/Task';
import { User } from '../src/models/User';
import { DEMO_PASSWORD, DEMO_USERS, seedDatabase } from '../src/seed';
import { clearMemoryDB, startMemoryDB, stopMemoryDB } from './helpers/dbMemory';

describe('Database Seed & Demo Data Verification (Module 12)', () => {
  beforeAll(async () => {
    await startMemoryDB();
  });

  afterEach(async () => {
    await clearMemoryDB();
  });

  afterAll(async () => {
    await stopMemoryDB();
  });

  it('seeds complete portfolio data idempotently and supports reset mode', async () => {
    const first = await seedDatabase();
    expect(first.skipped).toBe(false);
    expect(first.users).toBe(5);
    expect(first.projects).toBe(5);
    expect(first.tasks).toBe(24);
    expect(first.dependencies).toBe(3);

    const [managersCount, membersCount, statuses, priorities, commentCount] =
      await Promise.all([
        User.countDocuments({ role: 'manager' }),
        User.countDocuments({ role: 'member' }),
        Task.distinct('status'),
        Task.distinct('priority'),
        HistoryEntry.countDocuments({ action: 'comment' }),
      ]);

    expect(managersCount).toBe(2);
    expect(membersCount).toBe(3);
    expect(statuses.sort()).toEqual(
      ['Backlog', 'Blocked', 'Done', 'InProgress', 'InReview'].sort()
    );
    expect(priorities.sort()).toEqual(['Critical', 'High', 'Low', 'Medium'].sort());
    expect(commentCount).toBeGreaterThanOrEqual(4);

    // Re-running without --reset is idempotent and does not duplicate records
    const second = await seedDatabase();
    expect(second.skipped).toBe(true);
    expect(second.users).toBe(5);
    expect(second.tasks).toBe(24);

    // Explicit reset wipes cleanly (including HistoryEntry via collection) and re-seeds
    const resetRun = await seedDatabase({ reset: true });
    expect(resetRun.skipped).toBe(false);
    expect(resetRun.users).toBe(5);
    expect(resetRun.tasks).toBe(24);
  });

  it('powers end-to-end authentication, dashboard, history, search, and overdue alerts from seeded data', async () => {
    await seedDatabase();

    const managerSpec = DEMO_USERS[0];
    const memberSpec = DEMO_USERS[2]; // sam

    const [managerLogin, memberLogin] = await Promise.all([
      request(app).post('/api/auth/login').send({
        email: managerSpec.email,
        password: DEMO_PASSWORD,
      }),
      request(app).post('/api/auth/login').send({
        email: memberSpec.email,
        password: DEMO_PASSWORD,
      }),
    ]);

    expect(managerLogin.status).toBe(200);
    expect(memberLogin.status).toBe(200);
    const managerToken = managerLogin.body.data.tokens.accessToken as string;
    const memberToken = memberLogin.body.data.tokens.accessToken as string;

    // Default projects hide archived LEG; includeArchived reveals all 5
    const [activeProjectsRes, allProjectsRes] = await Promise.all([
      request(app)
        .get('/api/projects')
        .set('Authorization', `Bearer ${managerToken}`),
      request(app)
        .get('/api/projects?includeArchived=true')
        .set('Authorization', `Bearer ${managerToken}`),
    ]);
    expect(activeProjectsRes.status).toBe(200);
    expect(activeProjectsRes.body.data.projects).toHaveLength(4);
    expect(allProjectsRes.body.data.projects).toHaveLength(5);

    // Manager dashboard reports seeded open, overdue, dueThisWeek, completedThisWeek, and 8-week trend
    const dashboardRes = await request(app)
      .get('/api/dashboard')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(dashboardRes.status).toBe(200);
    expect(dashboardRes.body.data.openTasks).toBeGreaterThan(0);
    expect(dashboardRes.body.data.overdueTasks).toBeGreaterThan(0);
    expect(dashboardRes.body.data.completedThisWeek).toBeGreaterThanOrEqual(2);
    expect(dashboardRes.body.data.weeklyCompletions).toHaveLength(8);
    expect(
      dashboardRes.body.data.weeklyCompletions.some(
        (point: { count: number }) => point.count > 0
      )
    ).toBe(true);

    // Seeded Sam alerts: FIN-2 active, API-3 pre-dismissed, LEG-3 hidden (archived)
    const [alertsRes, countRes] = await Promise.all([
      request(app).get('/api/alerts').set('Authorization', `Bearer ${memberToken}`),
      request(app)
        .get('/api/alerts/count')
        .set('Authorization', `Bearer ${memberToken}`),
    ]);
    expect(alertsRes.status).toBe(200);
    expect(countRes.status).toBe(200);
    expect(alertsRes.body.data.count).toBe(1);
    expect(countRes.body.data.count).toBe(1);
    expect(alertsRes.body.data.alerts[0].task.title).toBe(
      'Overdue wireframe accessibility audit'
    );

    // Seeded blocked tasks expose chronological history and comments
    const blockedRes = await request(app)
      .get('/api/tasks?status=Blocked')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(blockedRes.status).toBe(200);
    expect(blockedRes.body.data.tasks.length).toBeGreaterThanOrEqual(2);

    const blockedTaskId = blockedRes.body.data.tasks[0].id as string;
    const historyRes = await request(app)
      .get(`/api/tasks/${blockedTaskId}/history`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data.history.length).toBeGreaterThanOrEqual(3);
  });
});
