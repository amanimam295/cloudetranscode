import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';

export const MAX_BYTES = 100 * 1024 * 1024;
export const SIGNED_SECONDS = 600;
export const SUPPORTED_HEIGHTS = Object.freeze([240, 360, 480, 720, 1080]);
export const DEFAULT_HEIGHT = 720;
export const validHeight = height => Number.isInteger(height) && SUPPORTED_HEIGHTS.includes(height);
export const outputHeight = object => { const height = Number(object?.Metadata?.['target-height']); return validHeight(height) ? height : DEFAULT_HEIGHT; };
export function uploadFormOptions(targetHeight = DEFAULT_HEIGHT) {
  if (!validHeight(targetHeight)) throw new Error('Unsupported output resolution');
  const metadata = { 'x-amz-meta-target-height': String(targetHeight) };
  return { Fields: { 'Content-Type': 'video/mp4', success_action_status: '201', ...metadata }, Conditions: [['content-length-range', 1, MAX_BYTES], {'Content-Type': 'video/mp4'}, {success_action_status: '201'}, metadata] };
}
export const JOB_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validCode(provided, expected) {
  if (typeof expected !== 'string' || expected.length < 16 || typeof provided !== 'string' || provided.length > 512) return false;
  const digest = x => createHash('sha256').update(x).digest();
  return timingSafeEqual(digest(provided), digest(expected));
}

export function validateUpload(name, size) {
  if (typeof name !== 'string' || name.length < 5 || name.length > 255 || !/\.mp4$/i.test(name)) return 'Choose an MP4 video.';
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BYTES) return 'Choose a video between 1 byte and 100 MiB.';
  return null;
}

export function newJob() { return randomUUID(); }
export function validJob(id) { return typeof id === 'string' && JOB_PATTERN.test(id); }
export function inputKey(id) { if (!validJob(id)) throw new Error('Invalid job ID'); return `web/${id.toLowerCase()}.mp4`; }
export function outputKey(id) { return `processed/${inputKey(id)}`; }
export function downloadName(name, height = DEFAULT_HEIGHT) {
  const base = typeof name === 'string' ? name.replace(/\.mp4$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100) : '';
  return `${base || 'video'}-${validHeight(height) ? height : DEFAULT_HEIGHT}p.mp4`;
}

// Request-specific actions. Storage is injected to keep validation testable without AWS.
export async function handleAction(body, storage, idGenerator = newJob) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { code: 400, data: { error: 'Invalid request.' } };
  if (body.action === 'upload') {
    const error = validateUpload(body.name, body.size);
    if (error) return { code: 400, data: { error } };
    const targetHeight = body.targetHeight === undefined ? DEFAULT_HEIGHT : body.targetHeight;
    if (!validHeight(targetHeight)) return { code: 400, data: { error: 'Choose 240p, 360p, 480p, 720p or 1080p.' } };
    const jobId = idGenerator();
    const form = await storage.createUpload(inputKey(jobId), targetHeight);
    return { code: 200, data: { jobId, form, targetHeight, expiresIn: SIGNED_SECONDS } };
  }
  if (body.action === 'status' || body.action === 'download') {
    if (!validJob(body.jobId)) return { code: 400, data: { error: 'Invalid job ID.' } };
    const key = outputKey(body.jobId);
    const object = await storage.findOutput(key);
    if (!object) {
      return { code: 200, data: { status: 'waiting', jobId: body.jobId } };
    }
    const targetHeight = outputHeight(object);
    if (body.action === 'download') {
      const url = await storage.signOutput(key, downloadName(body.name, targetHeight));
      return { code: 200, data: { status: 'completed', url, targetHeight, expiresIn: SIGNED_SECONDS } };
    }
    const previewUrl = await storage.signOutput(key, null);
    return { code: 200, data: { status: 'completed', jobId: body.jobId, previewUrl, size: object.Size ?? null, targetHeight, expiresIn: SIGNED_SECONDS } };
  }
  return { code: 400, data: { error: 'Unknown action.' } };
}
