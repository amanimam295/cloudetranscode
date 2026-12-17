# Deploy CloudTranscode

This guide is for a **new deployment**. Do not rerun resource creation on an existing working project. Replace all placeholders with your own values. Use AWS CloudShell or a configured AWS CLI and a Vercel account.

## 1. Create private storage and queue

In one AWS region (for example Mumbai, ap-south-1), create two globally unique S3 buckets, one for input and one for output. Keep Block Public Access enabled on both. Create a **Standard** SQS queue in the same region. Set visibility timeout to 1800 seconds (six times the configured Lambda timeout). Configure the queue policy using `aws/sqs-policy.template.json`: substitute ACCOUNT_ID, REGION, QUEUE_NAME and INPUT_BUCKET; merge it with any necessary existing policy instead of overwriting blindly.

Configure the input bucket event notification in S3 Properties:
- Event: All object create events
- Suffix: .mp4
- Destination: your Standard SQS queue

Use `aws/input-cors.template.json` and `aws/output-cors.template.json` in each bucket's Permissions → CORS editor. Replace the example origin with your exact production HTTPS origin, without a trailing slash.

## 2. Create Lambda execution role

Create IAM role Lambda-FFmpeg-Role with `aws/lambda-trust-policy.json`. Attach AWS managed policy AWSLambdaBasicExecutionRole, and create an inline policy from `aws/lambda-permissions.template.json` after replacing bucket names, queue name, region and account ID. The role may read source objects, write processed objects and receive/delete/read attributes on the one queue. If using customer-managed KMS keys, configure the necessary KMS permissions separately.

## 3. Package FFmpeg and deploy Lambda

Obtain a trusted, Linux x86-64 compatible static FFmpeg binary with libx264 and AAC support. Verify its checksum and applicable license terms. Package the binary as `bin/ffmpeg` inside the layer ZIP, retaining executable permission. Do not commit binaries or uploaded videos to GitHub.

```bash
mkdir -p layer/bin
cp /path/to/verified/ffmpeg layer/bin/ffmpeg
chmod +x layer/bin/ffmpeg
(cd layer && zip -r ../ffmpeg-layer.zip bin)
```

Publish the ZIP as a Lambda layer (use an S3 staging object if too large for direct upload). Keep the total uncompressed function and layer size within Lambda's ZIP quota. Set the function to:
- Function name: VideoTranscoder
- Runtime: Python 3.12; architecture x86_64
- Handler: lambda_function.lambda_handler
- Memory: 2048 MB; ephemeral storage: 2048 MB
- Timeout: 300 seconds
- Execution role: Lambda-FFmpeg-Role
- Layer: your published FFmpeg layer
- Environment variables: INPUT_BUCKET and OUTPUT_BUCKET set to your actual bucket names

From the repository root, create the function ZIP:

```bash
zip -j lambda-function.zip aws/lambda_function.py
```

Upload this ZIP through Lambda's Code tab, then configure the settings above. If updating the original project's already-deployed function to this portable release, set its two bucket variables before updating code.

Add the SQS trigger to the Lambda function: batch size 1, maximum concurrency 2, enabled. Ensure any old EC2 worker is stopped before enabling the new consumer. Lambda will delete successful SQS messages automatically. Configure a dead-letter queue and suitable redrive policy before sustained use.

## 4. Connect Vercel with OIDC

Import this GitHub repository as a Vercel project. Keep the checked-in vercel.json configuration. In AWS IAM, add the Vercel team OIDC identity provider using the provider URL and audience shown in your Vercel OIDC settings. For the team-scoped issuer format, these look like:
- Issuer: https://oidc.vercel.com/YOUR_TEAM_SLUG
- Audience: https://vercel.com/YOUR_TEAM_SLUG

Create a separate IAM role Vercel-CloudTranscode-Role using `aws/trust-policy.template.json`. Replace ACCOUNT_ID, YOUR_TEAM_SLUG and YOUR_PROJECT_NAME. The project name is the Vercel project identifier, not necessarily its custom domain. The template restricts the subject to production. Attach a policy using `aws/permissions.json`, replacing INPUT_BUCKET and OUTPUT_BUCKET. This role does not need SQS or Lambda write permissions.

Set the following Vercel production environment variables:
| Variable | Value |
|---|---|
| AWS_ROLE_ARN | ARN of your Vercel OIDC role |
| AWS_S3_REGION | AWS region |
| INPUT_BUCKET | Source bucket name |
| OUTPUT_BUCKET | Destination bucket name |
| DEMO_ACCESS_CODE | Private random string, at least 16 characters |

Generate a random code locally or in CloudShell with `openssl rand -hex 24`. Do not commit the resulting secret. Redeploy after saving environment settings. Use the stable production URL; the production-only trust policy does not authorize preview deployments.

## 5. Test and monitor

Upload a short MP4 using the demo code. Select 360p or 1080p, and verify the actual output dimensions and filename. S3 input object keys use web/UUID.mp4; processed outputs use processed/web/UUID.mp4. The signed POST fixes target-height in object metadata; Lambda validates the requested height and writes it into output metadata.

```bash
aws logs tail /aws/lambda/VideoTranscoder --region ap-south-1 --since 30m --follow
aws s3 ls s3://YOUR_OUTPUT_BUCKET/processed/web/ --region ap-south-1
```

Adjust the region if needed. Check logs for SUCCESS and the expected height. Never manually consume or delete messages from the live queue just to test it.

| Symptom | Check |
|---|---|
| API 401 or 503 | Demo code and production configuration |
| AWS connection failed | OIDC issuer, audience, project subject, role ARN and S3 policy |
| S3 upload rejected | Input CORS, signed POST conditions, private bucket permissions |
| Upload complete but no output | S3 notifications, SQS policy, Lambda trigger and logs |
| Timeout | Shorter clip; review Lambda time, memory and storage limits |
| Preview unavailable | Output CORS, permissions, refresh expired signed link |

Monitor AWS Billing and storage usage. Do not expose AWS credentials, private media or signed URLs. This deployment guide is for an academic demonstration, not a hardened multi-tenant service.
