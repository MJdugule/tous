import mongoose from 'mongoose';

const pushDeviceSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  token: { type: String, required: true, unique: true, select: false },
  platform: { type: String, enum: ['android', 'ios'], required: true },
}, { timestamps: true });

export default mongoose.model('PushDevice', pushDeviceSchema);
