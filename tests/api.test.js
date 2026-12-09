import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { initSocketServer } from '../src/sockets/index.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { User } from '../src/models/User.js';
import { Workspace } from '../src/models/Workspace.js';
import { Task } from '../src/models/Task.js';
import { Notification } from '../src/models/Notification.js';
import { Message } from '../src/models/Message.js';
import { Activity } from '../src/models/Activity.js';

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/pulseworks_ai_test';

let app;
let server;

test.before(async () => {
  await connectDatabase(TEST_DB_URI);
  await Promise.all([
    User.deleteMany({}),
    Workspace.deleteMany({}),
    Task.deleteMany({}),
    Notification.deleteMany({}),
    Message.deleteMany({}),
    Activity.deleteMany({}),
  ]);

  app = createApp();
  server = http.createServer(app);
  const io = initSocketServer(server);
  app.set('io', io);
});

test.after(async () => {
  if (mongoose.connection.readyState === 1) {
    await Promise.all([
      User.deleteMany({}),
      Workspace.deleteMany({}),
      Task.deleteMany({}),
      Notification.deleteMany({}),
      Message.deleteMany({}),
      Activity.deleteMany({}),
    ]);
    await disconnectDatabase();
  }
  if (server && server.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('PulseWorks AI full-stack API integration flow', async () => {
  const adminAgent = request.agent(app);
  const memberAgent = request.agent(app);
  const outsiderAgent = request.agent(app);

  // 1. Health Check
  const healthRes = await request(app).get('/api/health').expect(200);
  assert.equal(healthRes.body.success, true);

  // 2. Unauthenticated request is rejected
  await request(app).get('/api/auth/me').expect(401);

  // 3. Register first user -> becomes Admin of "Alpha Corp"
  const adminReg = await adminAgent
    .post('/api/auth/register')
    .send({
      name: 'Alice Admin',
      email: 'alice@alphacorp.test',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      workspaceName: 'Alpha Corp',
    })
    .expect(201);

  assert.equal(adminReg.body.user.role, 'admin');
  const adminId = adminReg.body.user._id;

  // Check HttpOnly cookie persisted session via /api/auth/me
  const meRes = await adminAgent.get('/api/auth/me').expect(200);
  assert.equal(meRes.body.user.email, 'alice@alphacorp.test');

  // 4. Register second user in same workspace -> becomes Member (cannot escalate to admin)
  const memberReg = await memberAgent
    .post('/api/auth/register')
    .send({
      name: 'Bob Member',
      email: 'bob@alphacorp.test',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      workspaceName: 'Alpha Corp',
    })
    .expect(201);

  assert.equal(memberReg.body.user.role, 'member');
  const memberId = memberReg.body.user._id;

  // Register third user in same workspace
  const outsiderReg = await outsiderAgent
    .post('/api/auth/register')
    .send({
      name: 'Charlie Member',
      email: 'charlie@alphacorp.test',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      workspaceName: 'Alpha Corp',
    })
    .expect(201);
  const charlieId = outsiderReg.body.user._id;

  // 5. Invalid login rejected
  await request(app)
    .post('/api/auth/login')
    .send({ email: 'alice@alphacorp.test', password: 'WrongPassword' })
    .expect(401);

  // 6. RBAC: Member cannot list all users or escalate own role
  await memberAgent.get('/api/users').expect(403);
  await memberAgent
    .patch(`/api/users/${memberId}`)
    .send({ role: 'admin' })
    .expect(403);

  // Member CAN view workspace members directory and update own bio
  const membersRes = await memberAgent.get('/api/users/members').expect(200);
  assert.equal(membersRes.body.members.length, 3);

  await memberAgent
    .patch(`/api/users/${memberId}`)
    .send({ bio: 'Frontend Specialist' })
    .expect(200);

  // 7. Admin creates task and assigns to Bob Member
  const dueDate = new Date(Date.now() + 5 * 86400000).toISOString();
  const createTaskRes = await adminAgent
    .post('/api/tasks')
    .send({
      title: 'Implement Security Audit Controls',
      description: 'Review all Express routes for Helmet, CORS, rate limiting, and JWT cookie flags.',
      status: 'In Progress',
      priority: 'High',
      dueDate,
      assignedTo: memberId,
    })
    .expect(201);

  const taskId = createTaskRes.body.task._id;
  assert.equal(createTaskRes.body.task.assignedTo._id, memberId);

  // Bob receives assignment notification
  const bobNotifs = await memberAgent.get('/api/notifications').expect(200);
  assert.ok(bobNotifs.body.notifications.length >= 1);
  assert.equal(bobNotifs.body.unreadCount >= 1, true);

  // Charlie (not assigned, not creator, not admin) cannot access Bob's task
  await outsiderAgent.get(`/api/tasks/${taskId}`).expect(403);

  // Bob CAN access and update status of assigned task
  await memberAgent.get(`/api/tasks/${taskId}`).expect(200);
  const updatedTaskRes = await memberAgent
    .put(`/api/tasks/${taskId}`)
    .send({ status: 'Completed' })
    .expect(200);
  assert.equal(updatedTaskRes.body.task.status, 'Completed');

  // Member cannot assign tasks to others
  await memberAgent
    .post(`/api/tasks/${taskId}/assign`)
    .send({ assignedTo: charlieId })
    .expect(403);

  // 8. Task List search, filter, sort, pagination
  const searchRes = await adminAgent
    .get('/api/tasks')
    .query({ search: 'Security Audit', status: 'Completed', priority: 'High' })
    .expect(200);
  assert.equal(searchRes.body.tasks.length, 1);
  assert.equal(searchRes.body.stats.completed, 1);

  // 9. Upload validation rejects invalid MIME/extension
  await adminAgent
    .post('/api/uploads')
    .field('taskId', taskId)
    .attach('file', Buffer.from('not allowed'), 'malware.exe')
    .expect(400);

  // 10. AI Ask Documents does not fabricate when no docs attached
  const askRes = await adminAgent
    .post('/api/ai/ask-documents')
    .send({ taskId, question: 'What is the budget?' })
    .expect(200);
  assert.match(askRes.body.answer, /No attachments are uploaded/i);

  // 11. Chat messaging & participant access control
  const convId = `dm_${[adminId, memberId].sort().join('_')}`;
  await adminAgent
    .post(`/api/chat/${convId}/messages`)
    .send({ content: 'Great job on the security audit!' })
    .expect(201);

  const chatMessages = await memberAgent
    .get(`/api/chat/${convId}/messages`)
    .expect(200);
  assert.equal(chatMessages.body.messages.length, 1);
  assert.equal(chatMessages.body.messages[0].content, 'Great job on the security audit!');

  // Charlie cannot read Alice <-> Bob private chat
  await outsiderAgent.get(`/api/chat/${convId}/messages`).expect(403);

  // 12. Analytics endpoint returns dynamic MongoDB stats
  const analyticsRes = await adminAgent.get('/api/analytics/dashboard').expect(200);
  assert.equal(analyticsRes.body.scope, 'workspace');
  assert.equal(analyticsRes.body.summary.totalTasks, 1);
  assert.equal(analyticsRes.body.summary.completedTasks, 1);

  // 13. Admin can deactivate Charlie and block login
  await adminAgent
    .patch(`/api/users/${charlieId}/status`)
    .send({ isActive: false })
    .expect(200);

  await request(app)
    .post('/api/auth/login')
    .send({ email: 'charlie@alphacorp.test', password: 'Password123!' })
    .expect(403);

  // 14. Logout clears cookie and blocks subsequent /me
  await adminAgent.post('/api/auth/logout').expect(200);
  await adminAgent.get('/api/auth/me').expect(401);
});
