"""Shared fixtures: mocked AWS (moto) with the table, bucket and parameter the handlers use."""

import os
import sys
from pathlib import Path

import boto3
import pytest
from moto import mock_aws

ROOT = Path(__file__).resolve().parents[2]

os.environ.update(
    AWS_DEFAULT_REGION="ap-south-1",
    AWS_ACCESS_KEY_ID="testing",
    AWS_SECRET_ACCESS_KEY="testing",
    TABLE_NAME="fogcast-test",
    ARTIFACT_BUCKET="fogcast-test-artifacts",
    MODEL_VERSION_PARAM="/fogcast/test/model-version",
    POWERTOOLS_TRACE_DISABLED="true",
    POWERTOOLS_METRICS_NAMESPACE="fogcast",
    POWERTOOLS_SERVICE_NAME="test",
)


@pytest.fixture
def aws():
    with mock_aws():
        ddb = boto3.client("dynamodb")
        ddb.create_table(
            TableName="fogcast-test",
            BillingMode="PAY_PER_REQUEST",
            AttributeDefinitions=[
                {"AttributeName": "pk", "AttributeType": "S"},
                {"AttributeName": "sk", "AttributeType": "S"},
            ],
            KeySchema=[
                {"AttributeName": "pk", "KeyType": "HASH"},
                {"AttributeName": "sk", "KeyType": "RANGE"},
            ],
        )
        boto3.client("s3").create_bucket(
            Bucket="fogcast-test-artifacts",
            CreateBucketConfiguration={"LocationConstraint": "ap-south-1"},
        )
        yield


def import_handler(folder: str):
    """Import backend/<folder>/app.py fresh (both handlers are called app.py)."""
    sys.modules.pop("app", None)
    sys.path.insert(0, str(ROOT / "backend" / folder))
    try:
        import app  # noqa: PLC0415

        return app
    finally:
        sys.path.pop(0)


class FakeContext:
    function_name = "test"
    memory_limit_in_mb = 128
    invoked_function_arn = "arn:aws:lambda:ap-south-1:123456789012:function:test"
    aws_request_id = "req-1"
    remaining_ms = 300_000

    def get_remaining_time_in_millis(self) -> int:
        return self.remaining_ms
