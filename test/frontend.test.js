import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const jid = 'c07cf24c-931e-4e8e-8e42-730c553cfd22';

function harness() {
  const elements = new Map();
  for (const [, id] of html.matchAll(/\sid="([^"]+)"/g)) {
    assert.ok(!elements.has(id), 'duplicate HTML ID: ' + id);
    elements.set(id, { id, hidden: html.includes('id="' + id + '" hidden'), value: id === 'target-height' ? '720' : '', textContent: '', disabled: false,
      type: id === 'access-code' ? 'password' : '', events: {}, classList: { toggle(){},add(){},remove(){} },
      addEventListener(name, fn) {this.events[name] = fn;},
      setAttribute(){}, removeAttribute(){}, pause(){}, load(){}, focus(){}, click(){ return this.events.click?.(); }
    });
  }
  const calls = [], persisted = new Map(), assigned = [];
  let checks = 0, target = 720;
  class XHR {
    upload = {};
    open(method, url) { assert.equal(method, 'POST'); assert.equal(url, 'https://mock.test/upload'); }
    send(form) {
      assert.equal(form.get('key'), 'web/'+jid+'.mp4');
      assert.equal(form.get('x-amz-meta-target-height'),String(target));
      assert.equal(form.get('file').name, 'clip.mp4');
      this.upload.onprogress({lengthComputable:true,loaded:1,total:2});
      this.status=201; this.onload();
    }
  }
  const context = vm.createContext({
    document: { getElementById(id) { assert.ok(elements.has(id), 'missing HTML ID '+id); return elements.get(id); }},
    localStorage: { setItem:(k,v)=>persisted.set(k,v),getItem:k=>persisted.get(k),removeItem:k=>persisted.delete(k) },
    location:{ protocol:'https:' }, window:{location:{assign:url=>assigned.push(url)}},
    confirm:()=>true, fetch: async (url, opts) => {
      assert.equal(url,'/api/job'); assert.equal(opts.headers['X-Demo-Code'],'secret-demo-code-12345');
      const data = JSON.parse(opts.body); calls.push(data.action);
      if(data.action==='upload') { target=data.targetHeight; return {ok:true,json:async()=>({jobId:jid,targetHeight:target,form:{url:'https://mock.test/upload',fields:{key:'web/'+jid+'.mp4','x-amz-meta-target-height':String(target)}}})}; }
      if(data.action==='download') return {ok:true,json:async()=>({status:'completed',url:'https://mock.test/download'})};
      return {ok:true,json:async()=> (++checks===1 ? {status:'waiting'} : {status:'completed',previewUrl:'https://mock.test/preview',size:1024,targetHeight:target})};
    },
    setTimeout:()=>1, clearTimeout:()=>{}, FormData, XMLHttpRequest:XHR, AbortController, navigator:{}, console
  });
  vm.runInContext(source,context);
  return {get:id=>elements.get(id),calls,persisted,assigned};
}

test('frontend upload validation, mocked S3 transfer, status, preview and download flow', async () => {
  const { get, calls, persisted, assigned } = harness();
  await get('start').click();
  assert.match(get('notice').textContent,/Choose an MP4/);
  get('file-input').events.change({target:{files:[new File(['abc'],'bad.txt')]}});
  assert.match(get('notice').textContent,/non-empty MP4/);
  get('file-input').events.change({target:{files:[new File(['abc'],'clip.mp4',{type:'video/mp4'})]}});
  assert.equal(get('file-name').textContent,'clip.mp4');
  get('access-code').value='secret-demo-code-12345';
  await get('start').click();
  assert.equal(get('job-badge').textContent,'Queued / processing');
  assert.equal(get('job-id').textContent,jid);
  await get('check-status').click();
  assert.equal(get('job-badge').textContent,'Completed');
  assert.equal(get('output-ready').hidden,false);
  assert.equal(get('video-preview').src,'https://mock.test/preview');
  assert.match(get('output-size').textContent,/Reading resolution/);
  assert.equal(get('output-resolution-chip').textContent,'Target 720p');
  get('video-preview').videoWidth = 1280;
  get('video-preview').videoHeight = 720;
  get('video-preview').events.loadedmetadata();
  assert.match(get('output-size').textContent,/1280 × 720/);
  assert.equal(get('output-resolution-chip').textContent,'720p verified');
  assert.match(get('job-description').textContent,/verified/);
  get('video-preview').videoWidth = 960;
  get('video-preview').videoHeight = 540;
  get('video-preview').events.loadedmetadata();
  assert.equal(get('output-resolution-chip').textContent,'540p');
  assert.match(get('job-description').textContent,/target height was 720/);
  await get('download').click();
  assert.deepEqual(assigned,['https://mock.test/download']);
  assert.deepEqual(calls,['upload','status','status','download']);
  assert.ok([...persisted.values()].every(v=>!v.includes('secret-demo-code')));
});

test('serverless architecture is visible and the frontend does not infer a compute state', () => {
  for (const service of ['Amazon S3', 'Amazon SQS', 'AWS Lambda', 'AWS IAM', 'CloudWatch']) assert.ok(html.includes(service), service);
  assert.doesNotMatch(html, /Amazon EC2|EC2 and FFmpeg/);
  assert.doesNotMatch(source, /SQS \/ EC2/);
  assert.match(html, /progress bar measures upload, not transcoding/);
});


test('changing selector updates requested job and verifies 1080p output', async ()=>{
  const {get}=harness();
  get('target-height').value='1080'; get('target-height').events.change();
  assert.equal(get('hero-target').textContent,'1080'); assert.equal(get('selected-resolution').textContent,'1080p');
  get('file-input').events.change({target:{files:[new File(['abc'],'clip.mp4',{type:'video/mp4'})]}});
  get('access-code').value='secret-demo-code-12345';
  await get('start').click(); assert.match(get('job-target').textContent,/1080p/);
  await get('check-status').click(); assert.equal(get('output-resolution-chip').textContent,'Target 1080p');
  get('video-preview').videoWidth=1920; get('video-preview').videoHeight=1080;
  get('video-preview').events.loadedmetadata(); assert.equal(get('output-resolution-chip').textContent,'1080p verified');
  get('target-height').value='360'; get('target-height').events.change(); 
  assert.equal(get('output-resolution-chip').textContent,'1080p verified');
});
