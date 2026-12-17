# CloudTranscode — Serverless Video Transcoder

A BCA cloud computing project that converts short MP4 videos to a selected resolution using an event-driven AWS pipeline. The web application is built with HTML, CSS and JavaScript and hosted on Vercel.

**Live demonstration:** https://cloudtranscode.vercel.app/  
**Source repository:** https://github.com/amanimam295/cloudetranscode

The demo requires an access code from the project owner. Do not publish or commit the code.

## Features

- Direct private S3 upload (MP4, up to 100 MiB).
- Selectable output height: 240p, 360p, 480p, 720p (default), or 1080p.
- Upscaling and downscaling with Lanczos filtering and gentle sharpening.
- H.264 video / AAC audio, CRF 18, original aspect ratio preserved.
- Upload progress, asynchronous job tracking, job recovery, actual output dimensions, video preview and download.
- IAM-scoped access and Vercel OIDC temporary credentials; no static AWS keys in the application.

## Architecture

```mermaid
flowchart TD
    U[Browser] -->|Request signed upload| V[Vercel API]
    V -->|Presigned POST| U
    U -->|MP4 and signed target height| I[Private S3 input bucket]
    I -->|ObjectCreated event| Q[Amazon SQS]
    Q --> L[AWS Lambda + FFmpeg layer]
    L -->|Processed MP4| O[Private S3 output bucket]
    U -->|Poll status / request download| V
    V -->|List / HEAD / sign GET| O
    V -->|Signed output link| U
    L --> C[CloudWatch Logs]
    IAM[AWS IAM / STS] -.-> V
    IAM -.-> L
```

The five principal AWS services are S3, SQS, Lambda, IAM and CloudWatch. STS provides temporary credentials. EC2 was used only in an earlier prototype; it is not required in the final architecture. MediaConvert and SNS were not implemented. This version produces **one chosen resolution per upload**, rather than five outputs from one job.

## Resolution options

| Target | Typical 16:9 dimensions | Use |
|---|---|---|
| 240p | 426 × 240 | Low resolution |
| 360p | 640 × 360 | Standard resolution |
| 480p | 854 × 480 | SD |
| 720p | 1280 × 720 | HD |
| 1080p | 1920 × 1080 | Full HD |

Actual width depends on source aspect ratio. Upscaling increases pixel dimensions but does not restore missing detail. Output file size is not guaranteed to decrease.

## Repository structure

```text
api/job.js              Vercel serverless API
lib/core.js             Validation, signed form options and job logic
public/index.html       Frontend markup
public/styles.css       Responsive styling
public/app.js           Upload, selection, polling, preview and download
aws/lambda_function.py  Python Lambda worker
aws/*.json              IAM, SQS and CORS configuration templates
test/                   Node.js tests with mocked storage
docs/DEPLOYMENT.md      Complete AWS + Vercel setup
.env.example            Environment variable names (placeholders only)
vercel.json             Vercel deployment configuration
package.json            Node.js dependencies and scripts
```

## Run locally

Requires Node.js 22 and npm.

```bash
git clone https://github.com/amanimam295/cloudetranscode.git
cd cloudetranscode
npm install
npm test
npm run dev
```

The local frontend can be viewed through Vercel dev. Full uploads require configured AWS resources and supported Vercel OIDC authentication; a role restricted to production will reject development or preview OIDC tokens. Do not loosen production trust merely to run local tests. The tests use mocked storage and do not require AWS credentials.

## Deploy your own instance

Follow [the deployment guide](docs/DEPLOYMENT.md) to configure the two S3 buckets, SQS queue, Lambda role and FFmpeg layer, then connect Vercel. Copy the variable names from [.env.example](.env.example) into Vercel's production environment variables and supply your own values.

This release's Lambda source reads INPUT_BUCKET and OUTPUT_BUCKET from its environment. Set those variables when deploying this version. No deployment is performed by cloning the repository.

## Validation

Previous live AWS tests confirmed:
- 720p → 360p: 640 × 360
- 720p → 1080p: 1920 × 1080

The application test suite covers input validation, resolution allowlisting, signed metadata, job IDs, status, download filenames and the mocked frontend flow. Run `npm test` to reproduce the application tests.

## Limits and responsible use

This is an academic demo for short clips, not a production media platform. The configured Lambda has 2048 MB memory, 2048 MB temporary storage and a 300-second timeout; FFmpeg has a shorter per-invocation timeout. Long or complex videos may time out. SQS delivery can repeat; output existence is not an exact job status. A shared demo code is not per-user authentication, and UUIDs are not authorization. Do not upload confidential media. Add user-level authorization, rate limits, lifecycle rules, a dead-letter queue and durable job state before public production use. AWS and Vercel usage can incur charges.

## References

- AWS Lambda with SQS: https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html
- AWS S3 event notifications: https://docs.aws.amazon.com/AmazonS3/latest/userguide/EventNotifications.html
- Vercel OIDC with AWS: https://vercel.com/docs/oidc/aws
- FFmpeg filters: https://ffmpeg.org/ffmpeg-filters.html
- FFmpeg encoding: https://ffmpeg.org/ffmpeg-codecs.html

Academic project source. No license is asserted here; third-party software remains subject to its own licenses.
