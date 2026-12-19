# PrivateInbox rebuild plan

## Current state

The repository is a React/Vite frontend forked from a Twilio dashboard. It is not a self-contained SMS receiving service: its API client expects a separate backend at `VITE_API_URL`, and the current Twilio client authenticates directly from the browser using an Account SID and Auth Token.

## Security requirements for the rebuild

- Never put provider API tokens, signing secrets, or database credentials in Vite `VITE_*` variables or browser storage.
- Keep provider credentials on the server only.
- Verify every inbound provider webhook signature before accepting a message.
- Do not expose a public endpoint that lets arbitrary visitors read received SMS.
- Require authenticated access to the inbox; use secure, HTTP-only, same-site cookies.
- Store only messages addressed to numbers owned by this account.
- Add rate limits, request-size limits, structured error handling, and audit events.
- Treat verification codes as sensitive: redact them from application logs and provide configurable retention/deletion.

## Intended first release

1. Private, mobile-first inbox for 2–3 US numbers.
2. Receive inbound SMS and display sender, destination, body, and received time.
3. Search/filter by number and sender; mark messages read; copy code manually.
4. Provider adapter boundary so the app can support a carrier/API provider without coupling the UI to it.
5. Health endpoint and deployment instructions for Render.

## Provider gate — do not assume the selected number can receive SMS

A US number must explicitly have inbound SMS/MMS capability enabled by its provider. A voice-only number or a number with messaging disabled cannot receive SMS through application code. Before connecting a provider, verify the number's capabilities in its console and send a real test SMS from an independent handset.

For the previously selected SignalWire number, the console showed messaging disabled. Keep it disconnected until SignalWire confirms that SMS capability can be enabled for that exact number. Do not buy or reserve additional numbers during this phase.

## Deployment and secrets

The backend should run as a private or authenticated Render web service, with a managed PostgreSQL database. Configure secrets only in Render Environment settings. The frontend should call the backend over HTTPS and must not know provider credentials.

## Acceptance checks

- Invalid webhook signatures are rejected.
- Valid inbound SMS is persisted exactly once (provider message ID is unique).
- An unauthenticated visitor cannot list or fetch inbox messages.
- A signed-in user sees messages only for configured owned numbers.
- Provider secrets never appear in built frontend assets, browser storage, or logs.
- Deleting a message and applying retention policy remove stored message content.
