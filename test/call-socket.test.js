import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Room from '../src/features/pools/models/room.model.js';
import RoomMember from '../src/features/pools/models/roomMember.model.js';
import { registerCallHandlers } from '../src/features/pools/services/callSocket.js';

const USER_A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const USER_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const ROOM_ID = '111111111111111111111111';
const POOL_ID = '222222222222222222222222';

const activeRound = () => ({
  startsAt: new Date(Date.now() - 60_000),
  endsAt: new Date(Date.now() + 60_000),
  pairs: [{ maleId: USER_A, femaleId: USER_B }],
});

function setup(t, { room = null, caller = true, peer = true, user = { _id: USER_A } } = {}) {
  const handlers = new Map();
  const socketEvents = [];
  const relays = [];
  const roomRecord = room ?? {
    _id: ROOM_ID,
    poolId: POOL_ID,
    status: 'started',
    rounds: [activeRound()],
  };
  const socket = {
    id: 'socket-a',
    data: { user },
    on(name, handler) {
      handlers.set(name, handler);
    },
    emit(name, payload) {
      socketEvents.push({ name, payload });
    },
  };
  const io = {
    to(socketId) {
      return {
        emit(name, payload) {
          relays.push({ socketId, name, payload });
        },
      };
    },
  };

  t.mock.method(Room, 'findById', async () => roomRecord);
  t.mock.method(RoomMember, 'findOne', async (filter) => {
    if (filter.userId === USER_A && filter.socketId === socket.id) {
      return caller ? { roomId: ROOM_ID, poolId: POOL_ID, userId: USER_A } : null;
    }
    if (filter.userId === USER_B && !filter.socketId) {
      return peer
        ? { roomId: ROOM_ID, poolId: POOL_ID, userId: USER_B, socketId: 'socket-b' }
        : null;
    }
    return null;
  });

  registerCallHandlers(io, socket);
  return { handlers, socketEvents, relays, socket };
}

test('relays an authorized offer only to the current partner socket with server metadata', async (t) => {
  const { handlers, relays, socketEvents } = setup(t, {
    room: {
      _id: ROOM_ID,
      poolId: POOL_ID,
      status: 'started',
      rounds: [{ ...activeRound(), startsAt: new Date(Date.now() - 120_000), endsAt: new Date(Date.now() - 60_000) }, activeRound()],
    },
  });
  const body = { type: 'offer', sdp: 'v=0\r\nsecret-sdp' };

  await handlers.get('call:offer')({ roomId: ROOM_ID, round: 2, body });

  assert.deepEqual(relays, [{
    socketId: 'socket-b',
    name: 'call:offer',
    payload: { roomId: ROOM_ID, round: 2, senderId: USER_A, body },
  }]);
  assert.deepEqual(socketEvents, []);
});

test('rejects invalid and oversized SDP without querying or relaying it', async (t) => {
  const { handlers, socketEvents, relays } = setup(t);

  await handlers.get('call:offer')({
    roomId: ROOM_ID,
    round: 1,
    body: { type: 'answer', sdp: 'private' },
  });
  await handlers.get('call:answer')({
    roomId: ROOM_ID,
    round: 1,
    body: { type: 'answer', sdp: 'x'.repeat(64 * 1024 + 1) },
  });

  assert.deepEqual(socketEvents.map(({ payload }) => payload.code), [
    'invalid-signal',
    'invalid-signal',
  ]);
  assert.deepEqual(relays, []);
  assert.equal(RoomMember.findOne.mock.callCount(), 0);
});

test('requires the current socket membership and current persisted partner connection', async (t) => {
  const staleCaller = setup(t, { caller: false });
  await staleCaller.handlers.get('call:ice')({
    roomId: ROOM_ID,
    round: 1,
    body: { candidate: 'candidate:1' },
  });
  assert.equal(staleCaller.socketEvents[0].payload.code, 'not-a-current-member');
  assert.deepEqual(staleCaller.relays, []);

  const missingPeer = setup(t, { peer: false });
  await missingPeer.handlers.get('call:answer')({
    roomId: ROOM_ID,
    round: 1,
    body: { type: 'answer', sdp: 'v=0' },
  });
  assert.equal(missingPeer.socketEvents[0].payload.code, 'partner-unavailable');
  assert.deepEqual(missingPeer.relays, []);
});

test('rejects signals when no persisted round is active or sender has no pairing', async (t) => {
  const outOfRound = setup(t, {
    room: {
      poolId: POOL_ID,
      status: 'started',
      rounds: [{
        startsAt: new Date(Date.now() - 120_000),
        endsAt: new Date(Date.now() - 60_000),
        pairs: [{ maleId: USER_A, femaleId: USER_B }],
      }],
    },
  });
  await outOfRound.handlers.get('call:offer')({
    roomId: ROOM_ID,
    round: 1,
    body: { type: 'offer', sdp: 'v=0' },
  });
  assert.equal(outOfRound.socketEvents[0].payload.code, 'no-current-round');

  const unpaired = setup(t, {
    room: {
      poolId: POOL_ID,
      status: 'started',
      rounds: [{
        ...activeRound(),
          pairs: [{ maleId: 'cccccccccccccccccccccccc', femaleId: USER_B }],
      }],
    },
  });
  await unpaired.handlers.get('call:offer')({
    roomId: ROOM_ID,
    round: 1,
    body: { type: 'offer', sdp: 'v=0' },
  });
  assert.equal(unpaired.socketEvents[0].payload.code, 'not-paired');
  assert.deepEqual(unpaired.relays, []);
});

