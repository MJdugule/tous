import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { randomUUID } from 'node:crypto';
import NotificationOutbox from '../models/notificationOutbox.model.js';
import PushDevice from '../models/pushDevice.model.js';

const LEASE_MS = 60_000;

export async function queueNotification(session, notification) {
  await NotificationOutbox.updateOne(
    { _id: notification._id },
    { $setOnInsert: notification },
    { upsert: true, session },
  );
}

export async function deliverPendingNotifications(now = new Date(), limit = 100) {
  for (let count = 0; count < limit; count += 1) {
    const leaseId = randomUUID();
    const item = await NotificationOutbox.findOneAndUpdate({
      $or: [
        { status: 'pending', nextAttemptAt: { $lte: now } },
        { status: 'sending', lockedUntil: { $lte: now } },
      ],
    }, {
      $set: { status: 'sending', lockedUntil: new Date(Date.now() + LEASE_MS), leaseId },
      $inc: { attempts: 1 },
    }, { sort: { createdAt: 1 }, returnDocument: 'after' });
    if (!item) return;
    if (item.expiresAt.getTime() <= Date.now()) {
      await NotificationOutbox.updateOne({ _id: item._id, status: 'sending', leaseId },
        { $set: { status: 'expired', lockedUntil: null, leaseId: null } });
      continue;
    }

    try {
      const devices = await PushDevice.find({ userId: item.userId }).select('+token');
      if (devices.length) {
        const app = getApps().find((candidate) => candidate.name === 'tous-push')
          || initializeApp({ credential: applicationDefault() }, 'tous-push');
        const data = {
          event: item.kind === 'round' ? 'call:round' : 'pool:selfie_window',
          poolId: String(item.poolId),
          ...(item.roomId ? { roomId: String(item.roomId) } : {}),
          ...(item.round ? { round: String(item.round) } : {}),
          expiresAt: item.expiresAt.toISOString(),
        };
        const invalidIds = [];
        let retry = false;
        for (let offset = 0; offset < devices.length; offset += 500) {
          const batch = devices.slice(offset, offset + 500);
          const ttl = Math.max(0, item.expiresAt.getTime() - Date.now());
          if (ttl === 0) break;
          const result = await getMessaging(app).sendEachForMulticast({
            tokens: batch.map((device) => device.token),
            data,
            notification: item.kind === 'round'
              ? { title: 'Your conversation is ready', body: 'Open the app to join your call.' }
              : { title: 'Selfie check is open', body: 'Submit your selfie and join your waiting room.' },
            android: { priority: 'high', ttl, notification: { channelId: 'calls', sound: 'default' } },
            apns: {
              headers: { 'apns-priority': '10', 'apns-expiration': String(Math.floor(item.expiresAt.getTime() / 1000)) },
              payload: { aps: { sound: 'default' } },
            },
          });
          result.responses.forEach((response, index) => {
            if (response.success) return;
            if (['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']
              .includes(response.error?.code)) invalidIds.push(batch[index]._id);
            else {
              retry = true;
              console.error('[Push] Firebase delivery failed:', response.error?.code || 'unknown');
            }
          });
        }
        if (invalidIds.length) await PushDevice.deleteMany({ _id: { $in: invalidIds } });
        if (retry) throw new Error('One or more Firebase notifications could not be delivered.');
      }
      await NotificationOutbox.updateOne({ _id: item._id, status: 'sending', leaseId },
        { $set: { status: 'sent', lockedUntil: null, leaseId: null } });
    } catch (error) {
      console.error('[Push] Notification delivery failed:', error.message);
      const delay = Math.min(60_000, 1000 * (2 ** Math.min(item.attempts, 6)));
      await NotificationOutbox.updateOne({ _id: item._id, status: 'sending', leaseId }, {
        $set: { status: 'pending', nextAttemptAt: new Date(Date.now() + delay), lockedUntil: null, leaseId: null },
      });
    }
  }
}
