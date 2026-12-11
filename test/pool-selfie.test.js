import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import Pool from '../src/features/pools/models/pool.model.js';
import PoolVerification from '../src/features/pools/models/poolVerification.model.js';
import PoolSelfie from '../src/features/pools/models/poolSelfie.model.js';
import User from '../src/features/auth/models/user.model.js';
import selfieRoutes from '../src/features/pools/routes/selfieRoutes.js';
import { inPoolTransaction } from '../src/features/pools/services/roomLifecycle.js';

const poolId = '123456789012345678901234';
const userId = 'abcdefabcdefabcdefabcdef';
const secret = 'a sufficiently long test secret for jwt';

async function setup(t) {
  const directory = path.resolve(`.selfie-test-${randomBytes(12).toString('hex')}`);
  await mkdir(directory, { mode: 0o700 });
  const oldDir = process.env.SELFIE_STORAGE_DIR;
  const oldSecret = process.env.JWT_ACCESS_SECRET;
  process.env.SELFIE_STORAGE_DIR = directory;
  process.env.JWT_ACCESS_SECRET = secret;
  t.after(async () => {
    if (oldDir === undefined) delete process.env.SELFIE_STORAGE_DIR;
    else process.env.SELFIE_STORAGE_DIR = oldDir;
    if (oldSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = oldSecret;
    await rm(directory, { recursive: true, force: true });
  });
  const pool = { startsAt: new Date(Date.now() + 29 * 60_000), status: 'upcoming' };
  let registration = { paymentStatus: 'free' };
  let record = null;
  let activeSession;
  let tail = Promise.resolve();
  const startSession = async () => ({
    async withTransaction(work) {
      const previous = tail;
      let release;
      tail = new Promise((resolve) => { release = resolve; });
      await previous;
      try { return await work(); } finally { release(); }
    },
    async endSession() {},
  });
  t.mock.method(mongoose, 'startSession', startSession);
  t.mock.method(User, 'findById', async () => ({ _id: userId, isVerified: true }));
  t.mock.method(Pool, 'findById', async () => pool);
  const lockPool = async (id, update, options) => {
    assert.equal(id, poolId);
    assert.deepEqual(update, { $inc: { lifecycleRevision: 1 } });
    assert.ok(options.session);
    activeSession = options.session;
    return pool;
  };
  t.mock.method(Pool, 'findByIdAndUpdate', lockPool);
  t.mock.method(PoolVerification, 'findOne', async (filter, projection, options) => {
    if (options) assert.equal(options.session, activeSession);
    return registration && filter.paymentStatus.$in.includes(registration.paymentStatus) ? registration : null;
  });
  const saveSelfie = (filter, update, options) => ({
    select: async () => {
      assert.equal(String(filter.poolId), poolId);
      assert.equal(String(filter.userId), userId);
      assert.equal(options.session, activeSession);
      const previous = record;
      record = { ...update.$set };
      return previous;
    },
  });
  t.mock.method(PoolSelfie, 'findOneAndUpdate', saveSelfie);
  const app = express();
  app.use('/api/pools', selfieRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const url = `http://127.0.0.1:${server.address().port}/api/pools/${poolId}/selfie`;
  const token = jwt.sign({ userId }, secret, { algorithm: 'HS256', issuer: 'tous', audience: 'tous-client' });
  const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ff0000' } }).png().toBuffer();
  const send = (body = image, headers = {}) => fetch(url, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'image/png', ...headers }, body,
  });
  return { directory, pool, send, image, startSession, lockPool,
    setRegistration: (value) => { registration = value; }, getRecord: () => record };
}

test('authenticated registered uploads store private images and atomically replace old files', async (t) => {
  const context = await setup(t);
  const response = await context.send();
  assert.equal(response.status, 200);
  const body = await response.json();
  const first = context.getRecord();
  assert.ok(new Date(body.submittedAt) >= new Date(context.pool.startsAt.getTime() - 30 * 60_000));
  assert.equal(new Date(body.submittedAt).getTime(), first.submittedAt.getTime());
  assert.equal('privatePath' in body, false);
  assert.match(path.basename(first.privatePath), /^[a-f0-9]{64}\.png$/);
  assert.equal((await stat(first.privatePath)).mode & 0o777, 0o600);
  assert.equal((await sharp(await readFile(first.privatePath)).metadata()).format, 'png');
  context.setRegistration({ paymentStatus: 'paid' });
  assert.equal((await context.send()).status, 200);
  assert.notEqual(context.getRecord().privatePath, first.privatePath);
  assert.deepEqual(await readdir(context.directory), [path.basename(context.getRecord().privatePath)]);
  assert.ok(PoolSelfie.schema.indexes().some(([index, options]) =>
    index.poolId === 1 && index.userId === 1 && options.unique));
});

test('rejects unauthenticated, early, unregistered, pending, and completed requests', async (t) => {
  const context = await setup(t);
  assert.equal((await context.send(context.image, { authorization: '' })).status, 401);
  context.pool.startsAt = new Date(Date.now() + 31 * 60_000);
  assert.equal((await context.send()).status, 403);
  context.pool.startsAt = new Date(Date.now() - 1000);
  context.setRegistration(null);
  assert.equal((await context.send()).status, 403);
  context.setRegistration({ paymentStatus: 'pending' });
  assert.equal((await context.send()).status, 403);
  context.setRegistration({ paymentStatus: 'paid' });
  context.pool.status = 'completed';
  assert.equal((await context.send()).status, 409);
  assert.deepEqual(await readdir(context.directory), []);
});

