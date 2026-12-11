import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { PoolService } from '../src/features/pools/services/poolService.js';
import { PoolController } from '../src/features/pools/controllers/poolController.js';
import { inPoolTransaction } from '../src/features/pools/services/roomLifecycle.js';
import Pool from '../src/features/pools/models/pool.model.js';
import PoolSelfie from '../src/features/pools/models/poolSelfie.model.js';
import PoolVerification from '../src/features/pools/models/poolVerification.model.js';
import Room from '../src/features/pools/models/room.model.js';
import RoomMember from '../src/features/pools/models/roomMember.model.js';
import User from '../src/features/auth/models/user.model.js';

const service = new PoolService();
const POOL = '507f1f77bcf86cd799439011';
const OTHER_POOL = '507f1f77bcf86cd799439012';

function registrationStore(t, pool, initial = []) {
  const records = [...initial];
  const session = { withTransaction: async (work) => work(), endSession: async () => {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(User, 'findById', async () => ({ isProfileComplete: true }));
  t.mock.method(Pool, 'findByIdAndUpdate', async (id, update, options) => {
    assert.equal(options.session, session);
    assert.deepEqual(update, { $inc: { lifecycleRevision: 1 } });
    return pool;
  });
  t.mock.method(PoolVerification, 'findOne', async ({ poolId, userId }, projection, options) => {
    assert.equal(options.session, session);
    return records.find((r) => r.poolId === poolId && r.userId === userId) ?? null;
  });
  t.mock.method(PoolVerification, 'findOneAndUpdate', async (filter, update, options) => {
    assert.equal(options.session, session);
    assert.equal(update.$set?.selfieUrl, undefined);
    assert.equal(update.$setOnInsert?.selfieUrl, undefined);
    let record = records.find((r) => r.poolId === filter.poolId && r.userId === filter.userId);
    if (record && filter.paymentStatus && record.paymentStatus !== filter.paymentStatus) {
      throw Object.assign(new Error('duplicate key'), { code: 11000 });
    }
    if (!record) {
      record = { poolId: filter.poolId, userId: filter.userId, ...update.$setOnInsert };
      records.push(record);
    }
    Object.assign(record, update.$set);
    return record;
  });
  return records;
}

test('registers free pools before and during the event, never after completion', async (t) => {
  const pool = { status: 'upcoming', isPaid: false };
  const records = registrationStore(t, pool, [
    { poolId: 'other', userId: 'user', paymentStatus: 'free' },
  ]);
  assert.equal((await service.registerForPool(POOL, 'user', 'arbitrary')).requiresPayment, false);
  pool.status = 'active';
  assert.equal((await service.registerForPool(OTHER_POOL, 'user', 'selfie')).requiresPayment, false);
  assert.deepEqual(records.slice(1).map(({ poolId, paymentStatus, selfieUrl }) =>
    ({ poolId, paymentStatus, selfieUrl })), [
    { poolId: POOL, paymentStatus: 'free', selfieUrl: undefined },
    { poolId: OTHER_POOL, paymentStatus: 'free', selfieUrl: undefined },
  ]);
  pool.status = 'completed';
  await assert.rejects(service.registerForPool(OTHER_POOL, 'user'), /already ended/);
});

test('paid registrations stay pending with a stable reference until confirmed', async (t) => {
  const pool = { status: 'active', isPaid: true, price: 500, currency: 'NGN' };
  const records = registrationStore(t, pool);
  const first = await service.registerForPool(POOL, 'user');
  const retry = await service.registerForPool(POOL, 'user', 'selfie');
  assert.equal(first.requiresPayment, true);
  assert.equal(retry.requiresPayment, true);
  assert.equal(first.paymentReference, retry.paymentReference);
  assert.equal(records[0].paymentStatus, 'pending');
  assert.equal(records[0].selfieUrl, undefined);
  records[0].paymentStatus = 'paid';
  assert.equal((await service.registerForPool(POOL, 'user')).requiresPayment, false);
  assert.equal(records[0].paymentStatus, 'paid');
});

test('registration serializes with completion and rejects when closure wins', async (t) => {
  const pool = { status: 'active', isPaid: false };
  const records = registrationStore(t, pool);
  let releaseClosure;
  let closureStarted;
  const started = new Promise((resolve) => { closureStarted = resolve; });
  const closureBlocked = new Promise((resolve) => { releaseClosure = resolve; });
  let tail = Promise.resolve();
  mongoose.startSession.mock.mockImplementation(async () => {
    const session = {
      async withTransaction(work) {
        const previous = tail;
        let release;
        tail = new Promise((resolve) => { release = resolve; });
        await previous;
        try { return await work(); } finally { release(); }
      },
      async endSession() {},
    };
    return session;
  });
  Pool.findByIdAndUpdate.mock.mockImplementation(async () => pool);
  const closure = inPoolTransaction(POOL, async () => {
    closureStarted();
    await closureBlocked;
    pool.status = 'completed';
  });
  await started;
  const registration = service.registerForPool(POOL, 'user');
  releaseClosure();
  await closure;
  await assert.rejects(registration, /already ended/);
  assert.equal(records.length, 0);
});

test('discovery excludes the current room pool and checks each pool selfie', async (t) => {
  t.mock.method(RoomMember, 'findOne', async () => ({ poolId: 'occupied' }));
  t.mock.method(RoomMember, 'countDocuments', async () => 0);
  t.mock.method(Room, 'findOne', () => ({ sort: async () => null }));
  t.mock.method(Pool, 'find', (filter) => {
    assert.deepEqual(filter, { _id: { $nin: ['occupied'] }, status: { $in: ['upcoming', 'active'] } });
    return { populate: () => ({ sort: async (sort) => {
      assert.deepEqual(sort, { startsAt: 1 });
      return [{ id: 'one', startsAt: new Date() }, { id: 'two', startsAt: new Date() }];
    } }) };
  });
  t.mock.method(PoolSelfie, 'exists', async ({ poolId, userId, submittedAt }) => {
    assert.equal(userId, 'user');
    assert.equal(submittedAt.$lte.getTime() - submittedAt.$gte.getTime() >= 30 * 60 * 1000, true);
    return poolId === 'one' ? { _id: 'selfie' } : null;
  });
  const result = await service.getAvailablePools('user');
  assert.deepEqual(result.map((item) => item.hasVerifiedSelfie), [true, false]);
});

test('registered pools query excludes pending registrations', async (t) => {
  t.mock.method(PoolVerification, 'find', (filter) => {
    assert.deepEqual(filter, { userId: 'user', paymentStatus: { $in: ['free', 'paid'] } });
    return { populate: ({ match }) => {
      assert.equal(match, undefined);
      return { sort: async () => [] };
    } };
  });

  assert.deepEqual(await service.fetchMyRegisteredPools('user'), []);
});

test('completed registrations remain visible but cannot enter a room', async (t) => {
  const record = {
    _id: 'verification',
    poolId: { _id: 'pool', status: 'completed', startsAt: new Date(Date.now() + 60 * 60_000) },
  };
  t.mock.method(PoolVerification, 'find', () => ({
    populate: () => ({ sort: async () => [record] }),
  }));
  t.mock.method(PoolVerification, 'countDocuments', async () => 1);
  t.mock.method(RoomMember, 'findOne', () => ({ populate: async () => null }));
  t.mock.method(PoolSelfie, 'exists', async () => null);
  const result = await service.fetchMyRegisteredPools('user');
  assert.equal(result[0].pool.status, 'completed');
  assert.equal(result[0].canEnterWaitingRoom, false);
});

test('registered selfie status uses the private upload and checks both time bounds', async (t) => {
  const now = Date.now();
  const startsAt = new Date(now + 20 * 60_000);
  const submissions = {
    valid: new Date(now - 5 * 60_000),
    early: new Date(now - 11 * 60_000),
    future: new Date(now + 60_000),
  };
  const records = ['valid', 'early', 'future', 'legacy'].map((id) => ({
    _id: id,
    selfieUrl: 'untrusted-legacy-url',
    poolId: { _id: id, startsAt, status: 'upcoming' },
  }));
  t.mock.method(PoolVerification, 'find', () => ({
    populate: () => ({ sort: async () => records }),
  }));
  t.mock.method(PoolVerification, 'countDocuments', async () => 1);
  t.mock.method(RoomMember, 'findOne', () => ({ populate: async () => null }));
  t.mock.method(PoolSelfie, 'exists', async ({ poolId, userId, submittedAt }) => {
    assert.equal(userId, 'user');
    const submitted = submissions[poolId];
    return submitted && submitted >= submittedAt.$gte && submitted <= submittedAt.$lte
      ? { _id: 'private-selfie' } : null;
  });
  const result = await service.fetchMyRegisteredPools('user');
  assert.deepEqual(result.map((item) => item.hasVerifiedSelfie), [true, false, false, false]);
  assert.equal(JSON.stringify(result).includes('untrusted-legacy-url'), false);
});

test('creation derives status from startsAt', async (t) => {
  const created = [];
  t.mock.method(Pool, 'create', async (data) => {
    created.push(data);
    return { populate: async () => data };
  });
  await service.createPool({ startsAt: new Date('2000-01-01'), isPaid: false }, 'owner');
  await service.createPool({ startsAt: new Date('2100-01-01'), isPaid: false }, 'owner');
  assert.deepEqual(created.map((pool) => pool.status), ['active', 'upcoming']);
});

test('registration response distinguishes payment pending from confirmation', async (t) => {
  const records = registrationStore(t, { status: 'upcoming', isPaid: true, price: 500 });
  let response;
  const res = {
    status(code) { assert.equal(code, 200); return this; },
    json(body) { response = body; return this; },
  };
  await new PoolController().registerPool(
    { user: { id: 'user' }, params: { poolId: POOL }, body: { selfieUrl: 'untrusted' } }, res,
  );
  assert.equal(response.data.requiresPayment, true);
  assert.match(response.message, /Payment is required/);
  assert.equal(records[0].selfieUrl, undefined);
});
