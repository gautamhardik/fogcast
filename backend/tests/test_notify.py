"""Web Push encryption and the watch notifier, with AWS mocked and no network."""

import json
import struct
import sys
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import boto3
import pytest
from conftest import import_handler
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "notify"))
import push  # noqa: E402

ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc"


def _point(key: ec.EllipticCurvePublicKey) -> bytes:
    return key.public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )


def _browser() -> tuple[ec.EllipticCurvePrivateKey, str, bytes]:
    key = ec.generate_private_key(ec.SECP256R1())
    return key, push.b64url(_point(key.public_key())), b"0123456789abcdef"


def _decrypt(body: bytes, browser: ec.EllipticCurvePrivateKey, auth: bytes) -> bytes:
    """What a browser does with a push message (RFC 8291)."""
    salt, (record_size, id_len) = body[:16], struct.unpack("!IB", body[16:21])
    sender_point = body[21 : 21 + id_len]
    sender = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), sender_point)
    shared = browser.exchange(ec.ECDH(), sender)

    def hkdf(salt_: bytes, ikm: bytes, info: bytes, length: int) -> bytes:
        return HKDF(algorithm=hashes.SHA256(), length=length, salt=salt_, info=info).derive(ikm)

    ikm = hkdf(auth, shared, b"WebPush: info\x00" + _point(browser.public_key()) + sender_point, 32)
    key = hkdf(salt, ikm, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = hkdf(salt, ikm, b"Content-Encoding: nonce\x00", 12)
    assert record_size == push.RECORD_SIZE
    plain = AESGCM(key).decrypt(nonce, body[21 + id_len :], None)
    assert plain.endswith(b"\x02")
    return plain[:-1]


def test_a_browser_can_decrypt_the_message() -> None:
    browser, p256dh, auth = _browser()
    body = push.encrypt("कोहरा 62%".encode(), p256dh, push.b64url(auth))
    assert _decrypt(body, browser, auth).decode() == "कोहरा 62%"


def test_vapid_header_is_a_valid_es256_token_for_the_push_service() -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    header = push.vapid_header(ENDPOINT, key, "https://example.test")
    token, public = (part.split("=", 1)[1] for part in header.removeprefix("vapid ").split(", "))
    head, claims, signature = token.split(".")
    raw = push.b64url_decode(signature)
    der = encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big"))
    key.public_key().verify(der, f"{head}.{claims}".encode(), ec.ECDSA(hashes.SHA256()))
    assert json.loads(push.b64url_decode(claims))["aud"] == "https://fcm.googleapis.com"
    assert push.b64url_decode(public) == _point(key.public_key())


def test_private_key_round_trips_from_its_stored_form() -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    stored = push.b64url(key.private_numbers().private_value.to_bytes(32, "big"))
    assert _point(push.load_private_key(stored).public_key()) == _point(key.public_key())


@pytest.mark.parametrize(
    ("endpoint", "ok"),
    [
        (ENDPOINT, True),
        ("https://updates.push.services.mozilla.com/wpush/v2/x", True),
        ("https://web.push.apple.com/x", True),
        ("https://db5p.notify.windows.com/w/?token=x", True),
        ("http://fcm.googleapis.com/fcm/send/abc", False),
        ("https://fcm.googleapis.com.evil.test/x", False),
        ("https://169.254.169.254/latest/meta-data", False),
        ("https://fcm.googleapis.com:8443/x", False),
    ],
)
def test_only_real_push_services_are_called(endpoint: str, ok: bool) -> None:
    assert push.allowed_endpoint(endpoint) is ok


@pytest.fixture
def notify(aws, monkeypatch):
    monkeypatch.setenv("VAPID_KEY_PARAMETER", "/fogcast/test/vapid-private-key")
    monkeypatch.setenv("SITE_URL", "https://example.test")
    key = ec.generate_private_key(ec.SECP256R1())
    boto3.client("ssm").put_parameter(
        Name="/fogcast/test/vapid-private-key",
        Type="SecureString",
        Value=push.b64url(key.private_numbers().private_value.to_bytes(32, "big")),
    )
    sys.modules.pop("push", None)
    return import_handler("notify")


class FakeContext:
    function_name = "notify"
    memory_limit_in_mb = 256
    invoked_function_arn = "arn:aws:lambda:ap-south-1:0:function:notify"
    aws_request_id = "test"


def _seed(flight: datetime, risk: float, watches: list[dict]) -> None:
    table = boto3.resource("dynamodb").Table("fogcast-test")
    table.put_item(
        Item={
            "pk": "VIDP",
            "sk": "LATEST",
            "hours": [
                {
                    "target_time": (flight + timedelta(hours=h)).isoformat(),
                    "p_low_vis": Decimal(str(risk)),
                }
                for h in range(-4, 3)
            ],
        }
    )
    _, p256dh, auth = _browser()
    for i, watch in enumerate(watches):
        table.put_item(
            Item={
                "pk": "WATCH",
                "sk": f"w{i}",
                "endpoint": ENDPOINT,
                "p256dh": p256dh,
                "auth": push.b64url(auth),
                "station": "VIDP",
                "city": "Delhi",
                "direction": "departure",
                "when": flight.isoformat(),
                **watch,
            }
        )


def test_notifies_on_a_band_change_and_remembers_it(notify, monkeypatch) -> None:
    flight = datetime.now(UTC).replace(microsecond=0) + timedelta(hours=10)
    _seed(flight, 0.45, [{"last_p": Decimal("0.2")}, {"last_p": Decimal("0.4")}])
    sent: list[dict] = []
    monkeypatch.setattr(notify.push, "send", lambda *args, **kw: sent.append(args[3]) or 201)

    assert notify.handler({}, FakeContext())["sent"] == 1
    assert "45%" in sent[0]["title"] and "Up from 20%" in sent[0]["body"]
    # The same forecast again says nothing new.
    assert notify.handler({}, FakeContext())["sent"] == 0


def test_drops_finished_flights_and_dead_subscriptions(notify, monkeypatch) -> None:
    now = datetime.now(UTC).replace(microsecond=0)
    _seed(now + timedelta(hours=10), 0.6, [{"last_p": Decimal("0.05")}])
    table = boto3.resource("dynamodb").Table("fogcast-test")
    table.put_item(
        Item={
            "pk": "WATCH",
            "sk": "old",
            "station": "VIDP",
            "when": (now - timedelta(hours=3)).isoformat(),
        }
    )
    monkeypatch.setattr(notify.push, "send", lambda *args, **kw: 410)

    assert notify.handler({}, FakeContext())["removed"] == 2
    assert (
        table.query(KeyConditionExpression="pk = :p", ExpressionAttributeValues={":p": "WATCH"})[
            "Count"
        ]
        == 0
    )
