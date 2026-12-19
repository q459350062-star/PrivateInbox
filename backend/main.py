import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from contextlib import asynccontextmanager
from collections import OrderedDict, deque
from pathlib import Path
from typing import Annotated
from urllib.parse import parse_qsl

import psycopg
from fastapi import FastAPI, Header, HTTPException, Request, Response
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from signalwire.core.security import validate_request

DATABASE_URL = os.environ["DATABASE_URL"]
INBOX_PASSWORD = os.environ["INBOX_PASSWORD"]
SESSION_SECRET = os.environ["SESSION_SECRET"].encode()
SIGNALWIRE_SIGNING_KEY = os.environ["SIGNALWIRE_SIGNING_KEY"]
SIGNALWIRE_WEBHOOK_URL = os.environ["SIGNALWIRE_WEBHOOK_URL"]
SESSION_SECONDS = 60 * 60 * 24 * 7
LOGIN_ATTEMPTS = OrderedDict()
SCHEMA = Path(__file__).with_name("schema.sql").read_text()

if len(INBOX_PASSWORD) < 16:
    raise RuntimeError("INBOX_PASSWORD must contain at least 16 characters")
if len(SESSION_SECRET) < 32:
    raise RuntimeError("SESSION_SECRET must contain at least 32 bytes")

@asynccontextmanager
async def lifespan(app: FastAPI):
    with db() as conn:
        conn.execute(SCHEMA)
    yield

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
app.mount("/assets", StaticFiles(directory=Path(__file__).with_name("static")), name="assets")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.environ["APP_ORIGIN"]],
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type", "X-CSRF-Token"],
)

def db():
    return psycopg.connect(DATABASE_URL)

@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'"
    response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"
    return response

def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")

def make_session(csrf: str) -> str:
    payload = json.dumps({"exp": int(time.time()) + SESSION_SECONDS, "csrf": csrf},
                         separators=(",", ":")).encode()
    encoded = b64(payload)
    signature = b64(hmac.new(SESSION_SECRET, encoded.encode(), hashlib.sha256).digest())
    return encoded + "." + signature

def read_session(token: str | None):
    if not token or "." not in token:
        raise HTTPException(401, "Authentication required")
    encoded, supplied = token.rsplit(".", 1)
    expected = b64(hmac.new(SESSION_SECRET, encoded.encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(supplied, expected):
        raise HTTPException(401, "Invalid session")
    try:
        payload = json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))
    except Exception:
        raise HTTPException(401, "Invalid session")
    if payload.get("exp", 0) < time.time():
        raise HTTPException(401, "Session expired")
    return payload

def require_auth(request: Request, csrf_header: str | None = None):
    session = read_session(request.cookies.get("inbox_session"))
    if request.method not in ("GET", "HEAD"):
        csrf_cookie = request.cookies.get("inbox_csrf", "")
        if not csrf_header or not hmac.compare_digest(csrf_cookie, csrf_header):
            raise HTTPException(403, "CSRF check failed")
        if not hmac.compare_digest(session["csrf"], csrf_cookie):
            raise HTTPException(403, "CSRF check failed")
    return session

@app.get("/")
def home():
    return FileResponse(Path(__file__).with_name("static") / "index.html")

@app.get("/health")
def health():
    return {"status": "ok"}

async def read_form_limited(request: Request, max_bytes: int = 8192):
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type != "application/x-www-form-urlencoded":
        raise HTTPException(415, "Unsupported form content type")
    declared = request.headers.get("content-length")
    if declared:
        try:
            if int(declared) > max_bytes:
                raise HTTPException(413, "Request body too large")
        except ValueError:
            raise HTTPException(400, "Invalid content length")
    chunks = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > max_bytes:
            raise HTTPException(413, "Request body too large")
        chunks.append(chunk)
    try:
        pairs = parse_qsl(b"".join(chunks).decode("utf-8"), keep_blank_values=True,
                          max_num_fields=20, strict_parsing=True)
    except (UnicodeDecodeError, ValueError):
        raise HTTPException(400, "Invalid form body")
    fields = {}
    for key, value in pairs:
        if key in fields:
            raise HTTPException(400, "Duplicate form field")
        fields[key] = value
    return fields


