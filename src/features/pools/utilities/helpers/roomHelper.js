import Pool from '../../models/pool.model.js';
import PoolVerification from '../../models/poolVerification.model.js';
import Room from '../../models/room.model.js';
import RoomMember from '../../models/roomMember.model.js';
// import AppError from '../errors/AppError';

const upsertPoolSelfie = async (poolId, userId, selfieUrl) => {
  return PoolVerification.findOneAndUpdate(
    { poolId, userId },
    { $set: { selfieUrl } },
    { upsert: true, new: true }
  );
};

export const createRoomMember = async (data) => RoomMember.create(data);

export const findOneAndUpdate = async (data) => Room.findOneAndUpdate(data);


export const findByIdAndUpdate = async (data) => Room.findByIdAndUpdate(data);


export const findRoomMemberById = async (userId) =>
  RoomMember.findOne({ userId }).populate('roomId');

export const findRoomMemberAndDelete = async (userId, socketId) =>
  RoomMember.findOneAndDelete({ 
     userId,
    socketId, });

export const getRoomByPoolId = async (data) =>
  Room.findOne(data).sort({ roomNumber: 1 });

export const getRoomMemberLengthByID = async (poolID) =>
  RoomMember.countDocuments({ poolId: poolID});

// export const findRoomMemberById = async (userId) =>
//   RoomMember.findOne({ userId }).populate('roomId');


export const removeUserFromWaitingRoom = async (userId, socketId) => {
  const removedMember = await RoomMember.findOneAndDelete({
    _id: userId,
    socketId,
  });
  if (!removedMember) {
    return null;
  }

  const decField = member.userGender === 'male' ? { maleCount: -1 } : { femaleCount: -1 };
  const updatedRoom = await Room.findOneAndUpdate(
    { _id: member.roomId._id, status: 'open' },
    { $inc: decField },
    { new: true }
  );

  return updatedRoom;
};

// const fetchUserRooms = async (userId) => {
//   const memberships = await RoomMember.find({ userId })
//     .populate('roomId')
//     .populate({
//       path: 'poolId',
//       populate: { path: 'ownerId', select: 'name avatarUrl' },
//     });

//   return Promise.all(
//     memberships.map(async (m) => {
//       const totalUsersInPool = await RoomMember.countDocuments({ poolId: m.poolId._id });
//       return { membership: m, totalUsersInPool };
//     })
//   );
// };
