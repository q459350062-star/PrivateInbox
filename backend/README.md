# PrivateInbox

Private, single-owner SMS inbox with a mobile web interface and a server-side
SignalWire webhook receiver. Provider credentials never belong in browser code.

## Deploy as a Render Web Service

Set the service root directory to `backend`.

- Build command: `pip install -r requirements.txt`
- Start command: `uvicorn main:app --host 0.0.0.0 --port $PORT`
- Attach a managed PostgreSQL database and use its internal URL as `DATABASE_URL`.

## Required environment variables

- `DATABASE_URL`: Render PostgreSQL internal connection string.
- `INBOX_PASSWORD`: unique password of at least 16 characters.
- `SESSION_SECRET`: at least 32 random bytes, encoded as a string.
- `SIGNALWIRE_SIGNING_KEY`: Project Signing Key from SignalWire API Credentials.
- `SIGNALWIRE_WEBHOOK_URL`: exact public URL configured for inbound SMS.
- `APP_ORIGIN`: exact HTTPS origin of this web service, without a trailing slash.

The app is served at `/`; API routes are under `/api`. The webhook endpoint is
`/webhooks/signalwire`. Keep this service private to your own use and do not
enable public signup.

## Registering a number

After deployment, add only a number you own and have confirmed can receive SMS:

```sql
INSERT INTO inbox_numbers (phone_number, label)
VALUES ('+1YOURNUMBER', 'Primary');
```

Configure the number's inbound-message webhook to the exact
`SIGNALWIRE_WEBHOOK_URL`. The endpoint validates SignalWire's signature before
storing anything, rejects unregistered destination numbers, and deduplicates
provider message IDs.

## Current limitations

- The 30-day retention purge is opportunistic: it runs when messages are read
  or a webhook is received. It is not a scheduled exact-deadline deletion job.
- Login form parsing is limited to 8 KiB and rejects duplicate fields.
- Login throttling is process-local and intended for a single web instance;
  it is not shared across multiple instances.

- The inbox UI currently supports viewing, filtering, refreshing, and copying
  verification codes. It does not send messages.
- The existing React/Twilio application remains separate and must not be
  publicly deployed with provider credentials in the browser.
- A number shown as SMS-disabled cannot receive SMS. Verify inbound SMS with
  SignalWire and a separate phone before registering it.
