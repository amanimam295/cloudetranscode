import json
import boto3
import subprocess
import tempfile
import os
from urllib.parse import unquote_plus

s3 = boto3.client("s3")

INPUT_BUCKET = "video-input-bucket-team-2026"
OUTPUT_BUCKET = "video-output-bucket-team-2026"

# The signed upload form pins the value to a supported target.
SUPPORTED_HEIGHTS = {"240", "360", "480", "720", "1080"}
DEFAULT_HEIGHT = "720"
VIDEO_CRF = "18"

def target_height(metadata):
    height = metadata.get("target-height", DEFAULT_HEIGHT)
    if height not in SUPPORTED_HEIGHTS:
        raise ValueError("Unsupported target height")
    return height

def video_filter(height):
    if height not in SUPPORTED_HEIGHTS:
        raise ValueError("Unsupported target height")
    return f"scale=-2:{height}:flags=lanczos,unsharp=5:5:0.35:5:5:0.0"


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

            metadata = s3.head_object(Bucket=bucket, Key=key).get("Metadata", {})
            height = target_height(metadata)
            quality_profile = f"enhanced-{height}p-v2"
            filters = video_filter(height)
            print("Processing:", key, "target height:", height)

            with tempfile.TemporaryDirectory(dir="/tmp") as folder:

                input_file = os.path.join(folder, "input.mp4")
                output_file = os.path.join(folder, "output.mp4")

                print("Downloading video...")

                s3.download_file(bucket, key, input_file)

                remaining = context.get_remaining_time_in_millis() / 1000

                if remaining <= 30:
                    raise TimeoutError("Insufficient processing time")

                print("Transcoding video...", quality_profile, "filter:", filters, "crf:", VIDEO_CRF)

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
                    "-vf", filters,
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
                            "quality-profile": quality_profile,
                            "target-height": height,
                            "scaler": "lanczos",
                            "crf": VIDEO_CRF,
                        },
                    }
                )

                print("SUCCESS:", output_key)

    return {"status": "completed"}
