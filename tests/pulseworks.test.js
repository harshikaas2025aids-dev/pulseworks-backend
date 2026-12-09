import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { User } from '../src/models/User.js';
import { Workspace } from '../src/models/Workspace.js';

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/pulseworks_api_test';
const app = createApp();

beforeAll(async () => {
  await connectDatabase(TEST_DB_URI);
  await User.deleteMany({});
  await Workspace.deleteMany({});
});

afterAll(async () => {
  await User.deleteMany({});
  await Workspace.deleteMany({});
  if (mongoose.connection.readyState === 1) {
    await disconnectDatabase();
  }
});

describe('PulseWorks authentication APIs', () => {
  test('register rejects invalid input', async () => {
    const response = await request(app).post('/api/auth/register').send({
      name: 'A',
      email: 'invalid-email',
      password: 'short',
      confirmPassword: 'different',
    });

    expect(response.status).toBe(400);
  });

  test('register creates a valid account', async () => {
    const response = await request(app).post('/api/auth/register').send({
      name: 'API Tester',
      email: 'api.tester@example.com',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      workspaceName: 'API Test Workspace',
    });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.user.email).toBe('api.tester@example.com');
  });

  test('register rejects a duplicate account', async () => {
    const response = await request(app).post('/api/auth/register').send({
      name: 'API Tester',
      email: 'api.tester@example.com',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      workspaceName: 'API Test Workspace',
    });

    expect(response.status).toBe(409);
  });

  test('login rejects invalid credentials', async () => {
    const response = await request(app).post('/api/auth/login').send({
      email: 'api.tester@example.com',
      password: 'WrongPassword!',
    });

    expect(response.status).toBe(401);
  });

  test('login accepts valid credentials', async () => {
    const response = await request(app).post('/api/auth/login').send({
      email: 'api.tester@example.com',
      password: 'Password123!',
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
  });
});

describe('PulseWorks dashboard and analytics APIs', () => {
  test('dashboard session endpoint rejects unauthenticated requests', async () => {
    const response = await request(app).get('/api/auth/me');
    expect(response.status).toBe(401);
  });

  test('dashboard session endpoint accepts an authenticated user', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({
      email: 'api.tester@example.com',
      password: 'Password123!',
    }).expect(200);

    const response = await agent.get('/api/auth/me');
    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe('api.tester@example.com');
  });

  test('analytics rejects unauthenticated requests', async () => {
    const response = await request(app).get('/api/analytics/dashboard');
    expect(response.status).toBe(401);
  });

  test('analytics returns dashboard data for an authenticated user', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({
      email: 'api.tester@example.com',
      password: 'Password123!',
    }).expect(200);

    const response = await agent.get('/api/analytics/dashboard');
    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.summary).toBeDefined();
  });
});
