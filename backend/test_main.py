import os

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost/test")
os.environ.setdefault("INBOX_PASSWORD", "test-password-long-enough")
os.environ.setdefault("SESSION_SECRET", "test-session-secret-0123456789abcdef")
os.environ.setdefault("SIGNALWIRE_SIGNING_KEY", "test-signing-key")
os.environ.setdefault("SIGNALWIRE_WEBHOOK_URL", "https://example.test/webhooks/signalwire")
os.environ.setdefault("APP_ORIGIN", "https://example.test")

import pytest
from fastapi.testclient import TestClient
import main

@pytest.fixture(scope="module")
def client():
    with TestClient(main.app, base_url="https://example.test") as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def reset_database(client):
    client.cookies.clear()
    main.LOGIN_ATTEMPTS.clear()
    with main.db() as conn:
        conn.execute("TRUNCATE inbox_messages, inbox_numbers RESTART IDENTITY CASCADE")
    yield
    client.cookies.clear()


def test_homepage_serves_private_inbox(client):
    response = client.get("/")
    assert response.status_code == 200
    assert "PrivateInbox" in response.text


def test_static_assets_are_served(client):
    response = client.get("/assets/app.js")
    assert response.status_code == 200
    assert "api/messages" in response.text


def test_messages_require_authentication(client):
    response = client.get("/api/messages")
    assert response.status_code == 401


def test_numbers_require_authentication(client):
    response = client.get("/api/numbers")
    assert response.status_code == 401


def test_session_requires_authentication(client):
    response = client.get("/api/session")
    assert response.status_code == 401


def test_webhook_rejects_missing_signature(client):
    response = client.post(
        "/webhooks/signalwire",
        data={"MessageSid": "SM-test", "From": "+15550000001",
              "To": "+15550000002", "Body": "test"},
    )
    assert response.status_code == 403


def test_login_rejects_wrong_password(client):
    response = client.post("/api/login", data={"password": "incorrect-password"})
    assert response.status_code == 401


def test_session_signature_detects_tampering():
    token = main.make_session("csrf-test")
    encoded, signature = token.rsplit(".", 1)
    tampered = encoded + "." + ("A" if signature[0] != "A" else "B") + signature[1:]
    from fastapi import HTTPException
    try:
        main.read_session(tampered)
    except HTTPException as exc:
        assert exc.status_code == 401
    else:
        raise AssertionError("Tampered session token was accepted")


def test_private_api_responses_are_not_cached(client):
    response = client.get("/api/session")
    assert response.headers.get("cache-control") == "no-store"
    assert response.headers.get("x-frame-options") == "DENY"
    assert "default-src 'self'" in response.headers.get("content-security-policy", "")
    assert response.headers.get("strict-transport-security", "").startswith("max-age=")


def test_database_schema_is_initialized(client):
    with main.db() as conn:
        tables = conn.execute(
            "SELECT to_regclass('public.inbox_numbers'), to_regclass('public.inbox_messages')"
        ).fetchone()
    assert tables == ("inbox_numbers", "inbox_messages")


def test_login_sets_session_cookie(client):
    response = client.post("/api/login", data={"password": os.environ["INBOX_PASSWORD"]})
    assert response.status_code == 200
    assert client.cookies.get("inbox_session")
    assert client.cookies.get("inbox_csrf")
    assert client.get("/api/session").status_code == 200


def test_login_throttles_repeated_failures(client):
    for _ in range(5):
        assert client.post("/api/login", data={"password": "incorrect-password"}).status_code == 401
    assert client.post("/api/login", data={"password": "incorrect-password"}).status_code == 429


