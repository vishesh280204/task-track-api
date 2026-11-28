import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app';
import { User } from '../src/models/User';
import { generateTokens } from '../src/services/token.service';
import { clearMemoryDB, startMemoryDB, stopMemoryDB } from './helpers/dbMemory';

interface CreatedUser {
  id: string;
  token: string;
  email: string;
  name: string;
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
    token: accessToken,
    email: user.email,
    name: user.name,
  };
}

describe('Projects & Members API (/api/projects, /api/users)', () => {
  let manager1: CreatedUser;
  let manager2: CreatedUser;
  let member1: CreatedUser;
  let member2: CreatedUser;

  beforeAll(async () => {
    await startMemoryDB();
  });

  beforeEach(async () => {
    manager1 = await createTestUser('Maya Manager', 'maya@example.com', 'manager');
    manager2 = await createTestUser('Leo Lead', 'leo@example.com', 'manager');
    member1 = await createTestUser('Sam Staff', 'sam@example.com', 'member');
    member2 = await createTestUser('Tina Tech', 'tina@example.com', 'member');
  });

  afterEach(async () => {
    await clearMemoryDB();
  });

  afterAll(async () => {
    await stopMemoryDB();
  });

  describe('Authentication & Role Guards', () => {
    it('requires authentication on /api/projects and /api/users', async () => {
      const projectsRes = await request(app).get('/api/projects');
      expect(projectsRes.status).toBe(401);

      const usersRes = await request(app).get('/api/users');
      expect(usersRes.status).toBe(401);
    });

    it('forbids members from creating, editing, archiving, restoring, or managing members', async () => {
      const created = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: 'ACME', name: 'Acme Portal' });
      const projectId = created.body.data.project.id as string;

      const createRes = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${member1.token}`)
        .send({ key: 'NOPE', name: 'Unauthorized Project' });
      expect(createRes.status).toBe(403);

      const updateRes = await request(app)
        .put(`/api/projects/${projectId}`)
        .set('Authorization', `Bearer ${member1.token}`)
        .send({ name: 'Hacked' });
      expect(updateRes.status).toBe(403);

      const archiveRes = await request(app)
        .patch(`/api/projects/${projectId}/archive`)
        .set('Authorization', `Bearer ${member1.token}`);
      expect(archiveRes.status).toBe(403);

      const restoreRes = await request(app)
        .patch(`/api/projects/${projectId}/restore`)
        .set('Authorization', `Bearer ${member1.token}`);
      expect(restoreRes.status).toBe(403);

      const addMemberRes = await request(app)
        .post(`/api/projects/${projectId}/members`)
        .set('Authorization', `Bearer ${member1.token}`)
        .send({ userId: member2.id });
      expect(addMemberRes.status).toBe(403);

      const removeMemberRes = await request(app)
        .delete(`/api/projects/${projectId}/members/${member2.id}`)
        .set('Authorization', `Bearer ${member1.token}`);
      expect(removeMemberRes.status).toBe(403);
    });
  });

  describe('Project CRUD & Validation', () => {
    it('creates a project with normalized uppercase key and default owner', async () => {
      const res = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({
          key: 'crm1',
          name: 'Client CRM Refresh',
          description: 'Q4 portal rebuild',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.project).toMatchObject({
        id: expect.any(String),
        key: 'CRM1',
        name: 'Client CRM Refresh',
        description: 'Q4 portal rebuild',
        archived: false,
        owner: {
          id: manager1.id,
          name: 'Maya Manager',
          email: 'maya@example.com',
          role: 'manager',
        },
      });
    });

    it('rejects duplicate project keys with 409 CONFLICT', async () => {
      await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: 'WEB', name: 'Website One' });

      const dupRes = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: 'web', name: 'Website Two' });

      expect(dupRes.status).toBe(409);
      expect(dupRes.body.error.code).toBe('CONFLICT');
    });

    it('validates key format, ObjectIds, and nonexistent owners', async () => {
      const badKeyRes = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: '1INVALID!', name: 'Bad Key' });
      expect(badKeyRes.status).toBe(400);
      expect(badKeyRes.body.error.code).toBe('VALIDATION_ERROR');

      const missingOwnerId = new mongoose.Types.ObjectId().toString();
      const missingOwnerRes = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: 'GOOD', name: 'Missing Owner', ownerId: missingOwnerId });
      expect(missingOwnerRes.status).toBe(404);

      const badParamRes = await request(app)
        .get('/api/projects/not-a-valid-objectid')
        .set('Authorization', `Bearer ${manager1.token}`);
      expect(badParamRes.status).toBe(400);
    });

    it('updates project fields and owner while rejecting empty payloads or key collisions', async () => {
      const p1 = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: 'ALPHA', name: 'Alpha' });
      const p2 = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: 'BETA', name: 'Beta' });

      const alphaId = p1.body.data.project.id as string;
      const betaId = p2.body.data.project.id as string;

      const updateRes = await request(app)
        .put(`/api/projects/${alphaId}`)
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({
          key: 'ALP2',
          name: 'Alpha Updated',
          description: 'Updated description',
          ownerId: manager2.id,
        });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.data.project).toMatchObject({
        key: 'ALP2',
        name: 'Alpha Updated',
        description: 'Updated description',
        owner: { id: manager2.id, name: 'Leo Lead' },
      });

      const collisionRes = await request(app)
        .put(`/api/projects/${betaId}`)
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: 'ALP2' });
      expect(collisionRes.status).toBe(409);

      const emptyRes = await request(app)
        .put(`/api/projects/${alphaId}`)
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({});
      expect(emptyRes.status).toBe(400);
    });
  });

  describe('Archive, Restore & Visibility', () => {
    it('hides archived projects from default views without losing data and restores them', async () => {
      const p1Res = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: 'ACTIVE', name: 'Active Project' });
      const p2Res = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: 'OLD', name: 'Legacy Project', description: 'Keep me safe' });

      const activeId = p1Res.body.data.project.id as string;
      const oldId = p2Res.body.data.project.id as string;

      await request(app)
        .post(`/api/projects/${activeId}/members`)
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ userId: member1.id });
      await request(app)
        .post(`/api/projects/${oldId}/members`)
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ userId: member1.id });

      const archiveRes = await request(app)
        .patch(`/api/projects/${oldId}/archive`)
        .set('Authorization', `Bearer ${manager1.token}`);
      expect(archiveRes.status).toBe(200);
      expect(archiveRes.body.data.project.archived).toBe(true);

      // Default list excludes archived for both managers and members
      const mgrDefault = await request(app)
        .get('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`);
      expect(mgrDefault.body.data.projects).toHaveLength(1);
      expect(mgrDefault.body.data.projects[0].key).toBe('ACTIVE');

      const memberDefault = await request(app)
        .get('/api/projects')
        .set('Authorization', `Bearer ${member1.token}`);
      expect(memberDefault.body.data.projects).toHaveLength(1);
      expect(memberDefault.body.data.projects[0].key).toBe('ACTIVE');

      // Archived filter and includeArchived show preserved project
      const mgrArchivedOnly = await request(app)
        .get('/api/projects?archived=true')
        .set('Authorization', `Bearer ${manager1.token}`);
      expect(mgrArchivedOnly.body.data.projects).toHaveLength(1);
      expect(mgrArchivedOnly.body.data.projects[0]).toMatchObject({
        key: 'OLD',
        description: 'Keep me safe',
        archived: true,
      });

      const mgrAll = await request(app)
        .get('/api/projects?includeArchived=true')
        .set('Authorization', `Bearer ${manager1.token}`);
      expect(mgrAll.body.data.projects).toHaveLength(2);

      // Restore brings it back into default views
      const restoreRes = await request(app)
        .patch(`/api/projects/${oldId}/restore`)
        .set('Authorization', `Bearer ${manager1.token}`);
      expect(restoreRes.status).toBe(200);
      expect(restoreRes.body.data.project.archived).toBe(false);

      const mgrAfterRestore = await request(app)
        .get('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`);
      expect(mgrAfterRestore.body.data.projects).toHaveLength(2);
    });

    it('restricts members to only projects they belong to', async () => {
      const p1Res = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: 'ONE', name: 'Project One' });
      const p2Res = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: 'TWO', name: 'Project Two' });

      const p1Id = p1Res.body.data.project.id as string;
      const p2Id = p2Res.body.data.project.id as string;

      await request(app)
        .post(`/api/projects/${p1Id}/members`)
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ userId: member1.id });

      const memberList = await request(app)
        .get('/api/projects')
        .set('Authorization', `Bearer ${member1.token}`);
      expect(memberList.status).toBe(200);
      expect(memberList.body.data.projects).toHaveLength(1);
      expect(memberList.body.data.projects[0].id).toBe(p1Id);

      // Member can inspect Project One, but gets 403 on Project Two
      const allowedDetail = await request(app)
        .get(`/api/projects/${p1Id}`)
        .set('Authorization', `Bearer ${member1.token}`);
      expect(allowedDetail.status).toBe(200);
      expect(allowedDetail.body.data.project.members).toHaveLength(1);

      const deniedDetail = await request(app)
        .get(`/api/projects/${p2Id}`)
        .set('Authorization', `Bearer ${member1.token}`);
      expect(deniedDetail.status).toBe(403);
      expect(deniedDetail.body.error.code).toBe('FORBIDDEN');

      const deniedMembers = await request(app)
        .get(`/api/projects/${p2Id}/members`)
        .set('Authorization', `Bearer ${member1.token}`);
      expect(deniedMembers.status).toBe(403);
    });
  });

  describe('Project Members Management & Users Listing', () => {
    it('adds, lists, prevents duplicates, and removes project members', async () => {
      const projectRes = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ key: 'TEAM', name: 'Team Project' });
      const projectId = projectRes.body.data.project.id as string;

      const addRes = await request(app)
        .post(`/api/projects/${projectId}/members`)
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ userId: member1.id });
      expect(addRes.status).toBe(201);
      expect(addRes.body.data.member.user.id).toBe(member1.id);

      const dupAddRes = await request(app)
        .post(`/api/projects/${projectId}/members`)
        .set('Authorization', `Bearer ${manager1.token}`)
        .send({ userId: member1.id });
      expect(dupAddRes.status).toBe(409);

      const listMembersRes = await request(app)
        .get(`/api/projects/${projectId}/members`)
        .set('Authorization', `Bearer ${member1.token}`);
      expect(listMembersRes.status).toBe(200);
      expect(listMembersRes.body.data.members).toHaveLength(1);

      const removeRes = await request(app)
        .delete(`/api/projects/${projectId}/members/${member1.id}`)
        .set('Authorization', `Bearer ${manager1.token}`);
      expect(removeRes.status).toBe(200);

      // Member loses access immediately after removal
      const afterRemoveDetail = await request(app)
        .get(`/api/projects/${projectId}`)
        .set('Authorization', `Bearer ${member1.token}`);
      expect(afterRemoveDetail.status).toBe(403);

      const removeMissingRes = await request(app)
        .delete(`/api/projects/${projectId}/members/${member1.id}`)
        .set('Authorization', `Bearer ${manager1.token}`);
      expect(removeMissingRes.status).toBe(404);
    });

    it('lists workspace users and supports search filtering without leaking passwordHash', async () => {
      const allUsers = await request(app)
        .get('/api/users')
        .set('Authorization', `Bearer ${manager1.token}`);
      expect(allUsers.status).toBe(200);
      expect(allUsers.body.data.users).toHaveLength(4);
      expect(allUsers.body.data.users[0].passwordHash).toBeUndefined();

      const filtered = await request(app)
        .get('/api/users?search=tina')
        .set('Authorization', `Bearer ${member1.token}`);
      expect(filtered.status).toBe(200);
      expect(filtered.body.data.users).toHaveLength(1);
      expect(filtered.body.data.users[0].email).toBe('tina@example.com');
    });
  });
});
