import { afterEach, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app';
import { query } from '../src/db/client';
import { localRequest } from './localServer';

const app = createApp();
const request = localRequest(app);
const path = '/api/settings';
const flag = 'palette_preview_enabled';

afterEach(async () => {
  await query('DELETE FROM app_settings WHERE key = $1', [flag]);
});

it('defaults to off and persists administrator changes across logins', async () => {
  await query('DELETE FROM app_settings WHERE key = $1', [flag]);
  const defaults = await request(app).get(`${path}/public`).expect(200);
  expect(defaults.body[flag]).toBe('false');
  expect(defaults.headers['cache-control']).toBe('no-store');

  const login = () => request(app).post('/api/auth/admin/login')
    .send({ password: process.env.ADMIN_PASSWORD }).expect(200);
  const { body: { token } } = await login();
  await request(app).put(path).auth(token, { type: 'bearer' }).send({ [flag]: 'true' }).expect(200);

  const { body: { token: nextToken } } = await login();
  const settings = await request(app).get(path).auth(nextToken, { type: 'bearer' }).expect(200);
  expect(settings.body[flag]).toBe('true');
  const enabled = await request(app).get(`${path}/public`).expect(200);
  expect(enabled.body[flag]).toBe('true');

  await request(app).put(path).auth(nextToken, { type: 'bearer' }).send({ [flag]: 'yes' }).expect(400);
  await request(app).put(path).auth(nextToken, { type: 'bearer' }).send({ [flag]: 'false' }).expect(200);
  const disabled = await request(app).get(`${path}/public`).expect(200);
  expect(disabled.body[flag]).toBe('false');
  expect(disabled.body.public_meet_enabled).toBe(defaults.body.public_meet_enabled);
  expect(disabled.body.student_otp_bypass_enabled).toBe(defaults.body.student_otp_bypass_enabled);
});

it('rejects settings writes from anonymous and regular users', async () => {
  await query('DELETE FROM app_settings WHERE key = $1', [flag]);
  const student = jwt.sign({ role: 'student' }, process.env.JWT_SECRET!);
  await request(app).put(path).send({ [flag]: 'true' }).expect(401);
  await request(app).put(path).auth(student, { type: 'bearer' }).send({ [flag]: 'true' }).expect(401);
  const settings = await request(app).get(`${path}/public`).expect(200);
  expect(settings.body[flag]).toBe('false');
});
