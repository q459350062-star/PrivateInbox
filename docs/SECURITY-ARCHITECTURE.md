# PrivateInbox security architecture

## Current design

- The browser uses same-origin `/api` routes only.
- Provider credentials are read only by the server from environment variables.
- A single private password protects access; there is no public registration.
- The server issues a seven-day HTTP-only, SameSite=Strict cookie containing a
  random 256-bit token. Only its SHA-256 hash is stored in SQLite; logout revokes
  the token. Production cookies are Secure.
- State-changing browser requests require a custom same-origin request header.
- Login attempts and outbound sends have per-IP in-memory rate limits.
- SQLite stores message metadata; message bodies are encrypted using
  AES-256-GCM with a key derived from the server-only `SESSION_SECRET` via HKDF.
- Twilio inbound webhooks are checked against the configured exact callback URL
  and the `X-Twilio-Signature` header. Duplicate provider message IDs are ignored.
- Production responses include restrictive security headers.

## Server-only secrets

Required:
- `INBOX_PASSWORD`: at least 12 characters; use a unique random password.
- `SESSION_SECRET`: at least 32 random bytes, kept private. It derives the
  message encryption key via HKDF.

Optional provider configuration:
- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_FROM_NUMBER`
- `TWILIO_WEBHOOK_URL`

Do not place secrets in `VITE_*` variables, frontend bundles, browser storage,
Git commits, screenshots, or application logs.

## Operational requirements

- Use HTTPS only and one server instance for the current SQLite/in-memory
  rate-limit implementation.
- Attach persistent storage at `/var/data` and set
  `DATABASE_PATH=/var/data/privateinbox.sqlite`.
- Back up the database and `SESSION_SECRET` together. Losing or rotating the
  secret makes existing encrypted message bodies unreadable; sessions are stored
  separately as hashed tokens in SQLite and expire or revoke independently.
- Restrict access to the hosting dashboard and its environment variables.
- The current implementation stores message bodies encrypted, but phone numbers
  and message metadata remain visible in the database.
- Rate-limit counters are in memory and reset on restart; they are a basic
  safeguard, not a replacement for edge-level abuse protection.

## Provider status and limitations

The server now uses a provider adapter contract with a Twilio implementation.
No provider credentials or number are configured; adding another vendor still
requires its own adapter and signature-validation tests. The earlier SignalWire number setup showed incoming SMS
disabled, so it is not a usable integration. Do not purchase or configure a
number until inbound SMS, recurring price, exact-number selection, and mainland
China payment support are verified.

A virtual/VoIP number may be rejected by third-party platforms. This project
does not promise acceptance by TikTok or any other service.

## Remaining work

- CI verifies the frontend build, server syntax, login, access control, and logout revocation.
- CI also tests AES-GCM round trips, wrong-key rejection, and legacy plaintext compatibility.
- Add provider abstraction before supporting another SMS vendor.
- Add a verified provider integration and test inbound/outbound SMS.
- Review backup/restore and operational monitoring before production use.
