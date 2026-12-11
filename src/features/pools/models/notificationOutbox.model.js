import mongoose from 'mongoose';

const notificationOutboxSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: ['selfie', 'round'], required: true },
  poolId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pool', required: true },
  roomId: { type: mongoose.Schema.Types.ObjectId, ref: 'Room' },
  round: { type: Number },
  expiresAt: { type: Date, required: true },
  status: { type: String, enum: ['pending', 'sending', 'sent', 'expired'], default: 'pending', index: true },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  lockedUntil: { type: Date, default: null },
  leaseId: { type: String, default: null },
}, { timestamps: true });

notificationOutboxSchema.index({ status: 1, nextAttemptAt: 1 });
notificationOutboxSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 });
export default mongoose.model('NotificationOutbox', notificationOutboxSchema);
