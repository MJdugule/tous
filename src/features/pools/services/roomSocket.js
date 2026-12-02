import { PoolService } from '../services/poolService.js';
import { RoomService } from '../services/roomService.js';
import { validateSocketJoinRoomSchema } from '../utilities/validators/poolValidators.js';

const roomService = new RoomService();

export const registerRoomHandlers = (io, socket) => {
  // Assumes your Socket.io auth middleware attached `socket.data.user`
  const user = socket.data.user;

  socket.on('room:join', async (rawPayload) => {
    
    try {
    //   const { error, value } = validateSocketJoinRoomSchema(rawPayload);
    //   if (error) {
    //     return socket.emit('room:error', { message: error.details[0].message });
    //   }
    //   console.log(user)

    //   const { poolId, selfieUrl } = value;
    console.log(rawPayload.poolId);
      const { room, reconnectedToStarted, join, pool } = await roomService.joinWaitingRoom(
        rawPayload.poolId,
        user,
        socket.id,
        rawPayload.selfieUrl
      );
      console.log("user")
      

      const roomChannel = `room:${room.roomId._id}`;
      await socket.join(roomChannel);

      if(join){
        // socket.emit('room:joined', {
        //   room: room,
        //   roomNumber: room.roomNumber,
        //   pool: pool
        // });
        
        return await io.to(roomChannel).emit('room:waiting_update', {
        roomId: room.roomId._id,
        room: room.roomId,
        roomNumber: room.roomId.roomNumber,
        status: room.roomId.status,
        maleCount: room.roomId.maleCount,
        femaleCount: room.roomId.femaleCount,
        totalUsers: room.roomId.maleCount + room.roomId.femaleCount,
      });

      }
      console.log("estatse")
    //   socket.emit('room:error', { message: 'Unable to join room' });
      console.log("estatse")
      if (reconnectedToStarted) {
        return socket.emit('room:started', {
          roomId: room.roomId._id,
          roomNumber: room.roomId.roomNumber,
        });
      }

      // Broadcast updated waiting room counts to everyone inside
      io.to(roomChannel).emit('room:waiting_update', {
        roomId: room.roomId._id,
        roomNumber: room.roomId.roomNumber,
        status: room.roomId.status,
        maleCount: room.roomId.maleCount,
        femaleCount: room.roomId.femaleCount,
        totalUsers: room.roomId.maleCount + room.roomId.femaleCount,
      });

      // Trigger start of conversation once 5 males + 5 females are present
      if (room.status === 'started') {
        io.to(roomChannel).emit('room:started', {
          roomId: room.roomId._id,
          roomNumber: room.roomNumber,
          message: 'Room is full (5 males & 5 females). Starting conversation now!',
        });
      }
    } catch (err) {
      socket.emit('room:error', { message: err.message || 'Unable to join room', statusCode: err.statusCode });
    }
  });

  const onLeaveOrDisconnect = async () => {
    try {
      const updatedRoom = await RoomService.handleDisconnect(socket.id);
      if (updatedRoom) {
        io.to(`room:${updatedRoom._id}`).emit('room:waiting_update', {
          roomId: updatedRoom._id,
          roomNumber: updatedRoom.roomNumber,
          status: updatedRoom.status,
          maleCount: updatedRoom.maleCount,
          femaleCount: updatedRoom.femaleCount,
          totalUsers: updatedRoom.maleCount + updatedRoom.femaleCount,
        });
      }
    } catch (err) {
      console.error('Error handling room disconnect:', err);
    }
  };

//   socket.on('connected', async () => {
//     try {
//       const updatedRoom = await PoolService.handleDisconnect(socket.id);
//       if (updatedRoom) {
//         io.to(`room:${updatedRoom._id}`).emit('room:waiting_update', {
//           roomId: updatedRoom._id,
//           roomNumber: updatedRoom.roomNumber,
//           status: updatedRoom.status,
//           maleCount: updatedRoom.maleCount,
//           femaleCount: updatedRoom.femaleCount,
//           totalUsers: updatedRoom.maleCount + updatedRoom.femaleCount,
//         });
//       }
//     } catch (err) {
//       console.error('Error handling room disconnect:', err);
//     }
//   });
  socket.on('room:leave', onLeaveOrDisconnect);
  socket.on('disconnect', onLeaveOrDisconnect);
  
};

