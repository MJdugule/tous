import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Pool from '../src/features/pools/models/pool.model.js';
import Room from '../src/features/pools/models/room.model.js';
import RoomMember from '../src/features/pools/models/roomMember.model.js';
import PoolVerification from '../src/features/pools/models/poolVerification.model.js';
import PoolSelfie from '../src/features/pools/models/poolSelfie.model.js';
import NotificationOutbox from '../src/features/pools/models/notificationOutbox.model.js';
import User from '../src/features/auth/models/user.model.js';
import { RoomService } from '../src/features/pools/services/roomService.js';
import { PoolService } from '../src/features/pools/services/poolService.js';
import { makeRounds, currentRound, syncOnePool, ROUND_MS } from '../src/features/pools/services/roomLifecycle.js';
import { deliverPendingNotifications } from '../src/features/pools/services/pushService.js';

test('five rounds contain every pair exactly once and use ten-minute boundaries', () => {
  const men = Array.from({ length: 5 }, (_, i) => ({ userId: `m${i}` }));
  const women = Array.from({ length: 5 }, (_, i) => ({ userId: `f${i}` }));
  const start = new Date('2026-01-01T00:00:00Z');
  const rounds = makeRounds(men, women, start);
  const pairs = rounds.flatMap((r) => r.pairs.map((p) => `${p.maleId}-${p.femaleId}`));
  assert.equal(new Set(pairs).size, 25);
  assert.equal(rounds.length, 5);
  for (const [index, round] of rounds.entries()) {
    assert.equal(round.startsAt.getTime(), start.getTime() + index * ROUND_MS);
    assert.equal(round.endsAt.getTime(), start.getTime() + (index + 1) * ROUND_MS);
  }
  assert.equal(currentRound({ _id: 'room', rounds }, 'm0', new Date(start.getTime() + ROUND_MS)).partnerId, 'f1');
  assert.equal(currentRound({ _id: 'room', rounds }, 'm0', new Date(start.getTime() + 5 * ROUND_MS)), null);
});