def test_webhook_stores_message_once(client, monkeypatch):
    monkeypatch.setattr(main, "validate_request", lambda *args, **kwargs: True)
    with main.db() as conn:
        conn.execute(
            "INSERT INTO inbox_numbers (phone_number, label) VALUES (%s, %s)",
            ("+15550000002", "Test"),
        )
    payload = {
        "MessageSid": "SM-integration-test",
        "From": "+15550000001",
        "To": "+15550000002",
        "Body": "Your verification code is 123456",
    }
    headers = {"X-SignalWire-Signature": "test-signature"}
    first = client.post("/webhooks/signalwire", data=payload, headers=headers)
    second = client.post("/webhooks/signalwire", data=payload, headers=headers)
    assert first.status_code == 200
    assert second.status_code == 200
    with main.db() as conn:
        count = conn.execute(
            "SELECT COUNT(*) FROM inbox_messages WHERE provider_message_id = %s",
            ("SM-integration-test",),
        ).fetchone()[0]
    assert count == 1


def test_webhook_rejects_unregistered_number(client, monkeypatch):
    monkeypatch.setattr(main, "validate_request", lambda *args, **kwargs: True)
    response = client.post(
        "/webhooks/signalwire",
        data={"MessageSid": "SM-unregistered", "From": "+15550000001",
              "To": "+15550000009", "Body": "test"},
        headers={"X-SignalWire-Signature": "test-signature"},
    )
    assert response.status_code == 404


def test_webhook_rejects_oversized_body(client):
    response = client.post(
        "/webhooks/signalwire",
        content=b"x" * 65537,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert response.status_code == 413

def test_login_rejects_oversized_form(client):
    response = client.post(
        "/api/login",
        content=b"password=" + b"x" * 8192,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert response.status_code == 413


def test_login_rejects_lookalike_content_type(client):
    response = client.post(
        "/api/login",
        content=b"password=incorrect-password",
        headers={"Content-Type": "application/x-www-form-urlencoded-evil"},
    )
    assert response.status_code == 415


def test_login_rejects_duplicate_password_fields(client):
    response = client.post(
        "/api/login",
        content=b"password=first-password&password=second-password",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert response.status_code == 400


def test_logout_requires_valid_csrf_and_clears_cookies(client):
    login_response = client.post("/api/login", data={"password": os.environ["INBOX_PASSWORD"]})
    assert login_response.status_code == 200
    csrf = client.cookies.get("inbox_csrf")
    denied = client.post("/api/logout", headers={"X-CSRF-Token": "wrong"})
    assert denied.status_code == 403
    accepted = client.post("/api/logout", headers={"X-CSRF-Token": csrf})
    assert accepted.status_code == 200
    assert client.get("/api/session").status_code == 401


def test_messages_purge_expired_records(client):
    client.post("/api/login", data={"password": os.environ["INBOX_PASSWORD"]})
    with main.db() as conn:
        conn.execute(
            "INSERT INTO inbox_numbers (phone_number, label) VALUES (%s, %s)",
            ("+15550000002", "Test"),
        )
        conn.execute(
            """INSERT INTO inbox_messages
               (provider_message_id, inbox_number, from_number, body, received_at)
               VALUES (%s, %s, %s, %s, NOW() - INTERVAL '31 days')""",
            ("SM-expired", "+15550000002", "+15550000001", "expired"),
        )
        conn.execute(
            """INSERT INTO inbox_messages
               (provider_message_id, inbox_number, from_number, body, received_at)
               VALUES (%s, %s, %s, %s, NOW() - INTERVAL '1 day')""",
            ("SM-current", "+15550000002", "+15550000001", "current"),
        )
    response = client.get("/api/messages")
    assert response.status_code == 200
    assert [message["message_id"] for message in response.json()] == ["SM-current"]



def test_webhook_rejects_duplicate_fields_before_signature_validation(client, monkeypatch):
    called = []
    monkeypatch.setattr(main, "validate_request", lambda *args, **kwargs: called.append(True) or True)
    response = client.post(
        "/webhooks/signalwire",
        content=b"MessageSid=SM-dup&From=%2B15550000001&To=%2B15550000002&Body=first&Body=second",
        headers={"Content-Type": "application/x-www-form-urlencoded", "X-SignalWire-Signature": "test"},
    )
    assert response.status_code == 400
    assert not called


def test_webhook_rejects_lookalike_content_type(client):
    response = client.post(
        "/webhooks/signalwire",
        content=b"MessageSid=x",
        headers={"Content-Type": "application/x-www-form-urlencoded-evil"},
    )
    assert response.status_code == 415
