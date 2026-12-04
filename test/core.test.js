import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BYTES, validCode, validateUpload, validJob, inputKey, outputKey, downloadName, handleAction, uploadFormOptions, SUPPORTED_HEIGHTS } from '../lib/core.js';
const id = 'c07cf24c-931e-4e8e-8e42-730c553cfd22';
const out = `processed/web/${id}.mp4`;
const fakeStorage = {
  createUpload: async (key, height) => ({ url:'https://example.test', fields:{ key, 'x-amz-meta-target-height': String(height) } }),
  findOutput: async key => key === out ? { Key: key, Size: 512 } : null,
  signOutput: async (key, name) => `https://example.test/${key}?filename=${name || ''}`
};

test('access code requires long configured secret and matches exactly', () => {
  assert.equal(validCode('0123456789abcdef','0123456789abcdef'),true);
  assert.equal(validCode('bad','0123456789abcdef'),false);
  assert.equal(validCode('short','short'),false);
  assert.equal(validCode(undefined,'0123456789abcdef'),false);
});
test('upload validates name, extension and size boundaries', () => {
  assert.equal(validateUpload('clip.MP4',MAX_BYTES),null);
  assert.ok(validateUpload('clip.mov',5));
  assert.ok(validateUpload('clip.mp4',MAX_BYTES+1));
  assert.ok(validateUpload('clip.mp4',0));
  assert.ok(validateUpload('clip.mp4','100'));
});
test('job IDs cannot access arbitrary S3 keys', () => {
  assert.equal(inputKey(id),`web/${id}.mp4`);
  assert.equal(outputKey(id),out);
  assert.equal(validJob('../../secret'),false);
  assert.throws(()=>inputKey('../x'));
});
test('download name removes control characters and path punctuation', () => {
  assert.equal(downloadName('clip.mp4'),'clip-720p.mp4');
  assert.match(downloadName('test\r\n"/clip.mp4'), /^[a-zA-Z0-9_-]+\.mp4$/);
});
test('upload returns S3 form for exact generated key', async () => {
  const result = await handleAction({action:'upload',name:'a.mp4',size:10},fakeStorage,()=>id);
  assert.equal(result.code,200); assert.equal(result.data.jobId,id); assert.equal(result.data.form.fields.key,inputKey(id));
});
test('reject invalid action, IDs and upload', async () => {
  assert.equal((await handleAction({action:'upload',name:'a.mov',size:10},fakeStorage)).code,400);
  assert.equal((await handleAction({action:'status',jobId:'../../a'},fakeStorage)).code,400);
  assert.equal((await handleAction({action:'delete'},fakeStorage)).code,400);
});
test('status accurately distinguishes output missing from present', async () => {
  const ready = await handleAction({action:'status',jobId:id},fakeStorage);
  assert.equal(ready.data.status,'completed'); assert.equal(ready.data.size,512); assert.ok(ready.data.previewUrl.includes(out));
  const waiting = await handleAction({action:'status',jobId:'c07cf24c-931e-4e8e-8e42-730c553cfd33'},fakeStorage);
  assert.equal(waiting.data.status,'waiting'); assert.equal(waiting.data.previewUrl,undefined);
});
test('download signs only existing output', async () => {
  const result = await handleAction({action:'download',jobId:id,name:'my clip.mp4'},fakeStorage);
  assert.ok(result.data.url.endsWith('my-clip-720p.mp4'));
  const missing = await handleAction({action:'download',jobId:'c07cf24c-931e-4e8e-8e42-730c553cfd33'},fakeStorage);
  assert.equal(missing.data.status,'waiting'); assert.equal(missing.data.url,undefined);
});


test('all supported resolutions are signed into S3 forms; invalid targets rejected', async () => {
  for (const height of SUPPORTED_HEIGHTS) {
    const result = await handleAction({action:'upload',name:'a.mp4',size:10,targetHeight:height},fakeStorage,()=>id);
    assert.equal(result.code,200); assert.equal(result.data.targetHeight,height);
    assert.equal(result.data.form.fields['x-amz-meta-target-height'],String(height));
    const options = uploadFormOptions(height);
    assert.equal(options.Fields['x-amz-meta-target-height'],String(height));
    assert.ok(options.Conditions.some(c=>c['x-amz-meta-target-height']===String(height)));
  }
  for (const height of [0, 2160, 721, '1080', null, {}]) assert.equal((await handleAction({action:'upload',name:'a.mp4',size:10,targetHeight:height},fakeStorage)).code,400);
  assert.equal((await handleAction({action:'upload',name:'a.mp4',size:10},fakeStorage,()=>id)).data.targetHeight,720);
});
test('stored resolution drives status and download file names; legacy defaults to 720p', async ()=>{
  for (const height of SUPPORTED_HEIGHTS) {
    const storage={...fakeStorage,findOutput:async()=>({Key:out,Size:512,Metadata:{'target-height':String(height)}})};
    const status=await handleAction({action:'status',jobId:id},storage);
    assert.equal(status.data.targetHeight,height);
    const download=await handleAction({action:'download',jobId:id,name:'clip.mp4'},storage);
    assert.ok(download.data.url.endsWith('clip-'+height+'p.mp4'));
  }
  assert.equal((await handleAction({action:'status',jobId:id},fakeStorage)).data.targetHeight,720);
});
