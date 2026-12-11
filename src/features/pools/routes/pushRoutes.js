import { Router } from 'express';
import { authenticateUser } from '../../auth/middlewares/authenticateUser.js';
import PushDevice from '../models/pushDevice.model.js';

const router = Router();

router.post('/devices', authenticateUser, async (req, res) => {
  const { token, platform } = req.body || {};
  if (typeof token !== 'string' || token.length < 1 || token.length > 4096 ||
      !['android', 'ios'].includes(platform)) {
    return res.status(400).json({ success: false, message: 'A device token and platform are required.' });
  }
  try {
    await PushDevice.updateOne({ token }, { $set: { userId: req.user._id, platform } }, { upsert: true });
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('[Push] Device registration failed:', { name: error.name, code: error.code });
    return res.status(500).json({ success: false, message: 'Unable to register device.' });
  }
});

router.delete('/devices', authenticateUser, async (req, res) => {
  const { token } = req.body || {};
  if (typeof token !== 'string' || token.length < 1 || token.length > 4096) {
    return res.status(400).json({ success: false, message: 'A device token is required.' });
  }
  try {
    await PushDevice.deleteOne({ userId: req.user._id, token });
    return res.json({ success: true });
  } catch (error) {
    console.error('[Push] Device removal failed:', { name: error.name, code: error.code });
    return res.status(500).json({ success: false, message: 'Unable to remove device.' });
  }
});

export default router;
