# CloudTranscode

A small BCA cloud computing project with a responsive HTML/CSS/JavaScript frontend and a Vercel Node.js API. The website accepts private MP4 uploads and connects to the **existing** Amazon S3 → Amazon SQS → EC2 + FFmpeg workflow. No new EC2 inbound ports, static AWS access keys, database, or MediaConvert required.

## What is included

- `public/`: complete frontend (drag and drop, file validation, password-protected demo, real upload progress, polling, job recovery, preview and download)
- `api/job.js`: Vercel API for signing uploads, checking output, and signing downloads
- `lib/core.js`: validated job keys and API actions
- `aws/`: ready-to-copy IAM permissions, OIDC trust template, CORS templates, optional EC2 worker and systemd service
- `test/`: dependency-free logic tests (`npm test`)
- `preview.html`: self-contained local **design preview only**. The full API is provided by Vercel after deployment.

## Workflow and resource names

```text
Browser (Vercel website)
 → Vercel API (temporary AWS role credentials / signed upload)
 → S3 input: web/<job-uuid>.mp4
 → S3 ObjectCreated notification → SQS → EC2 Python + FFmpeg
 → S3 output: processed/web/<job-uuid>.mp4
 → Vercel API checks output and signs a download / preview URL
 → Browser
```

Region: `ap-south-1` (Mumbai)
AWS account: `464868388183`
Input bucket: `video-input-bucket-team-2026`
Output bucket: `video-output-bucket-team-2026`
Queue: `video-transcoding-queue`
EC2 role: `EC2-FFmpeg-Role` (existing, unchanged)
Website role: `Vercel-CloudTranscode-Role` (new, scoped to website objects only)

The API uses an S3 presigned POST policy, limiting each upload to 100 MiB and fixing the key and content type. Keep **Block Public Access ON** and standard SSE-S3 bucket encryption. The frontend does not receive permanent AWS credentials. The site is intended for a controlled, non-commercial demonstration, not unrestricted public video uploads.

## Step 1 — Verify your AWS pipeline

