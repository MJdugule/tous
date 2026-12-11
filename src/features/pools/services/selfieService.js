import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import Pool from '../models/pool.model.js';
import PoolVerification from '../models/poolVerification.model.js';
import PoolSelfie from '../models/poolSelfie.model.js';
import { inPoolTransaction } from './roomLifecycle.js';

const MAX_BYTES = 5 * 1024 * 1024;
const FORMATS = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };
const WINDOW_MS = 30 * 60 * 1000;

class SelfieError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function storageDirectory() {
  const configured = process.env.SELFIE_STORAGE_DIR;
  if (!configured || !path.isAbsolute(configured)) {
    throw new SelfieError(503, 'SELFIE_STORAGE_DIR must be configured as an absolute private directory.');
  }
  await mkdir(configured, { recursive: true, mode: 0o700 });
  const info = await lstat(configured);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0 ||
      (typeof process.getuid === 'function' && info.uid !== process.getuid())) {
    throw new SelfieError(503, 'SELFIE_STORAGE_DIR must be owned by the server user and private (0700).');
  }
  return realpath(configured);
}

async function checkEligibility(pool, poolId, userId, session = null) {
  if (!pool) throw new SelfieError(404, 'Pool not found.');
  if (pool.status === 'completed') throw new SelfieError(409, 'Pool has completed.');
  const startsAt = new Date(pool.startsAt).getTime();
  if (!Number.isFinite(startsAt)) throw new SelfieError(503, 'Pool start time is invalid.');
  if (Date.now() < startsAt - WINDOW_MS) {
    throw new SelfieError(403, 'Selfies are accepted starting 30 minutes before the pool starts.');
  }
  const paymentStatus = pool.isPaid ? ['paid'] : ['free', 'paid'];
  const registration = await PoolVerification.findOne(
    { poolId, userId, paymentStatus: { $in: paymentStatus } },
    null,
    session ? { session } : undefined,
  );
  if (!registration) throw new SelfieError(403, 'A confirmed pool registration is required.');
}

async function removeStoredFile(directory, file) {
  if (typeof file !== 'string' || path.dirname(file) !== directory ||
      !/^[a-f0-9]{64}\.(jpeg|png|webp)$/.test(path.basename(file))) return;
  try {
    await unlink(file);
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('[Selfie] Could not remove an obsolete file:', error.code);
  }
}

export async function uploadSelfie({ poolId, userId, contentType, body }) {
  const format = FORMATS[contentType];
  if (!format) throw new SelfieError(415, 'Content-Type must be image/jpeg, image/png, or image/webp.');
  if (!Buffer.isBuffer(body) || body.length === 0) throw new SelfieError(400, 'An image body is required.');
  if (body.length > MAX_BYTES) throw new SelfieError(413, 'Image exceeds 5 MB.');

  await checkEligibility(await Pool.findById(poolId), poolId, userId);
  const directory = await storageDirectory();
  let image;
  try {
    const source = sharp(body, { failOn: 'warning', limitInputPixels: 20_000_000, animated: true });
    const metadata = await source.metadata();
    if (metadata.format !== format || (metadata.pages || 1) !== 1) throw new Error('Invalid format');
    image = await source.rotate().toFormat(format).toBuffer();
  } catch {
    throw new SelfieError(400, 'Invalid or unsupported image.');
  }
  if (image.length > MAX_BYTES) throw new SelfieError(413, 'Decoded image exceeds storage limit.');

  const privatePath = path.join(directory, `${randomBytes(32).toString('hex')}.${format}`);
  const handle = await open(privatePath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  let saving = false;
  try {
    try {
      await handle.writeFile(image);
    } finally {
      await handle.close();
    }
    const { submittedAt, previous } = await inPoolTransaction(poolId, async (pool, session) => {
      await checkEligibility(pool, poolId, userId, session);
      const submittedAt = new Date();
      saving = true;
      const previous = await PoolSelfie.findOneAndUpdate(
        { poolId, userId },
        { $set: { submittedAt, privatePath } },
        { upsert: true, new: false, runValidators: true, setDefaultsOnInsert: true, session },
      ).select('+privatePath');
      return { submittedAt, previous };
    });
    if (previous?.privatePath) await removeStoredFile(directory, previous.privatePath);
    return { submittedAt };
  } catch (error) {
    // A database error can have an ambiguous write outcome; don't remove a possibly referenced file.
    if (!saving) await removeStoredFile(directory, privatePath);
    throw error;
  }
}