test('rejects delayed signals and readiness notifications from another round', async (t) => {
  const { handlers, socketEvents, relays } = setup(t, {
    room: {
      poolId: POOL_ID,
      status: 'started',
      rounds: [
        {
          ...activeRound(),
          startsAt: new Date(Date.now() - 120_000),
          endsAt: new Date(Date.now() - 60_000),
        },
        activeRound(),
      ],
    },
  });

  await handlers.get('call:offer')({
    roomId: ROOM_ID,
    round: 1,
    body: { type: 'offer', sdp: 'old-round-sdp' },
  });
  await handlers.get('call:ready')({ roomId: ROOM_ID, round: 1 });

  assert.deepEqual(socketEvents.map(({ payload }) => payload.code), ['stale-round', 'stale-round']);
  assert.deepEqual(relays, []);
});

test('relays call:ready privately to the current partner', async (t) => {
  const { handlers, relays, socketEvents } = setup(t);

  await handlers.get('call:ready')({ roomId: ROOM_ID, round: 1 });

  assert.deepEqual(relays, [{
    socketId: 'socket-b',
    name: 'call:ready',
    payload: { roomId: ROOM_ID, round: 1, senderId: USER_A },
  }]);
  assert.deepEqual(socketEvents, []);
});

test('validates room ObjectIds and required rounds before database queries', async (t) => {
  const { handlers, socketEvents, relays } = setup(t);

  await handlers.get('call:offer')({
    roomId: 'room-1',
    round: 1,
    body: { type: 'offer', sdp: 'v=0' },
  });
  await handlers.get('call:offer')({
    roomId: ROOM_ID,
    body: { type: 'offer', sdp: 'v=0' },
  });

  assert.deepEqual(socketEvents.map(({ payload }) => payload.code), [
    'invalid-request',
    'invalid-request',
  ]);
  assert.equal(RoomMember.findOne.mock.callCount(), 0);
  assert.deepEqual(relays, []);
});

test('accepts valid ICE candidates and bounds malformed ICE payloads', async (t) => {
  const { handlers, relays, socketEvents } = setup(t);
  await handlers.get('call:ice')({
    roomId: ROOM_ID,
    round: 1,
    body: { candidate: '', sdpMid: '0', sdpMLineIndex: 0 },
  });
  await handlers.get('call:ice')({
    roomId: ROOM_ID,
    round: 1,
    body: { candidate: 'x'.repeat(4 * 1024 + 1) },
  });

  assert.deepEqual(relays, [{
    socketId: 'socket-b',
    name: 'call:ice',
    payload: {
      roomId: ROOM_ID,
      round: 1,
      senderId: USER_A,
      body: { candidate: '', sdpMid: '0', sdpMLineIndex: 0 },
    },
  }]);
  assert.equal(socketEvents[0].payload.code, 'invalid-signal');
});

test('normalizes authenticated Mongo ObjectIds and rejects missing authentication', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const handlers = new Map();
  const emitted = [];
  const socket = {
    id: 'socket-a',
    data: { user: { _id: userId } },
    on(name, handler) { handlers.set(name, handler); },
    emit(name, payload) { emitted.push({ name, payload }); },
  };
  const io = { to() { return { emit() {} }; } };
  t.mock.method(Room, 'findById', async () => ({
    poolId: POOL_ID,
    status: 'started',
    rounds: [{ ...activeRound(), pairs: [{ maleId: userId.toHexString(), femaleId: USER_B }] }],
  }));
  t.mock.method(RoomMember, 'findOne', async (filter) => {
    if (filter.userId === userId.toHexString()) {
      return { poolId: POOL_ID };
    }
    return { poolId: POOL_ID, socketId: 'socket-b' };
  });
  registerCallHandlers(io, socket);
  await handlers.get('call:offer')({
    roomId: ROOM_ID,
    round: 1,
    body: { type: 'offer', sdp: 'v=0' },
  });
  assert.equal(emitted.length, 0);

  const missingAuth = setup(t, { user: null });
  await missingAuth.handlers.get('call:offer')({
    roomId: ROOM_ID,
    round: 1,
    body: { type: 'offer', sdp: 'v=0' },
  });
  assert.equal(missingAuth.socketEvents[0].payload.code, 'unauthenticated');
  assert.deepEqual(missingAuth.relays, []);
});

test('logs database failures without logging signal payloads', async (t) => {
  const { handlers, socketEvents } = setup(t);
  const logCalls = [];
  t.mock.method(console, 'error', (...args) => logCalls.push(args));
  RoomMember.findOne.mock.mockImplementation(async () => {
    throw new Error('test db failure');
  });

  await handlers.get('call:offer')({
    roomId: ROOM_ID,
    round: 1,
    body: { type: 'offer', sdp: 'private-sdp-do-not-log' },
  });

  assert.equal(socketEvents[0].payload.code, 'signalling-unavailable');
  assert.deepEqual(logCalls, [[
    '[callSocket] Database authorization failed:',
    { name: 'Error', code: undefined },
  ]]);
  assert.equal(JSON.stringify(logCalls).includes('private-sdp-do-not-log'), false);
});
