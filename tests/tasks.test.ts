import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app';
import { TaskDependency } from '../src/models/TaskDependency';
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

describe('Tasks CRUD & Dependencies API (/api/projects/:projectId/tasks, /api/tasks)', () => {
  let manager: CreatedUser;
  let memberA: CreatedUser;
  let memberB: CreatedUser;
  let projectAId: string;
  let projectBId: string;

  beforeAll(async () => {
    await startMemoryDB();
  });

  beforeEach(async () => {
    manager = await createTestUser('Maya Manager', 'maya@example.com', 'manager');
    memberA = await createTestUser('Sam Member', 'sam@example.com', 'member');
    memberB = await createTestUser('Tina Outsider', 'tina@example.com', 'member');

    const pA = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ key: 'PROJA', name: 'Project Alpha' });
    projectAId = pA.body.data.project.id as string;

    const pB = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ key: 'PROJB', name: 'Project Beta' });
    projectBId = pB.body.data.project.id as string;

    await request(app)
      .post(`/api/projects/${projectAId}/members`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: memberA.id });
  });

  afterEach(async () => {
    await clearMemoryDB();
  });

  afterAll(async () => {
    await stopMemoryDB();
  });

  describe('Project-scoped task creation & listing', () => {
    it('creates a task defaulting to Backlog and lists it under its project', async () => {
      const due = '2026-12-20T00:00:00.000Z';
      const createRes = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({
          title: 'Build auth UI',
          description: 'Login and registration forms',
          priority: 'High',
          dueDate: due,
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.success).toBe(true);
      expect(createRes.body.data.task).toMatchObject({
        id: expect.any(String),
        projectId: projectAId,
        project: { id: projectAId, key: 'PROJA', name: 'Project Alpha' },
        title: 'Build auth UI',
        description: 'Login and registration forms',
        status: 'Backlog',
        preBlockedStatus: null,
        priority: 'High',
        blockedBy: [],
        assignees: [],
      });
      expect(new Date(createRes.body.data.task.dueDate).toISOString()).toBe(due);

      const listRes = await request(app)
        .get(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${memberA.token}`);

      expect(listRes.status).toBe(200);
      expect(listRes.body.data.tasks).toHaveLength(1);
      expect(listRes.body.data.tasks[0].title).toBe('Build auth UI');
    });

    it('rejects unauthenticated access and forbids members outside the project', async () => {
      const unauth = await request(app).get(`/api/projects/${projectAId}/tasks`);
      expect(unauth.status).toBe(401);

      const createDenied = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${memberB.token}`)
        .send({ title: 'Sneaky task' });
      expect(createDenied.status).toBe(403);

      const listDenied = await request(app)
        .get(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${memberB.token}`);
      expect(listDenied.status).toBe(403);
    });

    it('validates task inputs and rejects missing project IDs', async () => {
      const badBody = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'A', priority: 'Urgent', dueDate: 'not-a-date' });
      expect(badBody.status).toBe(400);
      expect(badBody.body.error.code).toBe('VALIDATION_ERROR');

      const missingProjId = new mongoose.Types.ObjectId().toString();
      const missingProj = await request(app)
        .post(`/api/projects/${missingProjId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Valid Title' });
      expect(missingProj.status).toBe(404);
    });

    it('preserves project tasks when project is archived', async () => {
      await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Preserved Task' });

      await request(app)
        .patch(`/api/projects/${projectAId}/archive`)
        .set('Authorization', `Bearer ${manager.token}`);

      const listRes = await request(app)
        .get(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data.tasks).toHaveLength(1);
      expect(listRes.body.data.tasks[0].title).toBe('Preserved Task');
    });
  });

  describe('Task Detail, Edit & Manager-Only Deletion', () => {
    let taskId: string;

    beforeEach(async () => {
      const created = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Initial Task', description: 'First pass', priority: 'Low' });
      taskId = created.body.data.task.id as string;
    });

    it('fetches task detail for project member and denies outsider member', async () => {
      const allowed = await request(app)
        .get(`/api/tasks/${taskId}`)
        .set('Authorization', `Bearer ${memberA.token}`);
      expect(allowed.status).toBe(200);
      expect(allowed.body.data.task).toMatchObject({
        id: taskId,
        title: 'Initial Task',
        blockedBy: [],
        blocking: [],
        assignees: [],
      });

      const denied = await request(app)
        .get(`/api/tasks/${taskId}`)
        .set('Authorization', `Bearer ${memberB.token}`);
      expect(denied.status).toBe(403);
    });

    it('updates task title, description, priority, and dueDate (including clearing to null)', async () => {
      const due = '2026-12-25T12:00:00.000Z';
      const updateRes = await request(app)
        .put(`/api/tasks/${taskId}`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({
          title: 'Updated Task',
          description: 'Refined scope',
          priority: 'Critical',
          dueDate: due,
          status: 'Done', // Must not bypass lifecycle
        });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.data.task).toMatchObject({
        title: 'Updated Task',
        description: 'Refined scope',
        priority: 'Critical',
        status: 'Backlog',
      });
      expect(new Date(updateRes.body.data.task.dueDate).toISOString()).toBe(due);

      const clearDueRes = await request(app)
        .put(`/api/tasks/${taskId}`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ dueDate: null });
      expect(clearDueRes.status).toBe(200);
      expect(clearDueRes.body.data.task.dueDate).toBeNull();

      const emptyRes = await request(app)
        .put(`/api/tasks/${taskId}`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({});
      expect(emptyRes.status).toBe(400);
    });

    it('forbids members from deleting tasks and allows managers to delete with dependency cleanup', async () => {
      const blockerRes = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Blocker Task' });
      const blockerId = blockerRes.body.data.task.id as string;

      await request(app)
        .post(`/api/tasks/${taskId}/dependencies`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ blockedById: blockerId });

      const memberDelete = await request(app)
        .delete(`/api/tasks/${taskId}`)
        .set('Authorization', `Bearer ${memberA.token}`);
      expect(memberDelete.status).toBe(403);

      const managerDelete = await request(app)
        .delete(`/api/tasks/${taskId}`)
        .set('Authorization', `Bearer ${manager.token}`);
      expect(managerDelete.status).toBe(200);

      const fetchDeleted = await request(app)
        .get(`/api/tasks/${taskId}`)
        .set('Authorization', `Bearer ${manager.token}`);
      expect(fetchDeleted.status).toBe(404);

      const remainingDeps = await TaskDependency.find({ task: taskId });
      expect(remainingDeps).toHaveLength(0);
    });
  });

  describe('Blocking Dependencies (Same-Project Rule)', () => {
    let task1Id: string;
    let task2Id: string;
    let otherProjectTaskId: string;

    beforeEach(async () => {
      const t1 = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Task 1 (Schema)' });
      const t2 = await request(app)
        .post(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Task 2 (API)' });
      const tOther = await request(app)
        .post(`/api/projects/${projectBId}/tasks`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ title: 'Other Project Task' });

      task1Id = t1.body.data.task.id as string;
      task2Id = t2.body.data.task.id as string;
      otherProjectTaskId = tOther.body.data.task.id as string;
    });

    it('adds and removes same-project blocking dependencies and surfaces them in task views', async () => {
      const addRes = await request(app)
        .post(`/api/tasks/${task2Id}/dependencies`)
        .set('Authorization', `Bearer ${memberA.token}`)
        .send({ blockedById: task1Id });

      expect(addRes.status).toBe(201);
      expect(addRes.body.data.dependency).toMatchObject({
        taskId: task2Id,
        blockedBy: { id: task1Id, title: 'Task 1 (Schema)', status: 'Backlog' },
      });

      // Detail shows blockedBy on task2 and blocking on task1
      const t2Detail = await request(app)
        .get(`/api/tasks/${task2Id}`)
        .set('Authorization', `Bearer ${memberA.token}`);
      expect(t2Detail.body.data.task.blockedBy).toHaveLength(1);
      expect(t2Detail.body.data.task.blockedBy[0].id).toBe(task1Id);

      const t1Detail = await request(app)
        .get(`/api/tasks/${task1Id}`)
        .set('Authorization', `Bearer ${memberA.token}`);
      expect(t1Detail.body.data.task.blocking).toHaveLength(1);
      expect(t1Detail.body.data.task.blocking[0].id).toBe(task2Id);

      // Project list also surfaces blockedBy
      const projectList = await request(app)
        .get(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${memberA.token}`);
      const t2FromList = projectList.body.data.tasks.find(
        (t: { id: string }) => t.id === task2Id
      );
      expect(t2FromList.blockedBy).toHaveLength(1);

      // Remove dependency
      const removeRes = await request(app)
        .delete(`/api/tasks/${task2Id}/dependencies/${task1Id}`)
        .set('Authorization', `Bearer ${memberA.token}`);
      expect(removeRes.status).toBe(200);

      const removeMissing = await request(app)
        .delete(`/api/tasks/${task2Id}/dependencies/${task1Id}`)
        .set('Authorization', `Bearer ${memberA.token}`);
      expect(removeMissing.status).toBe(404);
    });

    it('rejects self-blocking, cross-project blockers, duplicates, and circular pairs', async () => {
      const selfRes = await request(app)
        .post(`/api/tasks/${task1Id}/dependencies`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ blockedById: task1Id });
      expect(selfRes.status).toBe(400);

      const crossRes = await request(app)
        .post(`/api/tasks/${task1Id}/dependencies`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ blockedById: otherProjectTaskId });
      expect(crossRes.status).toBe(400);

      await request(app)
        .post(`/api/tasks/${task2Id}/dependencies`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ blockedById: task1Id });

      const dupRes = await request(app)
        .post(`/api/tasks/${task2Id}/dependencies`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ blockedById: task1Id });
      expect(dupRes.status).toBe(409);

      const circularRes = await request(app)
        .post(`/api/tasks/${task1Id}/dependencies`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ blockedById: task2Id });
      expect(circularRes.status).toBe(400);
    });
  });
});
