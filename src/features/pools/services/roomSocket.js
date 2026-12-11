import { RoomService } from './roomService.js';
import { emitLifecycleEvents, waitingUpdate } from './roomLifecycle.js';
import { PoolError } from '../utilities/errors/poolError.js';

const roomService = new RoomService();

export const registerRoomHandlers = (io, socket) => {
  const user = socket.data.user;
  socket.join(`user:${user._id}`);

  socket.on('room:join', async (payload) => {
    try {
      if (!payload || typeof payload.poolId !== 'string') {
        throw new PoolError('A pool ID is required.', 400);
      }
      const result = await roomService.joinWaitingRoom(payload.poolId, user, socket.id);
      if (result.error) {
        emitLifecycleEvents(io, result.events);
        throw result.error;
      }
      for (const channel of socket.rooms) {
        if (channel.startsWith('room:')) await socket.leave(channel);
      }
      await socket.join(`room:${result.room._id}`);
      socket.emit('room:joined', {
        ...waitingUpdate(result.room),
        reconnectedToStarted: result.reconnectedToStarted,
        round: result.round,
      });
      emitLifecycleEvents(io, result.events);
    } catch (error) {
      if (!(error instanceof PoolError)) console.error('[Room] Join failed:', error);
      socket.emit('room:error', {
        message: error instanceof PoolError ? error.message : 'Unable to join room.',
        statusCode: error instanceof PoolError ? error.statusCode : 500,
      });
    }
  });

  const onLeaveOrDisconnect = async (isDisconnect) => {
    try {
      const result = await roomService.handleDisconnect(user, socket.id);
      emitLifecycleEvents(io, result.events);
      for (const channel of socket.rooms) {
        if (channel.startsWith('room:')) await socket.leave(channel);
      }
    } catch (error) {
      console.error('[Room] Leave or disconnect failed:', error);
      if (!isDisconnect) {
        socket.emit('room:error', { message: 'Unable to leave room.', statusCode: 500 });
      }
    }
  };

  socket.on('room:leave', () => onLeaveOrDisconnect(false));
  socket.on('disconnect', () => onLeaveOrDisconnect(true));
};
