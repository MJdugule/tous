import Pool from '../../features/pools/models/pool.model.js';
import { SELFIE_WINDOW_MS, syncOnePool } from '../../features/pools/services/roomLifecycle.js';
import { deliverPendingNotifications } from '../../features/pools/services/pushService.js';

export const syncPoolStatuses = async (io = null, now = new Date()) => {
  const pools = await Pool.find({
    $or: [
      { status: 'active' },
      { status: 'upcoming', startsAt: { $lte: new Date(now.getTime() + SELFIE_WINDOW_MS) } },
    ],
  }).select('_id').lean();

  for (const pool of pools) {
    try {
      await syncOnePool(pool._id, io, now);
    } catch (error) {
      console.error(`[Pool Scheduler] Failed to update pool ${pool._id}:`, error);
    }
  }
};

export const startPoolScheduler = (io, intervalMs = 5_000) => {
  let running = false;
  let sending = false;
  const sendNotifications = async () => {
    if (sending) return;
    sending = true;
    try {
      await deliverPendingNotifications();
    } catch (error) {
      console.error('[Push] Failed to process notification queue:', error);
    } finally {
      sending = false;
    }
  };
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await syncPoolStatuses(io);
      void sendNotifications();
    } catch (error) {
      console.error('[Pool Scheduler] Failed to scan pools:', error);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return timer;
};
