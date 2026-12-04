const $ = id => document.getElementById(id);
const maxBytes = 100 * 1024 * 1024;
const supportedHeights = [240, 360, 480, 720, 1080];
const validHeight = height => supportedHeights.includes(height);
const selectedHeight = () => validHeight(Number($('target-height').value)) ? Number($('target-height').value) : 720;
const jobHeight = () => validHeight(job?.targetHeight) ? job.targetHeight : null;
const targetLabel = () => jobHeight() ? `Target ${jobHeight()}p` : job ? 'Checking target' : `Target ${selectedHeight()}p`;
function showSelectedHeight() { $('hero-target').textContent = String(selectedHeight()); $('selected-resolution').textContent = `${selectedHeight()}p`; if (!job) $('output-resolution-chip').textContent = targetLabel(); }
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const storageKey = 'cloudtranscode:last-job:v1';
const pollInterval = 10000;
const pollLimit = 15 * 60 * 1000;
let file = null, job = null, phase = 'idle', busy = false, checkBusy = false, polling = null, pollUntil = 0, version = 0;
let outputBytes = null, outputDimensions = null;
const fmt = bytes => typeof bytes !== 'number' ? '' : bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${(bytes / 1024).toFixed(1)} KiB`;
const accessCode = () => $('access-code').value.trim();
function notice(message, type = 'error') { $('notice').textContent = message; $('notice').classList.toggle('info', type === 'info'); $('notice').hidden = !message; }
function save() { try { if (job) localStorage.setItem(storageKey, JSON.stringify(job)); else localStorage.removeItem(storageKey); } catch {} }
function setBusy(value) { busy = value; $('start').disabled = value || checkBusy; $('file-input').disabled = value; $('target-height').disabled = value || checkBusy; $('dropzone').setAttribute('aria-disabled', String(value)); $('remove-file').disabled = value; $('forget-job').disabled = value || checkBusy; $('recover-button').disabled = value || checkBusy; $('check-status').disabled = value || checkBusy; }
function clearPreview() { outputBytes = null; outputDimensions = null; $('output-resolution-chip').textContent = targetLabel(); $('output-size').textContent = ''; $('video-preview').pause(); $('video-preview').removeAttribute('src'); $('video-preview').load(); $('output-ready').hidden = true; $('output-empty').hidden = false; }
function selectFile(candidate) {
  if (busy) return;
  notice('');
  if (!candidate) return;
  if (!/\.mp4$/i.test(candidate.name) || candidate.size < 1 || candidate.size > maxBytes) { clearFile(); notice('Choose a non-empty MP4 file no larger than 100 MiB.'); return; }
  file = candidate; $('file-name').textContent = file.name; $('file-size').textContent = fmt(file.size); $('selected-file').hidden = false;
}
function clearFile() { file = null; $('file-input').value = ''; $('selected-file').hidden = true; }
function stopPolling() { if (polling) clearTimeout(polling); polling = null; pollUntil = 0; }
function setPhase(next, description, percent = null) {
  phase = next;
  const bad = next === 'error'; const ready = next === 'completed';
  const names = { idle: 'Idle', preparing: 'Preparing', uploading: 'Uploading', waiting: 'Queued / processing', completed: 'Completed', error: 'Attention', paused: 'Tracking paused' };
  $('job-badge').textContent = names[next] || next;
  $('job-badge').className = `status-badge ${ready ? 'completed' : bad ? 'error' : next === 'idle' ? '' : 'working'}`;
  $('job-empty').hidden = !!job; $('job-info').hidden = !job;
  if (!job) return;
  $('job-id').textContent = job.id; $('job-filename').textContent = job.name || 'Recovered video'; $('job-target').textContent = jobHeight() ? `Requested resolution: ${jobHeight()}p` : 'Requested resolution: checking…'; if (!outputDimensions) $('output-resolution-chip').textContent = targetLabel();
  $('progress-label').textContent = next === 'uploading' ? 'Uploading to S3' : ready ? 'Output available' : next === 'preparing' ? 'Preparing secure upload' : job.uploaded ? 'Upload complete' : 'Upload not confirmed';
  $('upload-progress').value = ready || job.uploaded ? 100 : percent ?? 0;
  $('progress-number').textContent = next === 'uploading' && percent !== null ? `${percent}%` : ready || job.uploaded ? '100%' : '—';
  $('stage-upload').className = ready || job.uploaded ? 'done' : next === 'uploading' ? 'active' : '';
  $('stage-wait').className = ready ? 'done' : job.uploaded && !bad ? 'active' : '';
  $('stage-complete').className = ready ? 'done' : '';
  $('job-description').textContent = description || '';
}
async function callApi(body) {
  const code = accessCode(); if (!code) throw new Error('Enter the demo access code first.');
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 25000);
  let response;
  try { response = await fetch('/api/job', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Demo-Code': code }, body: JSON.stringify(body), signal: controller.signal }); }
  catch { throw new Error('Could not reach the website API. Check your internet connection and Vercel deployment.'); }
  finally { clearTimeout(timer); }
  let data;
  try { data = await response.json(); } catch { throw new Error('The API is not responding. Deploy the full project (not just the public folder) to Vercel.'); }
  if (!response.ok) throw new Error(data.error || `API error (${response.status})`);
  return data;
}
function uploadToS3(form, selected, token) {
  return new Promise((resolve, reject) => {
    const body = new FormData();
    for (const [key, value] of Object.entries(form.fields)) body.append(key, value);
    body.append('file', selected); // S3 requires the file as the final form field.
    const xhr = new XMLHttpRequest(); xhr.open('POST', form.url); xhr.timeout = 10 * 60 * 1000;
    xhr.upload.onprogress = event => { if (token === version && event.lengthComputable) setPhase('uploading', 'Sending video directly to Amazon S3…', Math.min(100, Math.round(event.loaded / event.total * 100))); };
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`S3 rejected the upload (${xhr.status}). Check the input bucket permissions and CORS.`));
    xhr.onerror = () => reject(new Error('Upload connection failed. Check S3 CORS and your connection. The upload may not have completed.'));
    xhr.ontimeout = () => reject(new Error('The upload timed out. Try a smaller video.'));
    xhr.send(body);
  });
}
function renderOutputInfo() {
  const resolution = outputDimensions ? `${outputDimensions.width} × ${outputDimensions.height}` : 'Reading resolution…';
  $('output-size').textContent = [`MP4 · ${resolution}`, outputBytes == null ? '' : fmt(outputBytes)].filter(Boolean).join(' · ');
  const target = jobHeight();
  $('output-resolution-chip').textContent = outputDimensions ? (target && outputDimensions.height === target ? `${target}p verified` : `${outputDimensions.height}p`) : targetLabel();
  if (outputDimensions) $('job-description').textContent = target && outputDimensions.height === target
    ? `Output verified: ${resolution} pixels. Your video has been transcoded to ${target}p.`
    : target ? `Output resolution is ${resolution} pixels. The target height was ${target} pixels.` : `Output resolution: ${resolution} pixels.`;
}
function setReady(data, updatePreview = true) {
  stopPolling(); job.uploaded = true; job.targetHeight = validHeight(data.targetHeight) ? data.targetHeight : (jobHeight() || 720); save(); setPhase('completed', 'Your processed video is available. Checking its resolution…');
  $('output-empty').hidden = true; $('output-ready').hidden = false;
  outputBytes = data.size ?? null;
  if (updatePreview) { outputDimensions = null; $('video-preview').src = data.previewUrl; $('video-preview').load(); }
  renderOutputInfo();
}
function schedule() {
  if (polling) clearTimeout(polling);
  if (Date.now() >= pollUntil) { stopPolling(); setPhase('paused', 'Automatic checks paused after 15 minutes. The AWS job may still be running; use Check status.'); return; }
  polling = setTimeout(() => checkStatus(true), pollInterval);
}
async function checkStatus(automatic = false, refresh = false) {
  if (!job || busy || checkBusy) return;
  if (!accessCode()) { if (automatic) stopPolling(); notice('Enter your demo access code to check the job.'); return; }
  const token = version; const currentId = job.id; checkBusy = true; setBusy(busy); $('refresh-preview').disabled = true; notice('');
  try {
    const data = await callApi({ action: 'status', jobId: currentId }); if (token !== version) return;
    if (data.status === 'completed') setReady(data, refresh || phase !== 'completed' || $('output-ready').hidden);
    else { clearPreview(); setPhase('waiting', job.uploaded ? 'Upload accepted. Your job may be queued or processing. Waiting for the transcoded S3 output…' : 'No output yet. This job may still be processing, may not have uploaded, or may not exist.'); if (!pollUntil) pollUntil = Date.now() + pollLimit; schedule(); }
  } catch (err) { if (token === version) { stopPolling(); notice(err.message); if (phase !== 'completed') setPhase('paused', 'Status check paused. Resolve the issue and try again.'); } }
  finally { checkBusy = false; setBusy(busy); $('refresh-preview').disabled = false; }
}
async function start() {
  if (busy || checkBusy) return;
  notice('');
  if (!file) { notice('Choose an MP4 video first.'); return; }
  if (!accessCode()) { notice('Enter your demo access code.'); $('access-code').focus(); return; }
  if (job && ['waiting', 'paused', 'error'].includes(phase) && !confirm('Track a new job? Your previous AWS job will not be cancelled. Copy its ID first if you want to recover it.')) return;
  stopPolling(); version++; const token = version; const selected = file; const targetHeight = selectedHeight(); setBusy(true); clearPreview();
  $('job-badge').textContent = 'Preparing'; $('job-badge').className = 'status-badge working';
  let created = false, success = false;
  try {
    const result = await callApi({ action: 'upload', name: selected.name, size: selected.size, targetHeight });
    if (!idPattern.test(result.jobId) || !result.form?.url || !result.form?.fields) throw new Error('Invalid upload response.');
    job = { id: result.jobId, name: selected.name, size: selected.size, targetHeight: validHeight(result.targetHeight) ? result.targetHeight : targetHeight, uploaded: false, createdAt: Date.now() }; created = true; save();
    setPhase('uploading', 'Sending your video directly to S3…', 0);
    await uploadToS3(result.form, selected, token);
    job.uploaded = true; save(); success = true; clearFile();
    setPhase('waiting', `Upload accepted. Waiting for the ${jobHeight()}p output…`);
  } catch (err) {
    notice(err.message);
    if (created) setPhase('error', 'Upload is not confirmed. Check status or select a file and retry.');
    else setPhase(job ? phase : 'idle', 'Check status to resume tracking the previous job.');
  } finally { setBusy(false); }
  if (success) { pollUntil = Date.now() + pollLimit; await checkStatus(); }
}
function recover(id) {
  if (busy || checkBusy) return; if (!idPattern.test(id)) { notice('Paste a valid job UUID.'); return; }
  if (!accessCode()) { notice('Enter your demo access code first.'); $('access-code').focus(); return; }
  stopPolling(); version++; clearPreview(); job = { id, name: 'Recovered video', uploaded: false, createdAt: Date.now() }; save(); setPhase('paused', 'Checking whether the output is available.'); checkStatus();
}
$('target-height').addEventListener('change', showSelectedHeight);
showSelectedHeight();
$('file-input').addEventListener('change', e => selectFile(e.target.files[0]));
$('dropzone').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === $('dropzone')) { e.preventDefault(); if (!busy) $('file-input').click(); } });
for (const name of ['dragenter','dragover']) $('dropzone').addEventListener(name, e => { e.preventDefault(); if (!busy) $('dropzone').classList.add('dragover'); });
for (const name of ['dragleave','drop']) $('dropzone').addEventListener(name, e => { e.preventDefault(); $('dropzone').classList.remove('dragover'); });
$('dropzone').addEventListener('drop', e => selectFile(e.dataTransfer.files[0]));
$('remove-file').addEventListener('click', clearFile);
$('toggle-code').addEventListener('click', () => { const showing = $('access-code').type === 'text'; $('access-code').type = showing ? 'password' : 'text'; $('toggle-code').setAttribute('aria-label', showing ? 'Show access code' : 'Hide access code'); });
$('start').addEventListener('click', start);
$('check-status').addEventListener('click', () => checkStatus());
$('refresh-preview').addEventListener('click', () => checkStatus(false, true));
$('recover-button').addEventListener('click', () => recover($('recover-id').value.trim()));
$('recover-id').addEventListener('keydown', e => { if (e.key === 'Enter') recover(e.target.value.trim()); });
$('forget-job').addEventListener('click', () => { if (busy || checkBusy || !confirm('Clear the local view? This does not cancel or delete AWS jobs.')) return; stopPolling(); version++; job = null; save(); clearPreview(); setPhase('idle'); notice(''); });
$('copy-job').addEventListener('click', async () => { if (!job) return; try { await navigator.clipboard.writeText(job.id); $('copy-job').textContent = 'Copied'; setTimeout(() => $('copy-job').textContent = 'Copy ID', 1500); } catch { notice(`Copy your job ID: ${job.id}`, 'info'); } });
$('video-preview').addEventListener('loadedmetadata', () => {
  if ($('output-ready').hidden) return;
  const preview = $('video-preview');
  if (preview.videoWidth > 0 && preview.videoHeight > 0) {
    outputDimensions = { width: preview.videoWidth, height: preview.videoHeight };
    renderOutputInfo();
  }
});
$('video-preview').addEventListener('error', () => {
  if (!$('output-ready').hidden) {
    outputDimensions = null; $('output-resolution-chip').textContent = targetLabel();
    $('output-size').textContent = ['MP4 · Resolution unavailable', outputBytes == null ? '' : fmt(outputBytes)].filter(Boolean).join(' · ');
    $('job-description').textContent = 'Your processed video is available, but its preview resolution could not be read.';
    notice('Video preview failed or expired. Try Refresh preview, or download the file.', 'info');
  }
});
$('download').addEventListener('click', async () => { if (!job) return; $('download').disabled = true; try { const data = await callApi({ action: 'download', jobId: job.id, name: job.name }); if (data.status !== 'completed') throw new Error('Output is not available yet.'); window.location.assign(data.url); } catch (err) { notice(err.message); } finally { $('download').disabled = false; } });
try { const saved = JSON.parse(localStorage.getItem(storageKey) || 'null'); if (saved && idPattern.test(saved.id)) { job = saved; setPhase('paused', 'Saved job recovered. Enter the access code and click Check status.'); } } catch {}
if (location.protocol === 'file:') notice('For a working API, deploy the full project to Vercel. This local page is only a design preview.', 'info');