@app.post("/api/login")
async def login(request: Request, response: Response):
    fields = await read_form_limited(request)
    password = fields.get("password", "")
    if not password:
        raise HTTPException(400, "Password is required")
    ip = request.client.host if request.client else "unknown"
    now = time.time()
    attempts = LOGIN_ATTEMPTS.pop(ip, deque())
    while attempts and attempts[0] < now - 900:
        attempts.popleft()
    if len(attempts) >= 5:
        LOGIN_ATTEMPTS[ip] = attempts
        raise HTTPException(429, "Too many login attempts")
    if not hmac.compare_digest(password, INBOX_PASSWORD):
        attempts.append(now)
        LOGIN_ATTEMPTS[ip] = attempts
        while len(LOGIN_ATTEMPTS) > 4096:
            LOGIN_ATTEMPTS.popitem(last=False)
        raise HTTPException(401, "Invalid password")
    csrf = secrets.token_urlsafe(32)
    response.set_cookie("inbox_session", make_session(csrf), httponly=True,
                        secure=True, samesite="strict", max_age=SESSION_SECONDS,
                        path="/")
    response.set_cookie("inbox_csrf", csrf, httponly=False, secure=True,
                        samesite="strict", max_age=SESSION_SECONDS, path="/")
    return {"authenticated": True}

@app.post("/api/logout")
def logout(request: Request, response: Response,
           x_csrf_token: Annotated[str | None, Header()] = None):
    require_auth(request, x_csrf_token)
    response.delete_cookie("inbox_session", path="/")
    response.delete_cookie("inbox_csrf", path="/")
    return {"logged_out": True}

@app.get("/api/session")
def session_status(request: Request):
    require_auth(request)
    return {"authenticated": True}

@app.get("/api/numbers")
def numbers(request: Request):
    require_auth(request)
    with db() as conn:
        rows = conn.execute(
            "SELECT phone_number, label, created_at FROM inbox_numbers ORDER BY created_at"
        ).fetchall()
    return [{"phone_number": r[0], "label": r[1], "created_at": r[2].isoformat()}
            for r in rows]

@app.get("/api/messages")
def messages(request: Request, limit: int = 100, before: int | None = None):
    require_auth(request)
    limit = max(1, min(limit, 200))
    with db() as conn:
        conn.execute("DELETE FROM inbox_messages WHERE received_at < NOW() - INTERVAL '30 days'")
        if before:
            rows = conn.execute(
                """SELECT id, provider_message_id, inbox_number, from_number, body, received_at
                   FROM inbox_messages WHERE id < %s ORDER BY id DESC LIMIT %s""",
                (before, limit)).fetchall()
        else:
            rows = conn.execute(
                """SELECT id, provider_message_id, inbox_number, from_number, body, received_at
                   FROM inbox_messages ORDER BY id DESC LIMIT %s""", (limit,)).fetchall()
    return [{"id": r[0], "message_id": r[1], "to": r[2], "from": r[3],
             "body": r[4], "received_at": r[5].isoformat()} for r in rows]

@app.post("/webhooks/signalwire")
async def signalwire_inbound(request: Request):
    content_type = request.headers.get("content-type", "").lower()
    if content_type.split(";", 1)[0].strip() != "application/x-www-form-urlencoded":
        raise HTTPException(415, "Unsupported webhook content type")
    chunks = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > 65536:
            raise HTTPException(413, "Webhook payload too large")
        chunks.append(chunk)
    try:
        pairs = parse_qsl(b"".join(chunks).decode("utf-8"), keep_blank_values=True,
                          max_num_fields=100, strict_parsing=True)
    except (UnicodeDecodeError, ValueError):
        raise HTTPException(400, "Invalid webhook encoding or form")
    form = {}
    for key, value in pairs:
        if key in form:
            raise HTTPException(400, "Duplicate webhook field")
        form[key] = value
    signature = request.headers.get("x-signalwire-signature", "")
    if not validate_request(SIGNALWIRE_SIGNING_KEY, signature,
                            SIGNALWIRE_WEBHOOK_URL, form):
        raise HTTPException(403, "Invalid provider signature")

    message_id = str(form.get("MessageSid", "")).strip()
    sender = str(form.get("From", "")).strip()
    recipient = str(form.get("To", "")).strip()
    body = str(form.get("Body", ""))
    if not message_id or not sender or not recipient:
        raise HTTPException(400, "Missing required message fields")

    with db() as conn:
        conn.execute("DELETE FROM inbox_messages WHERE received_at < NOW() - INTERVAL '30 days'")
        owned = conn.execute(
            "SELECT 1 FROM inbox_numbers WHERE phone_number = %s", (recipient,)
        ).fetchone()
        if not owned:
            raise HTTPException(404, "Number is not registered in this inbox")
        conn.execute(
            """INSERT INTO inbox_messages
               (provider_message_id, inbox_number, from_number, body)
               VALUES (%s, %s, %s, %s) ON CONFLICT (provider_message_id) DO NOTHING""",
            (message_id, recipient, sender, body))
    return Response(status_code=200)
