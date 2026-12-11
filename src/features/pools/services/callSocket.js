import Room from '../models/room.model.js';
import RoomMember from '../models/roomMember.model.js';

const MAX_SDP_BYTES = 64 * 1024;
const MAX_ICE_BYTES = 8 * 1024;
const MAX_CANDIDATE_BYTES = 4 * 1024;
const MAX_ROOM_ID_LENGTH = 128;
const SIGNAL_EVENTS = ['call:offer', 'call:answer', 'call:ice', 'call:ready'];
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

const idOf = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value.toHexString === 'function') return value.toHexString();
  if (value._id !== undefined && value._id !== null) return idOf(value._id);
  if (typeof value.id === 'string') return value.id;
  return String(value);
};

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const byteLength = (value) => Buffer.byteLength(value, 'utf8');

const withinLimit = (value, limit) => {
  try {
    return byteLength(JSON.stringify(value)) <= limit;
  } catch {
    return false;
  }
};

const validateDescription = (body, expectedType) => {
  if (
    !isPlainObject(body) ||
    body.type !== expectedType ||
    typeof body.sdp !== 'string' ||
    body.sdp.length === 0 ||
    byteLength(body.sdp) > MAX_SDP_BYTES ||
    !withinLimit(body, MAX_SDP_BYTES + 128)
  ) {
    return null;
  }

  return { type: expectedType, sdp: body.sdp };
};

const validateIceCandidate = (body) => {
  if (!isPlainObject(body) || !withinLimit(body, MAX_ICE_BYTES)) return null;

  const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = body;
  if (
    (candidate !== null &&
      (typeof candidate !== 'string' ||
        byteLength(candidate) > MAX_CANDIDATE_BYTES)) ||
    (sdpMid !== undefined && sdpMid !== null && typeof sdpMid !== 'string') ||
    (typeof sdpMid === 'string' && byteLength(sdpMid) > 256) ||
    (sdpMLineIndex !== undefined &&
      sdpMLineIndex !== null &&
      (!Number.isInteger(sdpMLineIndex) || sdpMLineIndex < 0 || sdpMLineIndex > 65535)) ||
    (usernameFragment !== undefined &&
      usernameFragment !== null &&
      typeof usernameFragment !== 'string') ||
    (typeof usernameFragment === 'string' && byteLength(usernameFragment) > 256)
  ) {
    return null;
  }

  const clean = { candidate };
  if (sdpMid !== undefined) clean.sdpMid = sdpMid;
  if (sdpMLineIndex !== undefined) clean.sdpMLineIndex = sdpMLineIndex;
  if (usernameFragment !== undefined) clean.usernameFragment = usernameFragment;
  return clean;
};

const activeRoundAt = (room, now) => {
  if (room.status !== 'started' || !Array.isArray(room.rounds)) return null;
  const active = [];

  room.rounds.forEach((round, index) => {
    const startsAt = round?.startsAt == null ? NaN : new Date(round.startsAt).getTime();
    const endsAt = round?.endsAt == null ? NaN : new Date(round.endsAt).getTime();
    if (
      Number.isFinite(startsAt) &&
      Number.isFinite(endsAt) &&
      startsAt <= now &&
      now < endsAt &&
      Array.isArray(round?.pairs)
    ) {
      active.push({ round, number: index + 1 });
    }
  });

  return active.length === 1 ? active[0] : null;
};

const peerFor = (pairs, userId) => {
  const matches = [];
  for (const pair of pairs) {
    const maleId = idOf(pair?.maleId);
    const femaleId = idOf(pair?.femaleId);
    if (!maleId || !femaleId || maleId === femaleId) continue;
    if (maleId === userId) matches.push(femaleId);
    if (femaleId === userId) matches.push(maleId);
  }

  return matches.length === 1 ? matches[0] : null;
};

const emitError = (socket, code, message) => {
  socket.emit('call:error', { code, message });
};

/**
 * Register private WebRTC signalling handlers.
 *
 * Client events: call:offer / call:answer with { roomId, round, body: { type, sdp } },
 * call:ice with { roomId, round, body: RTCIceCandidateInit }, and call:ready
 * with { roomId, round }. Round is 1-based and must match the persisted active
 * round. Signal events relay { roomId, round, senderId, body }; ready relays
 * { roomId, round, senderId }. All are sent only to the active partner socket.
 * Failures are sent privately as call:error { code, message }.
 */
