import Room from '../models/room.model.js';
import RoomMember from '../models/roomMember.model.js';
import PoolVerification from '../models/poolVerification.model.js';
import PoolSelfie from '../models/poolSelfie.model.js';
import { PoolError } from '../utilities/errors/poolError.js';
import {
  currentRound, inPoolTransaction, reconcilePool, SELFIE_WINDOW_MS, waitingUpdate,
} from './roomLifecycle.js';

export class RoomService {
  async joinWaitingRoom(poolId, user, socketId) {
    if (!user || !['male', 'female'].includes(user.gender)) {
      throw new PoolError('Complete your profile to join a pool.', 400);
    }

    return inPoolTransaction(poolId, async (pool, session) => {
      const now = new Date();
      const events = [];
      await reconcilePool(pool, session, now, events);
      if (pool.status === 'completed') {
        return { events, error: new PoolError('This pool has ended.', 400) };
      }

      const userId = user._id || user.id;
      const registration = await PoolVerification.findOne({
        poolId: pool._id, userId, paymentStatus: { $in: ['free', 'paid'] },
      }).session(session);
      if (!registration || (pool.isPaid && registration.paymentStatus !== 'paid')) {
        return { events, error: new PoolError('A confirmed registration is required.', 403) };
      }

      const existing = await RoomMember.findOne({ userId }).populate('roomId').session(session);
      if (existing && String(existing.poolId) !== String(pool._id)) {
        return { events, error: new PoolError('You are already in another room.', 409) };
      }
      if (existing?.roomId?.status === 'started') {
        existing.socketId = socketId;
        existing.connected = true;
        await existing.save({ session });
        return { room: existing.roomId, reconnectedToStarted: true,
          round: currentRound(existing.roomId, userId, now), events };
      }

      const selfieOpensAt = new Date(pool.startsAt.getTime() - SELFIE_WINDOW_MS);
      if (now >= selfieOpensAt) {
        const selfie = await PoolSelfie.findOne({
          poolId: pool._id, userId, submittedAt: { $gte: selfieOpensAt, $lte: now },
        }).session(session);
        if (!selfie) {
          return { events, error: new PoolError('Submit a current selfie before joining.', 403) };
        }
      }

      if (existing?.roomId?.status === 'open') {
        existing.socketId = socketId;
        existing.connected = true;
        await existing.save({ session });
        return { room: existing.roomId, reconnectedToStarted: false, events };
      }
      if (existing) {
        return { events, error: new PoolError('Your previous room membership is invalid.', 409) };
      }

      const genderField = user.gender === 'male' ? 'maleCount' : 'femaleCount';
      let room = await Room.findOne({
        poolId: pool._id, status: 'open', [genderField]: { $lt: 5 },
      }).sort({ roomNumber: 1 }).session(session);
      if (!room) {
        const lastRoom = await Room.findOne({ poolId: pool._id })
          .sort({ roomNumber: -1 }).session(session);
        [room] = await Room.create([{
          poolId: pool._id, roomNumber: (lastRoom?.roomNumber || 0) + 1,
        }], { session });
      }
      room[genderField] += 1;
      await room.save({ session });
      await RoomMember.create([{
        poolId: pool._id, roomId: room._id, userId, socketId, userGender: user.gender,
      }], { session });
      events.push({ target: 'room', id: room._id, name: 'room:waiting_update',
        payload: waitingUpdate(room) });
      await reconcilePool(pool, session, now, events);
      room = await Room.findById(room._id).session(session);
      return { room, reconnectedToStarted: false,
        round: room.status === 'started' ? currentRound(room, userId, now) : null, events };
    });
  }

  async handleDisconnect(user, socketId) {
    const userId = user?._id || user?.id;
    if (!userId) throw new PoolError('User not found.', 400);
    const membership = await RoomMember.findOne({ userId, socketId });
    if (!membership) return { room: null, events: [] };
    return inPoolTransaction(membership.poolId, async (pool, session) => {
      const events = [];
      const member = await RoomMember.findOne({ userId, socketId }).session(session);
      if (!member) {
        await reconcilePool(pool, session, new Date(), events);
        return { room: null, events };
      }
      const room = await Room.findById(member.roomId).session(session);
      if (room?.status === 'started') {
        member.connected = false;
        await member.save({ session });
      } else if (room?.status === 'open') {
        await RoomMember.deleteOne({ _id: member._id }).session(session);
        const field = member.userGender === 'male' ? 'maleCount' : 'femaleCount';
        room[field] -= 1;
        await room.save({ session });
        events.push({ target: 'room', id: room._id, name: 'room:waiting_update',
          payload: waitingUpdate(room) });
      }
      await reconcilePool(pool, session, new Date(), events);
      return { room, events };
    });
  }
}
