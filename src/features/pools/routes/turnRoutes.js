import { createHmac } from 'node:crypto';
import { Router } from 'express';
import mongoose from 'mongoose';
import { authenticateUser } from '../../auth/middlewares/authenticateUser.js';
import RoomMember from '../models/roomMember.model.js';
import { currentRound } from '../services/roomLifecycle.js';

const router = Router();

router.get('/:poolId/rooms/:roomId/ice', authenticateUser, async (req, res) => {
  const { poolId, roomId } = req.params;
  if (!mongoose.isValidObjectId(poolId) || !mongoose.isValidObjectId(roomId)) {
    return res.status(400).json({ success: false, message: 'Invalid pool or room ID.' });
  }
  try {
    const member = await RoomMember.findOne({
      poolId, roomId, userId: req.user._id, connected: { $ne: false },
    }).populate('roomId');
    if (!member?.roomId || member.roomId.status !== 'started' ||
        !currentRound(member.roomId, req.user._id)) {
      return res.status(403).json({ success: false, message: 'An active call is required.' });
    }

    const host = process.env.TURN_PUBLIC_HOST;
    const secret = process.env.TURN_SHARED_SECRET;
    if (!host || !/^[a-zA-Z0-9.-]+$/.test(host) || !secret || Buffer.byteLength(secret) < 32) {
      console.error('[TURN] TURN_PUBLIC_HOST and a TURN_SHARED_SECRET of at least 32 bytes are required.');
      return res.status(503).json({ success: false, message: 'Call relay is not configured.' });
    }
    const port = Number(process.env.TURN_PORT || 3478);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      console.error('[TURN] TURN_PORT must be a valid port.');
      return res.status(503).json({ success: false, message: 'Call relay is not configured.' });
    }
    const username = `${Math.floor(Date.now() / 1000) + 3600}:${req.user._id}`;
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, data: {
      iceServers: [
        { urls: [`stun:${host}:${port}`] },
        { urls: [`turn:${host}:${port}?transport=udp`, `turn:${host}:${port}?transport=tcp`],
          username, credential },
      ],
      expiresIn: 3600,
    } });
  } catch (error) {
    console.error('[TURN] Unable to issue credentials:', error);
    return res.status(500).json({ success: false, message: 'Unable to configure call relay.' });
  }
});

export default router;
