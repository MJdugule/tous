import mongoose from 'mongoose';
import Pool from '../models/pool.model.js';
import Room from '../models/room.model.js';
import RoomMember from '../models/roomMember.model.js';
import PoolSelfie from '../models/poolSelfie.model.js';
import PoolVerification from '../models/poolVerification.model.js';
import { PoolError } from '../utilities/errors/poolError.js';
import { queueNotification } from './pushService.js';

export const ROUND_MS = 10 * 60 * 1000;
export const SELFIE_WINDOW_MS = 30 * 60 * 1000;

export function makeRounds(men, women, start) {
  if (men.length !== 5 || women.length !== 5) {
    throw new Error('A room requires five men and five women.');
  }
  return Array.from({ length: 5 }, (_, round) => ({
    startsAt: new Date(start.getTime() + round * ROUND_MS),
    endsAt: new Date(start.getTime() + (round + 1) * ROUND_MS),
    pairs: men.map((man, index) => ({
      maleId: man.userId,
      femaleId: women[(index + round) % 5].userId,
    })),
  }));
}

export function currentRound(room, userId, now = new Date()) {
  const index = room.rounds.findIndex((round) =>
    round.startsAt <= now && now < round.endsAt);
  if (index < 0) return null;
  const round = room.rounds[index];
  const pair = round.pairs.find(({ maleId, femaleId }) =>
    String(maleId) === String(userId) || String(femaleId) === String(userId));
  if (!pair) return null;
  return {
    roomId: room._id,
    round: index + 1,
    startsAt: round.startsAt,
    endsAt: round.endsAt,
    partnerId: String(pair.maleId) === String(userId) ? pair.femaleId : pair.maleId,
    initiator: String(pair.maleId) === String(userId),
  };
}

export function waitingUpdate(room) {
  return {
    roomId: room._id,
    roomNumber: room.roomNumber,
    status: room.status,
    maleCount: room.maleCount,
    femaleCount: room.femaleCount,
    totalUsers: room.maleCount + room.femaleCount,
  };
}

export async function inPoolTransaction(poolId, work) {
  if (!mongoose.isValidObjectId(poolId)) throw new PoolError('Invalid pool ID.', 400);
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      // Writing the pool serializes all lifecycle changes for the same pool.
      const pool = await Pool.findByIdAndUpdate(
        poolId, { $inc: { lifecycleRevision: 1 } }, { returnDocument: 'after', session }
      );
      if (!pool) throw new PoolError('Pool not found.', 404);
      return work(pool, session);
    });
  } finally {
    await session.endSession();
  }
}

