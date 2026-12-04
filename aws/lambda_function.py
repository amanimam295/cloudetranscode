import json
import boto3
import subprocess
import tempfile
import os
from urllib.parse import unquote_plus

s3 = boto3.client("s3")

INPUT_BUCKET = "video-input-bucket-team-2026"
OUTPUT_BUCKET = "video-output-bucket-team-2026"

# Higher-fidelity 720p profile for both upscaling and downscaling.
QUALITY_PROFILE = "enhanced-720p-v1"
VIDEO_FILTER = "scale=-2:720:flags=lanczos,unsharp=5:5:0.35:5:5:0.0"
VIDEO_CRF = "18"


def lambda_handler(event, context):

    for message in event["Records"]:

        body = json.loads(message["body"])

        if body.get("Event") == "s3:TestEvent":
            continue

        for record in body["Records"]:

            bucket = record["s3"]["bucket"]["name"]
            key = unquote_plus(record["s3"]["object"]["key"])

            if bucket != INPUT_BUCKET:
                raise ValueError("Unexpected input bucket")

            if not key.lower().endswith(".mp4"):
                continue

            print("Processing:", key)

            with tempfile.TemporaryDirectory(dir="/tmp") as folder:

                input_file = os.path.join(folder, "input.mp4")
                output_file = os.path.join(folder, "output.mp4")

                print("Downloading video...")

                s3.download_file(bucket, key, input_file)

                remaining = context.get_remaining_time_in_millis() / 1000

                if remaining <= 30:
                    raise TimeoutError("Insufficient processing time")

                print("Transcoding video...", QUALITY_PROFILE, "filter:", VIDEO_FILTER, "crf:", VIDEO_CRF)

                subprocess.run([
                    "/opt/bin/ffmpeg",
                    "-y",
                    "-nostdin",
                    "-loglevel", "error",
                    "-protocol_whitelist", "file,pipe",
                    "-f", "mov",
                    "-i", input_file,
                    "-map", "0:v:0",
                    "-map", "0:a:0?",
                    "-vf", VIDEO_FILTER,
                    "-c:v", "libx264",
                    "-preset", "veryfast",
                    "-crf", VIDEO_CRF,
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-b:a", "128k",
                    "-movflags", "+faststart",
                    output_file
                ], check=True, timeout=min(240, remaining - 25))

                output_key = "processed/" + key

                print("Uploading output...")

                s3.upload_file(
                    output_file,
                    OUTPUT_BUCKET,
                    output_key,
                    ExtraArgs={
                        "ContentType": "video/mp4",
                        "Metadata": {
                            "quality-profile": QUALITY_PROFILE,
                            "target-height": "720",
                            "scaler": "lanczos",
                            "crf": VIDEO_CRF,
                        },
                    }
                )

                print("SUCCESS:", output_key)

    return {"status": "completed"}
