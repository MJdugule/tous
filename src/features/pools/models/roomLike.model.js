import mongoose from 'mongoose';

const roomLikeSchema = new mongoose.Schema({
  roomId: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  likedUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

roomLikeSchema.index({ roomId: 1, userId: 1, likedUserId: 1 }, { unique: true });
export default mongoose.model('RoomLike', roomLikeSchema);
