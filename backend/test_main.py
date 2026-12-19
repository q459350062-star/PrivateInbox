import os

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost/test")
os.environ.setdefault("INBOX_PASSWORD", "test-password-long-enough")
os.environ.setdefault("SESSION_SECRET", "test-session-secret-0123456789abcdef")
os.environ.setdefault("SIGNALWIRE_SIGNING_KEY", "test-signing-key")
os.environ.setdefault("SIGNALWIRE_WEBHOOK_URL", "https://example.test/webhooks/signalwire")
os.environ.setdefault("APP_ORIGIN", "https://example.test")

from fastapi.testclient import TestClient
import main

client = TestClient(main.app, base_url="https://example.test")


def test_homepage_serves_private_inbox():
    response = client.get("/")
    assert response.status_code == 200
    assert "PrivateInbox" in response.text


def test_static_assets_are_served():
    response = client.get("/assets/app.js")
    assert response.status_code == 200
    assert "api/messages" in response.text


def test_messages_require_authentication():
    response = client.get("/api/messages")
    assert response.status_code == 401


def test_numbers_require_authentication():
    response = client.get("/api/numbers")
    assert response.status_code == 401


def test_session_requires_authentication():
    response = client.get("/api/session")
    assert response.status_code == 401


def test_webhook_rejects_missing_signature():
    response = client.post(
        "/webhooks/signalwire",
        data={"MessageSid": "SM-test", "From": "+15550000001",
              "To": "+15550000002", "Body": "test"},
    )
    assert response.status_code == 403


def test_login_rejects_wrong_password():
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


def test_private_api_responses_are_not_cached():
    response = client.get("/api/session")
    assert response.headers.get("cache-control") == "no-store"
    assert response.headers.get("x-frame-options") == "DENY"
    assert "default-src 'self'" in response.headers.get("content-security-policy", "")
    assert response.headers.get("strict-transport-security", "").startswith("max-age=")
