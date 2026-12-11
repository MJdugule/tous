import { Router } from 'express';
import mongoose from 'mongoose';
import { authenticateUser } from '../../auth/middlewares/authenticateUser.js';
import Room from '../models/room.model.js';
import RoomLike from '../models/roomLike.model.js';
import RoomMatch from '../models/roomMatch.model.js';

const router = Router();

router.post('/:poolId/rooms/:roomId/likes', authenticateUser, async (req, res) => {
  const { poolId, roomId } = req.params;
  const likedUserId = req.body?.userId;
  if (![poolId, roomId, likedUserId].every((id) =>
    typeof id === 'string' && mongoose.isValidObjectId(id)) ||
      String(req.user._id) === String(likedUserId)) {
    return res.status(400).json({ success: false, message: 'Valid room and participant IDs are required.' });
  }
  try {
    const room = await Room.findOne({ _id: roomId, poolId, status: 'completed' });
    const userId = String(req.user._id);
    const met = room?.rounds.some((round) => round.pairs.some((pair) =>
      (String(pair.maleId) === userId && String(pair.femaleId) === likedUserId) ||
      (String(pair.femaleId) === userId && String(pair.maleId) === likedUserId)));
    if (!met) return res.status(403).json({ success: false, message: 'You cannot like this participant.' });

    await RoomLike.updateOne({ roomId, userId, likedUserId }, { $setOnInsert: {} }, { upsert: true });
    const reciprocal = await RoomLike.exists({ roomId, userId: likedUserId, likedUserId: userId });
    if (!reciprocal) return res.json({ success: true, data: { matched: false } });

    const ids = [userId, likedUserId].sort();
    const matchId = `${roomId}:${ids[0]}:${ids[1]}`;
    let result;
    try {
      result = await RoomMatch.updateOne(
        { _id: matchId },
        { $setOnInsert: { roomId, users: ids } },
        { upsert: true },
      );
    } catch (error) {
      if (error.code !== 11000 || !await RoomMatch.exists({ _id: matchId })) throw error;
      result = { upsertedCount: 0 };
    }
    if (result.upsertedCount) {
      const io = req.app.get('io');
      for (const id of ids) io?.to(`user:${id}`).emit('match:created', { roomId, userIds: ids });
    }
    return res.json({ success: true, data: { matched: true, roomId, userIds: ids } });
  } catch (error) {
    console.error('[Match] Unable to record like:', error);
    return res.status(500).json({ success: false, message: 'Unable to record like.' });
  }
});

router.get('/matches', authenticateUser, async (req, res) => {
  try {
    const matches = await RoomMatch.find({ users: req.user._id }).sort({ createdAt: -1 }).lean();
    return res.json({ success: true, data: matches });
  } catch (error) {
    console.error('[Match] Unable to load matches:', error);
    return res.status(500).json({ success: false, message: 'Unable to load matches.' });
  }
});

export default router;
