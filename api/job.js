import { S3Client, GetObjectCommand, ListObjectsV2Command, HeadObjectCommand } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { awsCredentialsProvider } from '@vercel/oidc-aws-credentials-provider';
import { SIGNED_SECONDS, validCode, handleAction, uploadFormOptions } from '../lib/core.js';

function storage() {
  const roleArn = process.env.AWS_ROLE_ARN;
  const Bucket = process.env.INPUT_BUCKET;
  const outputBucket = process.env.OUTPUT_BUCKET;
  const region = process.env.AWS_S3_REGION || 'ap-south-1';
  if (!roleArn || !Bucket || !outputBucket) throw new Error('Missing AWS configuration');
  const s3 = new S3Client({ region, credentials: awsCredentialsProvider({ roleArn }) });
  return {
    async createUpload(Key, targetHeight) {
      // Size is enforced by S3 itself, not just the browser. File must be last in FormData.
      return createPresignedPost(s3, {
        Bucket, Key, Expires: SIGNED_SECONDS,
        ...uploadFormOptions(targetHeight)
      });
    },
    async findOutput(Key) {
      // Exact matching prevents a similar filename from being mistaken for a finished job.
      const listing = await s3.send(new ListObjectsV2Command({ Bucket: outputBucket, Prefix: Key, MaxKeys: 1 }));
      const item = listing.Contents?.find(item => item.Key === Key);
      if (!item) return null;
      const head = await s3.send(new HeadObjectCommand({ Bucket: outputBucket, Key }));
      return { ...item, Metadata: head.Metadata || {} };
    },
    async signOutput(Key, filename) {
      return getSignedUrl(s3, new GetObjectCommand({
        Bucket: outputBucket, Key,
        ResponseContentType: 'video/mp4',
        ResponseContentDisposition: filename ? `attachment; filename="${filename}"` : 'inline'
      }), { expiresIn: SIGNED_SECONDS });
    }
  };
}

const json = (data, status = 200, extra = {}) => Response.json(data, {
  status, headers: { 'Cache-Control': 'no-store', ...extra }
});

export default {
  async fetch(request) {
    if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405, { Allow: 'POST' });
    if (!process.env.DEMO_ACCESS_CODE || process.env.DEMO_ACCESS_CODE.length < 16) return json({ error: 'The site owner must configure a demo access code in Vercel.' }, 503);
    if (!validCode(request.headers.get('x-demo-code'), process.env.DEMO_ACCESS_CODE)) return json({ error: 'Incorrect access code. Ask the project owner.' }, 401);
    let body;
    try {
      const raw = await request.text();
      if (raw.length > 4096) return json({ error: 'Request too large.' }, 413);
      body = JSON.parse(raw);
    } catch { return json({ error: 'Invalid JSON.' }, 400); }
    try {
      const result = await handleAction(body, storage());
      return json(result.data, result.code);
    } catch (err) {
      // Never return AWS credential or infrastructure diagnostics to clients.
      console.error('CloudTranscode AWS request:', err?.name, err?.message);
      return json({ error: 'AWS connection failed. Ask the project owner to check Vercel logs, IAM and bucket settings.' }, 502);
    }
  }
};
