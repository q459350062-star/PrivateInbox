# PrivateInbox

A private, mobile-friendly SMS inbox project based on the open-source
[Twilio Frontend](https://github.com/pokulabs/twilio-frontend).

> **Status: security migration in progress.** The inherited frontend currently
> calls Twilio directly from the browser with account credentials. Do not deploy
> it with real credentials until the backend proxy migration is complete.

## Project goals

- A personal inbox with a clean interface that works well on iPhone Safari.
- Keep all provider credentials on the server; never expose them to browser code.
- Use a provider adapter so an SMS provider can be selected later.
- Protect inbox access with private, single-user authentication.
- Validate inbound webhooks and avoid logging message bodies or verification codes.

## Current status

- [x] Source copied into the `PrivateInbox` repository.
- [x] Security audit identified browser-side provider credential usage.
- [ ] Replace direct browser-to-provider calls with authenticated server API routes.
- [ ] Add verified inbound webhook handling.
- [ ] Add private single-user authentication and persistent storage.
- [ ] Add automated tests and deployment configuration.
- [ ] Select and verify an SMS provider that supports inbound SMS for the desired number.

## Important

The repository is a software project, not a phone-number provider. It does not
include a phone number or guarantee that any platform will accept a virtual/VoIP
number. No provider credentials or phone numbers should be committed to Git.

See [docs/SECURITY-ARCHITECTURE.md](docs/SECURITY-ARCHITECTURE.md) for the
migration plan.

## Attribution

The initial interface and application source are derived from
[pokulabs/twilio-frontend](https://github.com/pokulabs/twilio-frontend).
The upstream project is MIT-licensed; see [LICENSE](LICENSE).
