import { PoolError } from '../utilities/errors/poolError.js';
import * as roomHelper from '../utilities/helpers/roomHelper.js';
import PoolVerification from '../models/poolVerification.model.js';
import PoolSelfie from '../models/poolSelfie.model.js';
import RoomMember from '../models/roomMember.model.js';
import Room from '../models/room.model.js';
import * as poolHelper from '../utilities/helpers/poolHelper.js';
import * as dbHelper from '../../auth/utilities/helpers/authHelper.js';
import { inPoolTransaction, SELFIE_WINDOW_MS } from './roomLifecycle.js';

async function hasCurrentSelfie(pool, userId) {
  if (!pool.startsAt) return false;
  const startsAt = new Date(pool.startsAt).getTime();
  if (!Number.isFinite(startsAt)) return false;
  const now = new Date();
  return Boolean(await PoolSelfie.exists({
    poolId: pool._id ?? pool.id,
    userId,
    submittedAt: { $gte: new Date(startsAt - SELFIE_WINDOW_MS), $lte: now },
  }));
}

/** @typedef {import('../dtos/pool.dto.js').CreatePoolDTO} CreatePoolDTO */

export class PoolService {
  /**
   * @param {CreatePoolDTO} payload
   * @param {string} ownerId
   */
  async createPool(payload, ownerId) {
    if (payload.type === 'free' && (payload.priceMinorUnits ?? 0) !== 0) {
      throw new PoolError('Free pools cannot have a price.');
    }

    const pool = await poolHelper.createPool({
      ...payload,
      price: payload.isPaid ? payload.price : 0,
      status: new Date(payload.startsAt) <= new Date() ? 'active' : 'upcoming',
      ownerId
    });

    // await poolHelper.populatePoolOwner(pool);
    return pool.populate('ownerId', 'name avatarUrl')
  }

  async getAvailablePools(userId) {
    const activeMembership = await RoomMember.findOne({ userId });
    const excludePoolIds = activeMembership ? [activeMembership.poolId] : [];


    const pools = await poolHelper.fetchAvailablePools(excludePoolIds);
    return Promise.all(
      pools.map(async (pool) => {
        const [openRoom, totalUsersInPool, hasVerifiedSelfie] = await Promise.all([
          roomHelper.getRoomByPoolId({ poolId: pool.id, status: 'open' }),
          roomHelper.getRoomMemberLengthByID(pool.id),
          hasCurrentSelfie(pool, userId),
        ]);

        return {
          pool,
          openRoom,
          totalUsersInPool,
          hasVerifiedSelfie,
        };
      })
    );
  };

  async registerForPool(poolId, userId) {
    const user = await dbHelper.findUserById(userId);
    // console.log(user.isProfileComplete);
    if (!user?.isProfileComplete) {
      throw new PoolError('Update your profile to register for a pool', 400);
    }
    return inPoolTransaction(poolId, async (pool, session) => {
      if (pool.status === 'completed') {
        throw new PoolError('This pool has already ended.', 400);
      }
      if (pool.startsAt && Date.now() >= pool.startsAt.getTime()) {
        const now = new Date();
        const activeRoom = await Room.exists({
          poolId: pool._id, status: 'started', 'rounds.4.endsAt': { $gt: now },
        }).session(session);
        if (!activeRoom) {
          const completedRoom = await Room.exists({
            poolId: pool._id,
            $or: [{ status: 'completed' }, { status: 'started', 'rounds.4.endsAt': { $lte: now } }],
          }).session(session);
          if (completedRoom || now.getTime() >= pool.startsAt.getTime() + SELFIE_WINDOW_MS) {
            throw new PoolError('This pool has already ended.', 400);
          }
        }
      }

      const existing = await poolHelper.findVerifiedRoomForUserInPool(poolId, userId, session);
      if (existing && (existing.paymentStatus === 'free' || existing.paymentStatus === 'paid')) {
        return { requiresPayment: false, verification: existing };
      }

      if (!pool.isPaid) {
        await poolHelper.findPoolAndUpdate(
          poolId, userId, { paymentStatus: 'free', amountPaid: 0 }, session,
        );
        return { requiresPayment: false };
      }

      const reference = `POOL_${poolId}_${userId}_${Date.now()}`;
      const verification = await poolHelper.findOrCreatePendingRegistration(
        poolId, userId, reference, session,
      );

      if (verification.paymentStatus === 'free' || verification.paymentStatus === 'paid') {
        return { requiresPayment: false, verification };
      }

      return {
        requiresPayment: true,
        paymentReference: verification.paymentReference,
        amount: pool.price,
        currency: pool.currency || 'NGN',
        verification,
      };
    });
  };

  async fetchMyRegisteredPools(userId) {
    const records = await PoolVerification.find({
      userId,
      paymentStatus: { $in: ['free', 'paid'] },
    })
      .populate({
        path: 'poolId',
        populate: { path: 'ownerId', select: 'name avatarUrl' },
      })
      .sort({ createdAt: -1 });

    const activeRecords = records.filter((r) => r.poolId !== null);

    return Promise.all(
      activeRecords.map(async (ver) => {
        const pool = ver.poolId;
        const [totalRegistered, activeMember, hasVerifiedSelfie] = await Promise.all([
          PoolVerification.countDocuments({
            poolId: pool._id,
            paymentStatus: { $in: ['free', 'paid'] },
          }),
          RoomMember.findOne({ poolId: pool._id, userId }).populate('roomId'),
          hasCurrentSelfie(pool, userId),
        ]);

        return {
          verificationId: ver._id,
          paymentStatus: ver.paymentStatus,
          registeredAt: ver.createdAt,
          hasVerifiedSelfie,
          canEnterWaitingRoom: pool.status !== 'completed' && Boolean(Date.now() < new Date(pool.startsAt).getTime() - SELFIE_WINDOW_MS
            || hasVerifiedSelfie
            || activeMember?.roomId?.status === 'started'),
          pool: {
            id: pool._id,
            title: pool.title,
            description: pool.description,
            imageUrl: pool.imageUrl,
            startsAt: pool.startsAt,
            status: pool.status,
            isPaid: pool.isPaid,
            price: pool.price,
            currency: pool.currency || 'NGN',
            totalRegisteredUsers: totalRegistered,
            owner: pool.ownerId,
          },
          currentRoom: activeMember?.roomId
            ? {
              roomId: activeMember.roomId._id,
              roomNumber: activeMember.roomId.roomNumber,
              status: activeMember.roomId.status,
              maleCount: activeMember.roomId.maleCount,
              femaleCount: activeMember.roomId.femaleCount,
            }
            : null,
        };
      })
    );
  };
};
