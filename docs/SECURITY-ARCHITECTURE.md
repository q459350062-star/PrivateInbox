# PrivateInbox security architecture and migration plan

## Objective

Turn the inherited Twilio-oriented web client into a private, single-user SMS
inbox. Preserve the useful chat UI while moving all provider access behind a
server-side API. The browser must never receive a provider Account SID,
Auth Token, API key, or signing secret.

## Audit findings

The inherited code is not safe to deploy with real provider credentials:

- `src/context/TwilioProvider.tsx` reads SID/Auth Token from browser storage
  for unauthenticated sessions and passes credentials to the client.
- The authenticated flow retrieves provider credentials and also passes them
  into the browser-side client.
- `src/services/twilio-raw-client.ts` makes direct browser requests to
  `api.twilio.com` using HTTP Basic authentication.
- The pagination client also sends the credentials from the browser.

These paths must be removed, not merely hidden behind UI changes.

## Target architecture

1. **Browser UI**
   - React UI communicates only with this project's backend.
   - No provider SDK credentials, provider API calls, or secrets in localStorage.
   - Keep the app usable on narrow iPhone screens.

2. **Private backend**
   - Authenticated API routes for listing numbers, listing messages, and sending
     messages.
   - Provider adapter interface isolates provider-specific APIs.
   - Provider credentials are read only from server environment secrets.
   - Validate inputs, enforce request limits, and rate-limit send operations.
   - Never log message bodies, verification codes, auth headers, or secrets.

3. **Inbound messages**
   - Provider webhook endpoint validates the provider signature against the
     original request URL and raw request body as required by that provider.
   - Reject invalid signatures; make webhook processing idempotent.
   - Persist only the data needed for the private inbox.

4. **Authentication and data**
   - Single-user access; no public self-registration.
   - Secure, HTTP-only, SameSite cookies; CSRF protection for state-changing
     requests.
   - Store messages in a database with access restricted to the authenticated
     user.
   - Encrypt provider credentials at rest if they are ever stored in the DB;
     prefer deployment secrets for the first version.

5. **Deployment**
   - Backend secrets belong in the hosting provider's secret/environment
     settings, never in GitHub, frontend build variables, or client bundles.
   - Use managed persistent database storage for message history.
   - HTTPS only; set restrictive CORS and security headers.

## Implementation sequence

- [x] Create an isolated working branch; leave `main` unchanged.
- [x] Record the browser credential exposure found in the inherited source.
- [ ] Map all frontend calls that currently depend on the Twilio client.
- [ ] Define backend API and provider adapter contracts.
- [ ] Implement backend authentication and private API routes.
- [ ] Replace browser provider calls with backend calls.
- [ ] Implement signed inbound webhook processing and persistence.
- [ ] Add tests for auth boundaries, webhook signatures, and send validation.
- [ ] Run typecheck, lint, build, and security review before deployment.

## Provider status

No SMS provider is configured for this project yet. The previous SignalWire
number setup showed inbound SMS disabled, so it must not be treated as a working
provider integration. Do not add provider secrets or purchase another number
until a provider is verified to support inbound SMS and the required payment
method.

## Safety boundary

This project is a personal inbox, not a public SMS activation or verification
bypass service. A virtual/VoIP number may be rejected by third-party services.
