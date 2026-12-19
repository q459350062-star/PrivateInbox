# PrivateInbox API

Single-owner API for an authenticated SMS inbox. Provider credentials stay in
server environment variables; they must never be added to Vite variables or
browser storage.

## Required environment

- `DATABASE_URL`: Render PostgreSQL connection string.
- `INBOX_PASSWORD`: a unique, long password used only for this inbox.
- `SESSION_SECRET`: at least 32 random bytes, encoded as a string.
- `SIGNALWIRE_SIGNING_KEY`: Project Signing Key from SignalWire API Credentials.
- `SIGNALWIRE_WEBHOOK_URL`: exact public webhook URL configured in SignalWire.
- `APP_ORIGIN`: exact HTTPS origin of the frontend, without a trailing slash.

## Run

```sh
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 10000
```

## Initial number registration

After the database is created, add only numbers you own and have verified for
inbound SMS:

```sql
INSERT INTO inbox_numbers (phone_number, label)
VALUES ('+1YOURNUMBER', 'Primary');
```

The webhook verifies SignalWire's signature before parsing or storing a message,
rejects unregistered destination numbers, and deduplicates provider message IDs.

## Important status

This API is not yet connected to the existing React interface. Do not expose
the current frontend's direct Twilio credential flow publicly. SignalWire
numbers marked SMS-disabled cannot receive SMS; enable inbound SMS and test
with a separate phone before registering a number here.