In AWS CloudShell (not EC2's terminal):

```bash
export AWS_DEFAULT_REGION=ap-south-1
aws sts get-caller-identity
aws s3 ls
aws s3api get-bucket-notification-configuration --bucket video-input-bucket-team-2026
aws sqs get-queue-attributes --queue-url https://sqs.ap-south-1.amazonaws.com/464868388183/video-transcoding-queue --attribute-names All
```

Confirm both buckets and the queue exist in Mumbai. Your input bucket must have a notification for **all object create events** (`s3:ObjectCreated:*`) pointing to the queue. Suffix `.mp4`; leave prefix blank, or ensure `web/` is included. If your existing notification prefix is another folder, update it to cover website uploads. Do not add an overlapping duplicate notification.

Open EC2 → Instances → your Ubuntu instance → Connect → EC2 Instance Connect. If you already installed the persistent worker:

```bash
sudo systemctl status video-transcoder --no-pager
sudo journalctl -u video-transcoder -n 30 --no-pager
```

Ensure your role is attached and the EC2 worker writes `processed/{original key}`. For example, the input key `web/UUID.mp4` must produce `processed/web/UUID.mp4` rather than `processed/output.mp4` or `processed/UUID.mp4`. The worker from the latest project guide does this already. If so, **do not change it**. If not, see the optional replacement near the end.

## Step 2 — Deploy the project to Vercel

1. Extract the ZIP and open its `cloudtranscode` folder. Optionally double-click `preview.html` to inspect the local design.
2. Open https://github.com/new and create a **private, personal** repository named `cloudtranscode` (not an organization repository). You may add a README at creation or use the empty repository upload-files link.
3. In the repository choose **Add file → Upload files** and drag all the **contents** of the extracted folder into the repo; include the `api`, `lib`, `public`, `aws`, `test` directories and root `package.json`, `vercel.json`, etc. Do not upload actual secrets, node_modules or a ZIP as the sole repository file. Commit the files. Check `package.json`, `vercel.json`, `api/job.js` and `public/index.html` are at these exact paths relative to the repo root.
4. Sign into https://vercel.com/ with GitHub. Under your personal/Hobby account choose **Add New → Project** and import that repository. If necessary give Vercel access to this private repository.
5. Configure Project Name `cloudtranscode` (or your chosen unique project name), Framework Preset **Other**, Root Directory **repository root**, no build command, Output Directory `public`, Install Command defaults (`npm install`). Node.js 22.x is specified in `package.json`. The root `vercel.json` already describes the static frontend + API deployment.
6. Deploy. The website UI may load, but uploads will not work until completing AWS/OIDC and environment variables below. Copy the production domain in Vercel Project → Domains, e.g. `https://cloudtranscode.vercel.app` (use your real assigned domain, not this example).

## Step 3 — Enable secure AWS authentication (Vercel OIDC)

Vercel OIDC is available on the Hobby plan. It obtains temporary AWS credentials via IAM; you don't need to create AWS access keys or put credentials in GitHub.

1. Vercel → Project → Settings → Security → OpenID Connect (OIDC). Enable OIDC Federation if disabled. Use **Team issuer** mode. Record your **team slug** (from the dashboard team URL `https://vercel.com/TEAM-SLUG/...`, or its OIDC issuer shown in settings) and the **exact project name**. Do not confuse the team slug, domain and project name.
2. AWS Console → IAM → Identity providers → Add provider → OpenID Connect.
3. Provider URL: `https://oidc.vercel.com/YOUR_TEAM_SLUG` (replace `YOUR_TEAM_SLUG` with the exact slug).
4. Audience: `https://vercel.com/YOUR_TEAM_SLUG`. Verify both values and add provider. If this exact provider for your Vercel team exists, reuse it; verify the audience is configured. Do not delete other providers or change unrelated roles.
5. IAM → Roles → Create role → **Custom trust policy**. Open `aws/trust-policy.template.json`, replace **every** `YOUR_TEAM_SLUG` and `YOUR_PROJECT_NAME` with the exact values. Keep `environment:production` unchanged. Paste the entire modified JSON into the custom trust policy editor. If your AWS account ID changed, replace it in the trust ARN too. Review and create with the name `Vercel-CloudTranscode-Role`. No managed permissions are needed.
6. Open the new role → Add permissions → Create inline policy → JSON. Paste `aws/permissions.json` unchanged if you are using the two existing buckets. Save as `CloudTranscodeWebsiteAccess`.
7. Copy the new role ARN (expected `arn:aws:iam::464868388183:role/Vercel-CloudTranscode-Role`). This is not the EC2 role. The website role can write only `web/` in the input bucket and list/read only the website output prefix in the output bucket. The EC2 role keeps its existing SQS and processing permissions.

Official guide: https://vercel.com/docs/oidc/aws

## Step 4 — Configure both S3 CORS policies

Do not disable public-access blocking. CORS is not public access: it only controls whether the browser can read the response from a cross-origin request. The signed upload/download still supplies authorization.

1. S3 → `video-input-bucket-team-2026` → Permissions → Cross-origin resource sharing (CORS) → Edit.
2. Copy `aws/input-cors.template.json`. Replace `https://YOUR-PROJECT.vercel.app` with your exact production origin, e.g. `https://cloudtranscode.vercel.app` (no trailing slash). Save.
3. Repeat on `video-output-bucket-team-2026`, using `aws/output-cors.template.json` and the same production origin. The output rule allows video preview `GET` and `HEAD` requests.
4. If a bucket already has CORS rules used by other applications, append the supplied rule to the existing JSON array rather than deleting those rules. If you add a custom domain later, include the new HTTPS origin in both rules. Do not use `*` for AllowedOrigins.

## Step 5 — Set the API environment variables

Open Vercel Project → Settings → Environment Variables. Add the following to **Production**. If a role or bucket name changed, use the exact new value.

| Variable | Value |
|---|---|
| `AWS_ROLE_ARN` | `arn:aws:iam::464868388183:role/Vercel-CloudTranscode-Role` |
| `AWS_S3_REGION` | `ap-south-1` |
| `INPUT_BUCKET` | `video-input-bucket-team-2026` |
| `OUTPUT_BUCKET` | `video-output-bucket-team-2026` |
| `DEMO_ACCESS_CODE` | A private, long random secret you create |

Generate a secret in CloudShell:

```bash
openssl rand -hex 24
```

Paste the generated secret into `DEMO_ACCESS_CODE` and save it somewhere private. Do not commit it in GitHub, store it in JavaScript, send it in screenshots, or publish it. Enter that value in the website access-code field to use the demo. Make the access code at least 16 characters; the hex output above is 48 characters. Use production only because the OIDC role trust explicitly restricts production deployments. Use the stable production URL, not a preview deployment URL. Redeploy the project (Deployments → latest production deployment → Redeploy) after saving variables.

No `AWS_ACCESS_KEY_ID` or `AWS_SECRET_ACCESS_KEY` is needed. Do not change the EC2 security group or expose its IP address to Vercel. The frontend connects **indirectly** through S3/SQS.

## Step 6 — Test the website

1. Start the EC2 instance if stopped. If not already running the service: `sudo systemctl start video-transcoder`. In EC2's terminal open `sudo journalctl -u video-transcoder -f`.
2. Open the Vercel **production domain**. Choose a real short MP4 (10–30 seconds is ideal) and enter the demo access code. Click **Start transcoding**.
3. Verify upload progress appears, then the page says **Queued / processing**. The browser polls for the output every 10 seconds, stopping after 15 minutes. You can manually recheck. It never invents a transcoding percentage.
4. EC2 logs should show the source `web/<UUID>.mp4`, transcoding, `SUCCESS: processed/web/<UUID>.mp4`, then `Job completed!`.
5. In AWS CloudShell, verify the files:

```bash
aws s3 ls s3://video-input-bucket-team-2026/web/ --region ap-south-1
aws s3 ls s3://video-output-bucket-team-2026/processed/web/ --region ap-south-1
```

6. The website should display **Completed**, a playable video (when the uploaded file and output are valid), and a Download button. Click Download to get a fresh signed link. The output height is 720 pixels, H.264/AAC MP4. An input that is smaller than 720p may be upscaled. Job ID recovery works with the access code even after you reload the page. Clear view only clears the browser's tracking, not the job or AWS objects.

## Optional — Replace your EC2 worker if it uses the wrong output key

Only do this if Step 1 reveals your original worker doesn't preserve source keys, or if you need to reinstall the worker. The included `aws/video_worker.py` uses the exact resource names above and standard Python 3 plus FFmpeg and AWS CLI. It limits FFmpeg's input to MP4/MOV and restricts network protocols. It keeps failed messages in SQS for retry. An existing worker must be stopped before replacement; wait for running conversions to finish.

In AWS CloudShell, use Actions → Upload file and upload the two files `video_worker.py` and `video-transcoder.service` from the ZIP's aws folder. If your upload landed in a different directory, `cd` to that directory first. In CloudShell:

```bash
aws s3 cp video_worker.py s3://video-input-bucket-team-2026/setup/video_worker.py --region ap-south-1
aws s3 cp video-transcoder.service s3://video-input-bucket-team-2026/setup/video-transcoder.service --region ap-south-1
```

These keys do not match `.mp4`, so they will not trigger your video event notification. In the EC2 browser terminal (Ubuntu), stop any manually running worker with Ctrl+C in its terminal. Install dependencies `sudo apt update` and `sudo apt install -y ffmpeg python3` if needed, and ensure `aws --version` works. Then:

```bash
sudo systemctl stop video-transcoder 2>/dev/null || true
mkdir -p ~/video-transcoder
cd ~/video-transcoder
if [ -f video_worker.py ]; then cp video_worker.py video_worker.py.backup; fi
aws s3 cp s3://video-input-bucket-team-2026/setup/video_worker.py video_worker.py --region ap-south-1
aws s3 cp s3://video-input-bucket-team-2026/setup/video-transcoder.service video-transcoder.service --region ap-south-1
python3 -m py_compile video_worker.py
sudo cp video-transcoder.service /etc/systemd/system/video-transcoder.service
sudo systemctl daemon-reload
sudo systemctl enable --now video-transcoder
sudo systemctl status video-transcoder --no-pager
sudo journalctl -u video-transcoder -f
```

Once verified, delete the two temporary setup objects using CloudShell:

```bash
aws s3 rm s3://video-input-bucket-team-2026/setup/video_worker.py --region ap-south-1
aws s3 rm s3://video-input-bucket-team-2026/setup/video-transcoder.service --region ap-south-1
```

## Troubleshooting

| Symptom | Check |
|---|---|
| API 503 | `DEMO_ACCESS_CODE` configured in Production (16+ characters); redeploy. |
| API 401 | Enter the exact demo code. |
| API 502 | Inspect Vercel runtime function logs. Check OIDC team issuer, audience, project name, role ARN, production deployment, attached inline policy. |
| S3 rejects upload or browser reports connection/CORS failure | Exact production origin in input CORS, private bucket permissions, correct bucket region, upload under 100 MiB and unexpired signed form. |
| Upload successful but no new job | Check S3 ObjectCreated notification, prefix includes `web/`, suffix `.mp4`, SQS policy permits source bucket, EC2 instance running, worker logs. Do not consume/delete production messages manually to test the queue. |
| Worker fails on FFmpeg | Use a known valid, short MP4. Failed jobs stay in queue for retry until retention or DLQ. |
| Output exists but website still waiting | Key must equal `processed/web/<same UUID>.mp4`, not a fixed filename. Check `s3:ListBucket` prefix permission. |
| Preview/download link expired | Refresh preview or click Download again for a newly signed URL. |
| Local preview doesn't upload | It intentionally has no local API. Deploy the whole project. |

## Usage limits and safety

Vercel Hobby hosting is free within its usage limits for personal, non-commercial projects. Your AWS resources still consume applicable free-plan credits/usage; EC2 must be running to process, and storage and download requests also consume resources. Stop EC2 when not demonstrating and when jobs finish, retain only needed files, review Billing, and keep the access code private. Add scoped lifecycle rules to expire test objects as desired (after giving yourself enough time to download). Protect a real public deployment with per-user authentication, rate and quota limits, restricted signed upload issuance, user ownership/authorization, durable job status, DLQ and isolation/sandboxing of untrusted FFmpeg workloads. Repeated uploads or replay of a signed form are possible while its URL is valid. There is no public signup, exact transcode percentage, or job cancellation in this demo. Missing output does not prove a job has started or failed. Vercel and the EC2 worker may be fine while a bad video remains queued. A UUID is not a substitute for per-user access control; the shared demo access code grants access to jobs whose IDs are known. Use it only with trusted testers. Never upload sensitive videos to the demo. No deployment or AWS changes have been made by the supplied files alone.

## Testing locally

Run `npm test` from the project root (Node.js 22+). Logic tests require no third-party packages. To inspect the static UI, use `preview.html` or `python3 -m http.server 8080 --directory public` and open `http://localhost:8080`. The static preview does not have an API. To exercise live AWS flows, follow the production deployment steps above. The exact production credentials must be issued via OIDC (the template intentionally excludes local development and previews).

## References

- Vercel private OIDC roles: https://vercel.com/docs/oidc/aws
- Vercel Node.js Functions: https://vercel.com/docs/functions/runtimes/node-js
- S3 presigned URLs: https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html
- S3 POST policy: https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-HTTPPOSTConstructPolicy.html
- S3 CORS: https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html
- AWS Free Tier: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier.html
