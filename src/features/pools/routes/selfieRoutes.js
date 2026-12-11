import express, { Router } from 'express';
import mongoose from 'mongoose';
import { authenticateUser } from '../../auth/middlewares/authenticateUser.js';
import { uploadSelfie } from '../services/selfieService.js';

const router = Router();

router.post('/:poolId/selfie', authenticateUser, (req, res, next) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.poolId) || !mongoose.isValidObjectId(req.params.poolId)) {
    return res.status(400).json({ success: false, message: 'Invalid pool ID.' });
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(req.get('content-type')?.split(';')[0].trim().toLowerCase())) {
    return res.status(415).json({ success: false, message: 'Content-Type must be image/jpeg, image/png, or image/webp.' });
  }
  return next();
}, express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb', inflate: false }),
async (req, res) => {
  try {
    const result = await uploadSelfie({
      poolId: req.params.poolId,
      userId: req.user._id,
      contentType: req.get('content-type').split(';')[0].trim().toLowerCase(),
      body: req.body,
    });
    return res.status(200).json({ success: true, submittedAt: result.submittedAt });
  } catch (error) {
    if (error.status || error.statusCode) {
      return res.status(error.status || error.statusCode).json({ success: false, message: error.message });
    }
    console.error('[Selfie] Upload failed:', error);
    return res.status(500).json({ success: false, message: 'Unable to save selfie.' });
  }
});

router.use((error, req, res, next) => {
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: 'Image exceeds 5 MB.' });
  }
  if (error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ success: false, message: 'Invalid image request.' });
  }
  return next(error);
});

export default router;