export async function reconcilePool(pool, session, now, events) {
  if (pool.status === 'completed') return;
  const selfieOpensAt = new Date(pool.startsAt.getTime() - SELFIE_WINDOW_MS);

  if (!pool.selfieCheckpointAt && now >= selfieOpensAt) {
    if (now < pool.startsAt) {
      const registrations = await PoolVerification.find({
        poolId: pool._id, paymentStatus: pool.isPaid ? 'paid' : { $in: ['free', 'paid'] },
      }).select('userId').session(session);
      for (const registration of registrations) {
        await queueNotification(session, {
          _id: `selfie:${pool._id}:${registration.userId}`,
          userId: registration.userId, kind: 'selfie', poolId: pool._id,
          expiresAt: pool.startsAt,
        });
      }
    }
    const rooms = await Room.find({ poolId: pool._id, status: 'open' }).session(session);
    const members = await RoomMember.find({ roomId: { $in: rooms.map((r) => r._id) } }).session(session);
    const selfies = await PoolSelfie.find({
      poolId: pool._id,
      userId: { $in: members.map((m) => m.userId) },
      submittedAt: { $gte: selfieOpensAt, $lte: now },
    }).session(session);
    const eligible = new Set(selfies.map((selfie) => String(selfie.userId)));
    for (const room of rooms) {
      const removed = members.filter((member) =>
        String(member.roomId) === String(room._id) &&
        (member.createdAt < selfieOpensAt || !eligible.has(String(member.userId))));
      if (!removed.length) continue;
      await RoomMember.deleteMany({ _id: { $in: removed.map((m) => m._id) } }).session(session);
      for (const member of removed) {
        if (member.userGender === 'male') room.maleCount -= 1;
        else room.femaleCount -= 1;
        events.push({ target: 'socket', id: member.socketId, leaveRoom: room._id,
          name: 'room:selfie_required', payload: { poolId: pool._id, roomId: room._id } });
      }
      await room.save({ session });
      events.push({ target: 'room', id: room._id, name: 'room:waiting_update', payload: waitingUpdate(room) });
    }
    pool.selfieCheckpointAt = now;
  }

  if (pool.status === 'upcoming' && now >= pool.startsAt) {
    pool.status = 'active';
    events.push({ target: 'all', name: 'pool:activated',
      payload: { poolId: pool._id, title: pool.title, status: 'active' } });
  }
  if (pool.status !== 'active') {
    await pool.save({ session });
    return;
  }

  const readyRooms = await Room.find({
    poolId: pool._id, status: 'open', maleCount: 5, femaleCount: 5,
  }).session(session);
  for (const room of readyRooms) {
    const members = await RoomMember.find({ roomId: room._id })
      .sort({ createdAt: 1, _id: 1 }).session(session);
    const men = members.filter((m) => m.userGender === 'male');
    const women = members.filter((m) => m.userGender === 'female');
    if (men.length !== 5 || women.length !== 5) {
      throw new Error(`Room ${room._id} has inconsistent membership counts.`);
    }
    room.status = 'started';
    room.startedAt = now;
    room.rounds = makeRounds(men, women, now);
    room.lastAnnouncedRound = 0;
    await room.save({ session });
    events.push({ target: 'room', id: room._id, name: 'room:started',
      payload: { roomId: room._id, roomNumber: room.roomNumber, startsAt: now } });
  }

  const activeRooms = await Room.find({ poolId: pool._id, status: 'started' }).session(session);
  for (const room of activeRooms) {
    const lastRound = room.rounds[room.rounds.length - 1];
    if (!lastRound) throw new Error(`Started room ${room._id} has no rounds.`);
    if (now >= lastRound.endsAt) {
      room.status = 'completed';
      await room.save({ session });
      const members = await RoomMember.find({ roomId: room._id }).session(session);
      await RoomMember.deleteMany({ roomId: room._id }).session(session);
      for (const member of members) {
        events.push({ target: 'user', id: member.userId, name: 'room:completed',
          payload: { poolId: pool._id, roomId: room._id } });
      }
      continue;
    }
    const roundIndex = room.rounds.findIndex((r) => r.startsAt <= now && now < r.endsAt);
    if (roundIndex >= 0 && room.lastAnnouncedRound < roundIndex + 1) {
      room.lastAnnouncedRound = roundIndex + 1;
      await room.save({ session });
      for (const pair of room.rounds[roundIndex].pairs) {
        for (const userId of [pair.maleId, pair.femaleId]) {
          events.push({ target: 'user', id: userId, name: 'call:round',
            payload: currentRound(room, userId, now) });
          await queueNotification(session, {
            _id: `round:${room._id}:${roundIndex + 1}:${userId}`,
            userId, kind: 'round', poolId: pool._id, roomId: room._id,
            round: roundIndex + 1, expiresAt: room.rounds[roundIndex].endsAt,
          });
        }
      }
    }
  }

  const activeCount = await Room.countDocuments({ poolId: pool._id, status: 'started' }).session(session);
  const completedCount = await Room.countDocuments({ poolId: pool._id, status: 'completed' }).session(session);
  if (activeCount === 0 && (completedCount > 0 || now >= new Date(pool.startsAt.getTime() + SELFIE_WINDOW_MS))) {
    pool.status = 'completed';
    const waitingRooms = await Room.find({ poolId: pool._id, status: 'open' }).session(session);
    const waitingMembers = await RoomMember.find({ roomId: { $in: waitingRooms.map((r) => r._id) } }).session(session);
    await RoomMember.deleteMany({ _id: { $in: waitingMembers.map((m) => m._id) } }).session(session);
    await Room.updateMany({ _id: { $in: waitingRooms.map((r) => r._id) } },
      { $set: { status: 'closed', maleCount: 0, femaleCount: 0 } }, { session });
    for (const member of waitingMembers) {
      events.push({ target: 'socket', id: member.socketId, leaveRoom: member.roomId,
        name: 'room:closed', payload: { poolId: pool._id, roomId: member.roomId } });
    }
    events.push({ target: 'all', name: 'pool:completed',
      payload: { poolId: pool._id, status: 'completed' } });
  }
  await pool.save({ session });
}

export function emitLifecycleEvents(io, events) {
  if (!io) return;
  for (const event of events) {
    if (event.target === 'all') io.emit(event.name, event.payload);
    else {
      const channel = event.target === 'room' ? `room:${event.id}`
        : event.target === 'user' ? `user:${event.id}` : event.id;
      io.to(channel).emit(event.name, event.payload);
      if (event.leaveRoom) io.in(channel).socketsLeave(`room:${event.leaveRoom}`);
    }
  }
}

export async function syncOnePool(poolId, io, now = new Date()) {
  const events = await inPoolTransaction(poolId, async (pool, session) => {
    const pending = [];
    await reconcilePool(pool, session, now, pending);
    return pending;
  });
  emitLifecycleEvents(io, events);
}
