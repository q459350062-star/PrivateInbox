# PrivateInbox Render deployment

No Render service or paid resource is created by this repository change.

## Web service

- Runtime: Node.js 22
- Build command: `npm install && npm run build`
- Start command: `npm start`
- Health check path: `/api/me`
- Use a single instance for the current SQLite database and in-memory rate limits.
- Attach a persistent disk mounted at `/var/data`.

## Required environment secrets

- `INBOX_PASSWORD`: unique random password, at least 12 characters.
- `SESSION_SECRET`: at least 32 random bytes. This signs sessions and derives
  the AES-256-GCM message encryption key.
- `DATABASE_PATH=/var/data/privateinbox.sqlite`
- `NODE_ENV=production`

Do not place any of these values in GitHub files, `VITE_*` variables, or the
frontend bundle. Use Render's secret environment-variable controls.

## SMS provider

Leave all `TWILIO_*` variables empty until a provider account and number have
been verified for incoming SMS. Once verified, configure the account SID,
auth token, sending number, and exact webhook URL in Render secrets. Configure
the same webhook URL at the provider.

The previous SignalWire number showed incoming SMS disabled; it is not a
working provider integration and should not be configured here.

## Before production

- Confirm HTTPS is active before using the login cookie.
- Verify the persistent disk is mounted and the SQLite file survives redeploys.
- Test login, logout, message encryption, outbound SMS, inbound signature
  validation, duplicate webhook handling, and backup restoration.
- Back up the database and `SESSION_SECRET` together. Without that secret,
  encrypted message bodies cannot be decrypted.
- Review hosting access controls and backup retention.
