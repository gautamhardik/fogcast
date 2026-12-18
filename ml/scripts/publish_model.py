"""Upload a trained model to the S3 registry and make it the live version.

Usage:
    uv run python scripts/publish_model.py ../data/models/<version> <bucket> \
        /fogcast/<env>/model-version

Steps: verify the artifact locally (checksum + features), refuse a model whose release gate
failed, upload model + manifest under models/<version>/, then point the SSM parameter at it.
Rolling back is re-running this script with the previous version.

The shared multi-airport model (scripts/train_regional.py) is published the same way to
/fogcast/<env>/regional-model-version. Setting that parameter to "none" switches the service
back to Delhi's own model alone.
"""

import sys
from pathlib import Path

import boto3

from fogcast import model as fm


def main(model_dir: str, bucket: str, param_name: str, region: str = "ap-south-1") -> None:
    path = Path(model_dir)
    _, manifest = fm.load(path)
    # A single-airport model records one gate result; a shared model lists the airports that
    # passed their own gate, and serves only those.
    gate_passed = manifest.get("metrics", {}).get("gate", {}).get("passed", False)
    if not gate_passed and not manifest.get("stations"):
        raise SystemExit(f"Refusing to publish {manifest['version']}: release gate did not pass")
    version = manifest["version"]
    s3 = boto3.client("s3", region_name=region)
    for name in (fm.MODEL_FILE, fm.MANIFEST_FILE):
        s3.upload_file(str(path / name), bucket, f"models/{version}/{name}")
    ssm = boto3.client("ssm", region_name=region)
    ssm.put_parameter(Name=param_name, Value=version, Type="String", Overwrite=True)
    print(f"published {version} -> s3://{bucket}/models/{version}/ and {param_name}")


if __name__ == "__main__":
    main(*sys.argv[1:5])