test('checkpoint, reconnect, rounds and pool completion', { skip: !process.env.TEST_MONGO_URI }, async () => {
  const dbName = `tous_lifecycle_test_${process.pid}`;
  await mongoose.connect(process.env.TEST_MONGO_URI, { dbName, directConnection: true });
  try {
    await Promise.all([Pool.init(), Room.init(), RoomMember.init(), PoolVerification.init(), PoolSelfie.init()]);
    const ownerId = new mongoose.Types.ObjectId();
    const pool = await Pool.create({
      title: 'Test', description: 'Test', imageUrl: 'https://example.com/image.jpg',
      startsAt: new Date(Date.now() + 60 * 60 * 1000), ownerId,
    });
    const users = Array.from({ length: 11 }, (_, i) => ({
      _id: new mongoose.Types.ObjectId(), gender: i < 6 ? 'male' : 'female',
    }));
    await PoolVerification.insertMany(users.map((user) => ({
      poolId: pool._id, userId: user._id, paymentStatus: 'free',
    })));
    const service = new RoomService();
    const first = await service.joinWaitingRoom(String(pool._id), users[0], 'early');
    assert.equal(first.room.maleCount, 1);
    await Pool.updateOne({ _id: pool._id }, { startsAt: new Date(Date.now() + 29 * 60 * 1000) });
    await RoomMember.collection.updateOne({ userId: users[0]._id },
      { $set: { createdAt: new Date(Date.now() - 2 * 60_000) } });
    await PoolSelfie.create({
      poolId: pool._id, userId: users[0]._id, submittedAt: new Date(), privatePath: 'test',
    });
    await syncOnePool(pool._id);
    assert.equal(await RoomMember.countDocuments({ poolId: pool._id }), 0);
    assert.equal(await NotificationOutbox.countDocuments({ poolId: pool._id, kind: 'selfie' }), 11);
    await deliverPendingNotifications();
    assert.equal(await NotificationOutbox.countDocuments({ poolId: pool._id, kind: 'selfie', status: 'sent' }), 11);
    await PoolSelfie.deleteOne({ poolId: pool._id, userId: users[0]._id });
    const withoutSelfie = await service.joinWaitingRoom(String(pool._id), users[0], 'early-again');
    assert.equal(withoutSelfie.error.statusCode, 403);

    await PoolSelfie.insertMany(users.map((user) => ({
      poolId: pool._id, userId: user._id, submittedAt: new Date(), privatePath: 'test',
    })));
    await Pool.updateOne({ _id: pool._id }, { startsAt: new Date(Date.now() - 1000) });
    // Five men and five women form the first room; the extra man waits in another room.
    for (const index of [0, 1, 2, 3, 4, 6, 7, 8, 9, 10]) {
      const joined = await service.joinWaitingRoom(String(pool._id), users[index], `socket-${index}`);
      assert.equal(joined.error, undefined);
    }
    const active = await Room.findOne({ poolId: pool._id, status: 'started' });
    assert.ok(active);
    assert.equal(active.rounds.length, 5);
    assert.equal(await NotificationOutbox.countDocuments({ roomId: active._id, kind: 'round', round: 1 }), 10);
    for (const round of active.rounds) {
      round.startsAt = new Date(round.startsAt.getTime() - 5 * 60_000);
      round.endsAt = new Date(round.endsAt.getTime() - 5 * 60_000);
    }
    active.startedAt = new Date(active.startedAt.getTime() - 5 * 60_000);
    await active.save();
    const resumed = await service.joinWaitingRoom(String(pool._id), users[0], 'reconnected');
    assert.equal(resumed.reconnectedToStarted, true);
    assert.equal(resumed.round.round, 1);
    assert.ok(resumed.round.endsAt.getTime() - Date.now() > 4 * 60_000);
    assert.ok(resumed.round.endsAt.getTime() - Date.now() <= 5 * 60_000);
    await service.handleDisconnect(users[0], 'socket-0');
    assert.ok(await RoomMember.findOne({ userId: users[0]._id, socketId: 'reconnected' }));
    await service.handleDisconnect(users[0], 'reconnected');
    assert.equal((await RoomMember.findOne({ userId: users[0]._id })).connected, false);

    const waiting = await service.joinWaitingRoom(String(pool._id), users[5], 'waiting');
    assert.equal(waiting.room.status, 'open');
    await syncOnePool(pool._id, null, new Date(active.rounds[4].endsAt.getTime() + 1));
    assert.equal((await Pool.findById(pool._id)).status, 'completed');
    assert.equal(await RoomMember.countDocuments({ poolId: pool._id }), 0);
    assert.equal((await Room.findById(waiting.room._id)).status, 'closed');
    assert.equal((await service.joinWaitingRoom(String(pool._id), users[5], 'too-late')).error.statusCode, 400);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('concurrent joins do not overfill rooms', { skip: !process.env.TEST_MONGO_URI }, async () => {
  const dbName = `tous_concurrency_test_${process.pid}`;
  await mongoose.connect(process.env.TEST_MONGO_URI, { dbName, directConnection: true });
  try {
    await Promise.all([Room.init(), RoomMember.init(), PoolVerification.init()]);
    const pool = await Pool.create({
      title: 'Concurrent', description: 'Test', imageUrl: 'https://example.com/image.jpg',
      startsAt: new Date(Date.now() + 60 * 60 * 1000), ownerId: new mongoose.Types.ObjectId(),
    });
    const users = Array.from({ length: 6 }, () => ({
      _id: new mongoose.Types.ObjectId(), gender: 'male',
    }));
    await PoolVerification.insertMany(users.map(({ _id }) => ({
      poolId: pool._id, userId: _id, paymentStatus: 'free',
    })));
    const service = new RoomService();
    const results = await Promise.all(users.map((user, i) =>
      service.joinWaitingRoom(String(pool._id), user, `concurrent-${i}`)));
    assert.ok(results.every((result) => !result.error));
    const rooms = await Room.find({ poolId: pool._id }).sort({ roomNumber: 1 });
    assert.deepEqual(rooms.map((room) => room.maleCount), [5, 1]);
    assert.equal(await RoomMember.countDocuments({ poolId: pool._id }), 6);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('disconnecting before room start releases the seat before starting a room', {
  skip: !process.env.TEST_MONGO_URI,
}, async () => {
  const dbName = `tous_departure_test_${process.pid}`;
  await mongoose.connect(process.env.TEST_MONGO_URI, { dbName, directConnection: true });
  try {
    const pool = await Pool.create({
      title: 'Departure', description: 'Test', imageUrl: 'https://example.com/image.jpg',
      startsAt: new Date(Date.now() + 60_000), ownerId: new mongoose.Types.ObjectId(),
    });
    const users = Array.from({ length: 10 }, (_, index) => ({
      _id: new mongoose.Types.ObjectId(), gender: index < 5 ? 'male' : 'female',
    }));
    await PoolVerification.insertMany(users.map(({ _id }) => ({
      poolId: pool._id, userId: _id, paymentStatus: 'free',
    })));
    await PoolSelfie.insertMany(users.map(({ _id }) => ({
      poolId: pool._id, userId: _id, privatePath: 'test', submittedAt: new Date(),
    })));
    const service = new RoomService();
    for (const [index, user] of users.entries()) {
      await service.joinWaitingRoom(String(pool._id), user, `departure-${index}`);
    }
    assert.equal((await Room.findOne({ poolId: pool._id })).status, 'open');
    await Pool.updateOne({ _id: pool._id }, { startsAt: new Date(Date.now() - 1000) });
    await service.handleDisconnect(users[0], 'departure-0');
    const room = await Room.findOne({ poolId: pool._id });
    assert.equal(room.status, 'open');
    assert.equal(room.maleCount, 4);
    assert.equal(await RoomMember.countDocuments({ roomId: room._id }), 9);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('pool closes after 30 minutes if no room starts', { skip: !process.env.TEST_MONGO_URI }, async () => {
  const dbName = `tous_deadline_test_${process.pid}`;
  await mongoose.connect(process.env.TEST_MONGO_URI, { dbName, directConnection: true });
  try {
    const start = new Date(Date.now() - 30 * 60 * 1000);
    const pool = await Pool.create({
      title: 'Empty', description: 'Test', imageUrl: 'https://example.com/image.jpg',
      startsAt: start, ownerId: new mongoose.Types.ObjectId(),
    });
    const user = await User.create({
      fullName: 'Test', email: 'deadline@example.com', passwordHash: 'test',
      gender: 'male', isProfileComplete: true,
    });
    await assert.rejects(new PoolService().registerForPool(String(pool._id), user._id), /already ended/);
    await syncOnePool(pool._id);
    assert.equal((await Pool.findById(pool._id)).status, 'completed');
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
