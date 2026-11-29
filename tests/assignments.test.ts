import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app';
import { TaskAssignment } from '../src/models/TaskAssignment';
import { User } from '../src/models/User';
import { generateTokens } from '../src/services/token.service';
import { clearMemoryDB, startMemoryDB, stopMemoryDB } from './helpers/dbMemory';

interface CreatedUser {
  id: string;
  token: string;
  email: string;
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
  return { id: user._id.toString(), token: accessToken, email: user.email };
}

describe('Task Assignments, Cascade & My Tasks API', () => {
  let manager: CreatedUser;
  let member1: CreatedUser;
  let member2: CreatedUser;
  let outsider: CreatedUser;
  let projectAId: string;
  let projectBId: string;
  let taskA1Id: string;
  let taskA2Id: string;
  let taskB1Id: string;

  beforeAll(async () => {
    await startMemoryDB();
  });

  beforeEach(async () => {
    manager = await createTestUser('Maya Manager', 'maya@example.com', 'manager');
    member1 = await createTestUser('Sam Member', 'sam@example.com', 'member');
    member2 = await createTestUser('Alex Member', 'alex@example.com', 'member');
    outsider = await createTestUser('Tina Outsider', 'tina@example.com', 'member');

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

    // Add member1 & member2 to Project A; only member1 to Project B
    await request(app)
      .post(`/api/projects/${projectAId}/members`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: member1.id });
    await request(app)
      .post(`/api/projects/${projectAId}/members`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: member2.id });
    await request(app)
      .post(`/api/projects/${projectBId}/members`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ userId: member1.id });

    const tA1 = await request(app)
      .post(`/api/projects/${projectAId}/tasks`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ title: 'Alpha Task 1' });
    const tA2 = await request(app)
      .post(`/api/projects/${projectAId}/tasks`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ title: 'Alpha Task 2' });
    const tB1 = await request(app)
      .post(`/api/projects/${projectBId}/tasks`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ title: 'Beta Task 1' });

    taskA1Id = tA1.body.data.task.id as string;
    taskA2Id = tA2.body.data.task.id as string;
    taskB1Id = tB1.body.data.task.id as string;
  });

  afterEach(async () => {
    await clearMemoryDB();
  });

  afterAll(async () => {
    await stopMemoryDB();
  });

  describe('Assign, list, and unassign task users', () => {
    it('assigns multiple project members to a task and hydrates assignees across task endpoints', async () => {
      const assign1 = await request(app)
        .post(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${member1.token}`)
        .send({ userId: member1.id });
      expect(assign1.status).toBe(201);
      expect(assign1.body.data.assignee.user.id).toBe(member1.id);

      const assign2 = await request(app)
        .post(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: member2.id });
      expect(assign2.status).toBe(201);

      const listRes = await request(app)
        .get(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${member1.token}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data.assignees).toHaveLength(2);

      // Hydrated on task detail
      const detailRes = await request(app)
        .get(`/api/tasks/${taskA1Id}`)
        .set('Authorization', `Bearer ${member1.token}`);
      expect(detailRes.body.data.task.assignees).toHaveLength(2);

      // Hydrated on project task list
      const projectTasksRes = await request(app)
        .get(`/api/projects/${projectAId}/tasks`)
        .set('Authorization', `Bearer ${member1.token}`);
      const hydrated = projectTasksRes.body.data.tasks.find(
        (t: { id: string }) => t.id === taskA1Id
      );
      expect(hydrated.assignees).toHaveLength(2);

      // Hydrated on task update & status transition
      const updateRes = await request(app)
        .put(`/api/tasks/${taskA1Id}`)
        .set('Authorization', `Bearer ${member1.token}`)
        .send({ priority: 'High' });
      expect(updateRes.body.data.task.assignees).toHaveLength(2);

      const statusRes = await request(app)
        .patch(`/api/tasks/${taskA1Id}/status`)
        .set('Authorization', `Bearer ${member1.token}`)
        .send({ status: 'InProgress' });
      expect(statusRes.body.data.task.assignees).toHaveLength(2);

      // Unassign member2
      const unassignRes = await request(app)
        .delete(`/api/tasks/${taskA1Id}/assignees/${member2.id}`)
        .set('Authorization', `Bearer ${member1.token}`);
      expect(unassignRes.status).toBe(200);

      const afterUnassign = await request(app)
        .get(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${member1.token}`);
      expect(afterUnassign.body.data.assignees).toHaveLength(1);
      expect(afterUnassign.body.data.assignees[0].user.id).toBe(member1.id);
    });

    it('rejects assigning non-project-members (even managers not on project), duplicates, and missing users', async () => {
      const outsiderAssign = await request(app)
        .post(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: outsider.id });
      expect(outsiderAssign.status).toBe(400);
      expect(outsiderAssign.body.error.code).toBe('NOT_PROJECT_MEMBER');

      // Manager is not in ProjectMember unless explicitly added
      const managerAssign = await request(app)
        .post(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: manager.id });
      expect(managerAssign.status).toBe(400);
      expect(managerAssign.body.error.code).toBe('NOT_PROJECT_MEMBER');

      // Duplicate assignment rejected with 409
      await request(app)
        .post(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: member1.id });
      const dupAssign = await request(app)
        .post(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: member1.id });
      expect(dupAssign.status).toBe(409);

      // Missing user rejected with 404
      const missingUser = new mongoose.Types.ObjectId().toString();
      const missingRes = await request(app)
        .post(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: missingUser });
      expect(missingRes.status).toBe(404);

      // Unassigning someone not assigned returns 404
      const unassignMissing = await request(app)
        .delete(`/api/tasks/${taskA1Id}/assignees/${member2.id}`)
        .set('Authorization', `Bearer ${manager.token}`);
      expect(unassignMissing.status).toBe(404);
    });

    it('forbids project outsiders from viewing or modifying task assignees', async () => {
      const listDenied = await request(app)
        .get(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${outsider.token}`);
      expect(listDenied.status).toBe(403);

      const assignDenied = await request(app)
        .post(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${outsider.token}`)
        .send({ userId: member1.id });
      expect(assignDenied.status).toBe(403);
    });
  });

  describe('Cascade Unassignment & Deletion Cleanup', () => {
    it('unassigns user from all tasks in a project when removed from that project while keeping other projects intact', async () => {
      await request(app)
        .post(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: member1.id });
      await request(app)
        .post(`/api/tasks/${taskA2Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: member1.id });
      await request(app)
        .post(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: member2.id });
      await request(app)
        .post(`/api/tasks/${taskB1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: member1.id });

      // Remove member1 from Project A
      const removeRes = await request(app)
        .delete(`/api/projects/${projectAId}/members/${member1.id}`)
        .set('Authorization', `Bearer ${manager.token}`);
      expect(removeRes.status).toBe(200);

      // member1 unassigned from Project A tasks, member2 untouched
      const a1Assignees = await TaskAssignment.find({ task: taskA1Id });
      expect(a1Assignees).toHaveLength(1);
      expect(a1Assignees[0].user.toString()).toBe(member2.id);

      const a2Assignees = await TaskAssignment.find({ task: taskA2Id });
      expect(a2Assignees).toHaveLength(0);

      // member1 remains assigned in Project B
      const b1Assignees = await TaskAssignment.find({ task: taskB1Id });
      expect(b1Assignees).toHaveLength(1);
      expect(b1Assignees[0].user.toString()).toBe(member1.id);
    });

    it('cleans up TaskAssignment records when a task is deleted', async () => {
      await request(app)
        .post(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: member1.id });

      const delRes = await request(app)
        .delete(`/api/tasks/${taskA1Id}`)
        .set('Authorization', `Bearer ${manager.token}`);
      expect(delRes.status).toBe(200);

      const remaining = await TaskAssignment.find({ task: taskA1Id });
      expect(remaining).toHaveLength(0);
    });
  });

  describe('My Tasks Across Projects (GET /api/users/me/tasks)', () => {
    it('returns all tasks assigned to the user across active projects and hides archived projects by default', async () => {
      await request(app)
        .post(`/api/tasks/${taskA1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: member1.id });
      await request(app)
        .post(`/api/tasks/${taskB1Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: member1.id });
      await request(app)
        .post(`/api/tasks/${taskA2Id}/assignees`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ userId: member2.id });

      const myTasksRes = await request(app)
        .get('/api/users/me/tasks')
        .set('Authorization', `Bearer ${member1.token}`);
      expect(myTasksRes.status).toBe(200);
      expect(myTasksRes.body.data.tasks).toHaveLength(2);
      const ids = myTasksRes.body.data.tasks.map((t: { id: string }) => t.id);
      expect(ids).toContain(taskA1Id);
      expect(ids).toContain(taskB1Id);
      expect(ids).not.toContain(taskA2Id);

      // Archive Project B -> hidden by default, shown with ?includeArchived=true
      await request(app)
        .patch(`/api/projects/${projectBId}/archive`)
        .set('Authorization', `Bearer ${manager.token}`);

      const defaultMyTasks = await request(app)
        .get('/api/users/me/tasks')
        .set('Authorization', `Bearer ${member1.token}`);
      expect(defaultMyTasks.body.data.tasks).toHaveLength(1);
      expect(defaultMyTasks.body.data.tasks[0].id).toBe(taskA1Id);

      const withArchived = await request(app)
        .get('/api/users/me/tasks?includeArchived=true')
        .set('Authorization', `Bearer ${member1.token}`);
      expect(withArchived.body.data.tasks).toHaveLength(2);
    });

    it('requires authentication on /api/users/me/tasks', async () => {
      const res = await request(app).get('/api/users/me/tasks');
      expect(res.status).toBe(401);
    });
  });
});
