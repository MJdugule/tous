import mongoose from 'mongoose';

const poolSelfieSchema = new mongoose.Schema({
  poolId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pool', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  submittedAt: { type: Date, required: true },
  privatePath: { type: String, required: true, select: false },
});

poolSelfieSchema.index({ poolId: 1, userId: 1 }, { unique: true });

export default mongoose.model('PoolSelfie', poolSelfieSchema);