export const registerCallHandlers = (io, socket) => {
  const authenticatedUserId = idOf(socket.data?.user);

  for (const eventName of SIGNAL_EVENTS) {
    socket.on(eventName, async (payload) => {
      if (!authenticatedUserId) {
        return emitError(socket, 'unauthenticated', 'Authentication is required.');
      }

      const expectedKeys = eventName === 'call:ready'
        ? ['roomId', 'round']
        : ['roomId', 'round', 'body'];
      if (
        !isPlainObject(payload) ||
        Object.keys(payload).some((key) => !expectedKeys.includes(key)) ||
        typeof payload.roomId !== 'string' ||
        payload.roomId.length > MAX_ROOM_ID_LENGTH ||
        !OBJECT_ID_PATTERN.test(payload.roomId) ||
        !Number.isSafeInteger(payload.round) ||
        payload.round < 1 ||
        !withinLimit(
          payload,
          (eventName === 'call:ice' ? MAX_ICE_BYTES : MAX_SDP_BYTES) +
            MAX_ROOM_ID_LENGTH +
            256
        )
      ) {
        return emitError(socket, 'invalid-request', 'A valid roomId, round, and event payload are required.');
      }

      const isReady = eventName === 'call:ready';
      const body = isReady
        ? null
        : eventName === 'call:ice'
          ? validateIceCandidate(payload.body)
          : validateDescription(payload.body, eventName === 'call:offer' ? 'offer' : 'answer');
      if (!isReady && !body) {
        return emitError(socket, 'invalid-signal', 'The signalling body is invalid or too large.');
      }

      let relaySocketId;
      let relay;
      try {
        if (!OBJECT_ID_PATTERN.test(authenticatedUserId)) {
          return emitError(socket, 'unauthenticated', 'Authentication is required.');
        }

        const membership = await RoomMember.findOne({
          roomId: payload.roomId,
          userId: authenticatedUserId,
          socketId: socket.id,
          connected: { $ne: false },
        });
        if (!membership) {
          return emitError(socket, 'not-a-current-member', 'This socket is not a current room member.');
        }

        const room = await Room.findById(payload.roomId);
        if (
          !room ||
          room.status !== 'started' ||
          idOf(membership.poolId) !== idOf(room.poolId)
        ) {
          return emitError(socket, 'room-unavailable', 'The room is not available for signalling.');
        }

        const currentRound = activeRoundAt(room, Date.now());
        if (!currentRound) {
          return emitError(socket, 'no-current-round', 'There is no active round for this room.');
        }

        if (payload.round !== currentRound.number) {
          return emitError(socket, 'stale-round', 'The supplied round is not the active round.');
        }

        const peerId = peerFor(currentRound.round.pairs, authenticatedUserId);
        if (!peerId || !OBJECT_ID_PATTERN.test(peerId)) {
          return emitError(socket, 'not-paired', 'You are not paired in the current round.');
        }

        const peerMembership = await RoomMember.findOne({
          roomId: payload.roomId,
          poolId: room.poolId,
          userId: peerId,
          connected: { $ne: false },
        });
        if (
          typeof peerMembership?.socketId !== 'string' ||
          peerMembership.socketId.length === 0 ||
          peerMembership.socketId === socket.id
        ) {
          return emitError(socket, 'partner-unavailable', 'Your current partner is not connected.');
        }

        relaySocketId = peerMembership.socketId;
        relay = {
          roomId: payload.roomId,
          round: currentRound.number,
          senderId: authenticatedUserId,
        };
        if (!isReady) relay.body = body;
      } catch (error) {
        console.error('[callSocket] Database authorization failed:', {
          name: error?.name ?? 'UnknownError',
          code: error?.code,
        });
        emitError(socket, 'signalling-unavailable', 'Unable to authorize this signal.');
        return;
      }

      try {
        io.to(relaySocketId).emit(eventName, relay);
      } catch (error) {
        console.error('[callSocket] Relay failed:', {
          name: error?.name ?? 'UnknownError',
          code: error?.code,
        });
        emitError(socket, 'signalling-unavailable', 'Unable to deliver this signal.');
      }
    });
  }
};
