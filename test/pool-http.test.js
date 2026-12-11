import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHmac } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../src/features/auth/models/user.model.js';
import Pool from '../src/features/pools/models/pool.model.js';
import Room from '../src/features/pools/models/room.model.js';
import RoomMember from '../src/features/pools/models/roomMember.model.js';
import RoomLike from '../src/features/pools/models/roomLike.model.js';
import RoomMatch from '../src/features/pools/models/roomMatch.model.js';
import PushDevice from '../src/features/pools/models/pushDevice.model.js';
import matchRoutes from '../src/features/pools/routes/matchRoutes.js';
import pushRoutes from '../src/features/pools/routes/pushRoutes.js';
import turnRoutes from '../src/features/pools/routes/turnRoutes.js';

test('only room participants can mutually match and manage their push device', {
  skip: !process.env.TEST_MONGO_URI,
}, async () => {
  const dbName = `tous_http_test_${process.pid}`;
  await mongoose.connect(process.env.TEST_MONGO_URI, { dbName, directConnection: true });
  const previousSecret = process.env.JWT_ACCESS_SECRET;
  const previousTurnHost = process.env.TURN_PUBLIC_HOST;
  const previousTurnSecret = process.env.TURN_SHARED_SECRET;
  process.env.JWT_ACCESS_SECRET = 'test-secret-with-more-than-thirty-two-bytes';
  process.env.TURN_PUBLIC_HOST = 'turn.example.com';
  process.env.TURN_SHARED_SECRET = 'test-turn-secret-with-thirty-two-bytes';
  const app = express();
  app.use(express.json());
  app.use('/api/pools', matchRoutes, pushRoutes, turnRoutes);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await Promise.all([RoomLike.init(), RoomMatch.init(), PushDevice.init()]);
    const users = await User.create(['male', 'female', 'female'].map((gender, index) => ({
      fullName: `Test ${index}`, email: `test${index}@example.com`,
      passwordHash: 'test', gender, isVerified: true,
    })));
    const pool = await Pool.create({
      title: 'Test', description: 'Test', imageUrl: 'https://example.com/image.jpg',
      startsAt: new Date(), ownerId: users[0]._id,
    });
    const room = await Room.create({
      poolId: pool._id, roomNumber: 1, status: 'open',
      rounds: [{
        startsAt: new Date(Date.now() - 600000), endsAt: new Date(),
        pairs: [{ maleId: users[0]._id, femaleId: users[1]._id }],
      }],
    });
    const tokens = users.map((user) => jwt.sign(
      { userId: String(user._id) }, process.env.JWT_ACCESS_SECRET,
      { algorithm: 'HS256', issuer: 'tous', audience: 'tous-client' },
    ));
    const request = async (path, token, body, method = 'POST') => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/pools${path}`, {
        method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    };
    const likesPath = `/${pool._id}/rooms/${room._id}/likes`;
    assert.equal((await request(likesPath, tokens[0], { userId: String(users[1]._id) })).status, 403);
    await Room.updateOne({ _id: room._id }, { status: 'completed' });
    assert.equal((await request(likesPath, tokens[2], { userId: String(users[0]._id) })).status, 403);
    assert.equal((await request(likesPath, tokens[0], { userId: String(users[1]._id) })).body.data.matched, false);
    assert.equal((await request(likesPath, tokens[1], { userId: String(users[0]._id) })).body.data.matched, true);
    assert.equal((await request(likesPath, tokens[1], { userId: String(users[0]._id) })).body.data.matched, true);
    assert.equal(await RoomMatch.countDocuments(), 1);
    assert.equal((await request('/matches', tokens[0], null, 'GET')).body.data.length, 1);
    assert.equal((await request('/matches', tokens[2], null, 'GET')).body.data.length, 0);

    assert.equal((await request('/devices', tokens[0], { token: 'test-device', platform: 'android' })).status, 200);
    assert.equal(await PushDevice.countDocuments({ userId: users[0]._id }), 1);
    await request('/devices', tokens[1], { token: 'test-device' }, 'DELETE');
    assert.equal(await PushDevice.countDocuments({ userId: users[0]._id }), 1);
    await request('/devices', tokens[0], { token: 'test-device' }, 'DELETE');
    assert.equal(await PushDevice.countDocuments({ userId: users[0]._id }), 0);

    const activeRoom = await Room.create({
      poolId: pool._id, roomNumber: 2, status: 'started',
      rounds: [{
        startsAt: new Date(Date.now() - 10_000), endsAt: new Date(Date.now() + 590_000),
        pairs: [{ maleId: users[0]._id, femaleId: users[1]._id }],
      }],
    });
    await RoomMember.create({
      poolId: pool._id, roomId: activeRoom._id, userId: users[0]._id,
      socketId: 'test-socket', userGender: 'male',
    });
    const icePath = `/${pool._id}/rooms/${activeRoom._id}/ice`;
    assert.equal((await request(icePath, tokens[2], null, 'GET')).status, 403);
    const ice = await request(icePath, tokens[0], null, 'GET');
    assert.equal(ice.status, 200);
    const turn = ice.body.data.iceServers[1];
    assert.equal(turn.credential, createHmac('sha1', process.env.TURN_SHARED_SECRET)
      .update(turn.username).digest('base64'));
  } finally {
    server.close();
    await once(server, 'close');
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    if (previousSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = previousSecret;
    if (previousTurnHost === undefined) delete process.env.TURN_PUBLIC_HOST;
    else process.env.TURN_PUBLIC_HOST = previousTurnHost;
    if (previousTurnSecret === undefined) delete process.env.TURN_SHARED_SECRET;
    else process.env.TURN_SHARED_SECRET = previousTurnSecret;
  }
});
