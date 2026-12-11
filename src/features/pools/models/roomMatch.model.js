import mongoose from 'mongoose';

const roomMatchSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  roomId: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true },
  users: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }],
}, { timestamps: true });

roomMatchSchema.index({ roomId: 1, users: 1 });
export default mongoose.model('RoomMatch', roomMatchSchema);
