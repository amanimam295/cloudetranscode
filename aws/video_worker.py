"""Optional replacement for the EC2 worker. Uses the EC2 role and AWS CLI."""
import json
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import unquote_plus

REGION = 'ap-south-1'
INPUT_BUCKET = 'video-input-bucket-team-2026'
OUTPUT_BUCKET = 'video-output-bucket-team-2026'
QUEUE_URL = 'https://sqs.ap-south-1.amazonaws.com/464868388183/video-transcoding-queue'


def aws(*args):
    r = subprocess.run(['aws', *args, '--region', REGION, '--output', 'json', '--no-cli-pager'],
                       capture_output=True, text=True, timeout=240)
    if r.returncode:
        raise RuntimeError(r.stderr.strip())
    return r.stdout


def process(record):
    bucket = record['s3']['bucket']['name']
    key = unquote_plus(record['s3']['object']['key'])
    if bucket != INPUT_BUCKET:
        raise ValueError('Unexpected input bucket')
    if not key.lower().endswith('.mp4'):
        print('Skipping non-MP4:', key, flush=True)
        return
    print('Processing video:', key, flush=True)
    with tempfile.TemporaryDirectory() as folder:
        source = str(Path(folder) / 'input.mp4')
        output = str(Path(folder) / 'output.mp4')
        aws('s3', 'cp', f's3://{bucket}/{key}', source, '--no-progress')
        print('Transcoding...', flush=True)
        subprocess.run([
            'ffmpeg', '-y', '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe',
            '-f', 'mov', '-i', source, '-map', '0:v:0', '-map', '0:a:0?',
            '-vf', 'scale=-2:720', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
            '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', output
        ], check=True, timeout=900)
        output_key = f'processed/{key}'
        aws('s3', 'cp', output, f's3://{OUTPUT_BUCKET}/{output_key}', '--content-type', 'video/mp4', '--no-progress')
        print('SUCCESS:', output_key, flush=True)


def main():
    print('Video transcoding worker started!', flush=True)
    while True:
        try:
            raw = aws('sqs', 'receive-message', '--queue-url', QUEUE_URL, '--max-number-of-messages', '1',
                      '--wait-time-seconds', '20', '--visibility-timeout', '1800')
            messages = (json.loads(raw or '{}') or {}).get('Messages', [])
            if not messages:
                print('Waiting for new videos...', flush=True)
            for msg in messages:
                try:
                    event = json.loads(msg['Body'])
                    if event.get('Event') == 's3:TestEvent':
                        print('S3 test event received.', flush=True)
                    else:
                        for record in event['Records']:
                            process(record)
                    aws('sqs', 'delete-message', '--queue-url', QUEUE_URL, '--receipt-handle', msg['ReceiptHandle'])
                    print('Job completed!', flush=True)
                except Exception as error:
                    print('Job failed; message retained for retry:', error, flush=True)
        except Exception as error:
            print('Worker error:', error, flush=True)
            time.sleep(10)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        print('Worker stopped.', flush=True)