test('paid pools require a paid registration', async (t) => {
  const context = await setup(t);
  context.pool.isPaid = true;
  assert.equal((await context.send()).status, 403);
  context.setRegistration({ paymentStatus: 'pending' });
  assert.equal((await context.send()).status, 403);
  context.setRegistration({ paymentStatus: 'paid' });
  assert.equal((await context.send()).status, 200);
});

test('opens the upload window at exactly 30 minutes before the start', async (t) => {
  const context = await setup(t);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  context.pool.startsAt = new Date(now + 30 * 60_000 + 1);
  assert.equal((await context.send()).status, 403);
  context.pool.startsAt = new Date(now + 30 * 60_000);
  assert.equal((await context.send()).status, 200);
});

test('validates media, content, size, and storage configuration', async (t) => {
  const context = await setup(t);
  assert.equal((await context.send(Buffer.from('not an image'))).status, 400);
  assert.equal((await context.send(context.image.subarray(0, Math.floor(context.image.length / 2)))).status, 400);
  assert.equal((await context.send(context.image, { 'content-type': 'image/jpeg' })).status, 400);
  assert.equal((await context.send(Buffer.from('https://example.test/a.png'), { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await context.send(Buffer.alloc(5 * 1024 * 1024 + 1))).status, 413);
  delete process.env.SELFIE_STORAGE_DIR;
  assert.equal((await context.send()).status, 503);
  assert.deepEqual(await readdir(context.directory), []);
});

test('rechecks eligibility before persistence and removes an uncommitted file', async (t) => {
  const context = await setup(t);
  Pool.findByIdAndUpdate.mock.mockImplementation(async () => ({ ...context.pool, status: 'completed' }));
  assert.equal((await context.send()).status, 409);
  assert.equal(context.getRecord(), null);
  assert.deepEqual(await readdir(context.directory), []);
});

test('concurrent uploads serialize and retain only the last image', async (t) => {
  const context = await setup(t);
  const responses = await Promise.all([context.send(), context.send()]);
  assert.deepEqual(responses.map((response) => response.status), [200, 200]);
  assert.deepEqual(await readdir(context.directory), [path.basename(context.getRecord().privatePath)]);
});

test('completion winning the pool lock prevents a concurrent upload', async (t) => {
  const context = await setup(t);
  let releaseClosure;
  let signalStarted;
  let signalQueued;
  const started = new Promise((resolve) => { signalStarted = resolve; });
  const blocked = new Promise((resolve) => { releaseClosure = resolve; });
  const queued = new Promise((resolve) => { signalQueued = resolve; });
  let sessions = 0;
  mongoose.startSession.mock.mockImplementation(async () => {
    const session = await context.startSession();
    const withTransaction = session.withTransaction;
    session.withTransaction = async (work) => {
      if (++sessions === 2) signalQueued();
      return withTransaction(work);
    };
    return session;
  });
  const closure = inPoolTransaction(poolId, async () => {
    signalStarted();
    await blocked;
    context.pool.status = 'completed';
  });
  await started;
  const upload = context.send();
  await queued;
  releaseClosure();
  await closure;
  assert.equal((await upload).status, 409);
  assert.equal(context.getRecord(), null);
  assert.deepEqual(await readdir(context.directory), []);
});

test('the transactional registration check rejects a revoked payment', async (t) => {
  const context = await setup(t);
  context.pool.isPaid = true;
  context.setRegistration({ paymentStatus: 'paid' });
  Pool.findByIdAndUpdate.mock.mockImplementation(async (...args) => {
    context.setRegistration({ paymentStatus: 'pending' });
    return context.lockPool(...args);
  });
  assert.equal((await context.send()).status, 403);
  assert.equal(context.getRecord(), null);
  assert.deepEqual(await readdir(context.directory), []);
});

test('the transactional check uses the current pool start time', async (t) => {
  const context = await setup(t);
  Pool.findByIdAndUpdate.mock.mockImplementation(async () =>
    ({ ...context.pool, startsAt: new Date(Date.now() + 31 * 60_000) }));
  assert.equal((await context.send()).status, 403);
  assert.equal(context.getRecord(), null);
  assert.deepEqual(await readdir(context.directory), []);
});

test('a pool deleted before the transaction returns not found and cleans up', async (t) => {
  const context = await setup(t);
  Pool.findByIdAndUpdate.mock.mockImplementation(async () => null);
  assert.equal((await context.send()).status, 404);
  assert.equal(context.getRecord(), null);
  assert.deepEqual(await readdir(context.directory), []);
});

test('accepts valid jpeg and webp images', async (t) => {
  const context = await setup(t);
  for (const format of ['jpeg', 'webp']) {
    const image = await sharp(context.image).toFormat(format).toBuffer();
    const response = await context.send(image, { 'content-type': `image/${format}` });
    assert.equal(response.status, 200);
    assert.equal((await sharp(await readFile(context.getRecord().privatePath)).metadata()).format, format);
  }
});
