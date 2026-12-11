# tous

Express API written in plain JavaScript (ES Modules) with MongoDB via mongoose.

## Requirements

- Node.js 20.19+
- MongoDB replica set or sharded cluster (transactions are required)

```env
PORT=5000
MONGO_URI=mongodb://localhost:27017/my_database?replicaSet=rs0
JWT_ACCESS_SECRET=replace-with-a-random-secret-at-least-32-bytes
SELFIE_STORAGE_DIR=/absolute/path/to/private/selfies
TURN_PUBLIC_HOST=turn.example.com
TURN_SHARED_SECRET=replace-with-a-random-secret-at-least-32-bytes
TURN_PORT=3478
GOOGLE_APPLICATION_CREDENTIALS=/absolute/path/to/firebase-service-account.json
```

The selfie directory must be owned by the application user, private (`0700`),
and outside the web root. Back it up and define an appropriate retention policy.
The selfie upload validates an image and its submission time, **not** liveness
or identity. The application rejects a standalone MongoDB server at startup;
initialize a replica set before connecting. Existing started rooms without
persisted rounds require migration before using the new scheduler.

## Run

```bash
npm install
npm run dev   # nodemon, auto-restarts on changes
npm start     # plain node
npm test      # MongoDB integration tests are skipped unless TEST_MONGO_URI is set
```

## API

| Method | Route                    | Body                                |
| ------ | ------------------------ | ----------------------------------- |
| POST   | `/api/auth/signin`       | `{ email, password }`               |
| POST   | `/api/auth/refresh`      | `{ refreshToken }`                  |
| POST   | `/api/auth/signout`      | `{ refreshToken }`                  |
| POST   | `/api/auth/signup`       | `{ fullName, email, password, confirmPassword }` |
| POST   | `/api/auth/verify-email` | `{ email, otp }`                    |
| POST   | `/api/pools` | Create a pool (Bearer token required) |
| GET    | `/api/pools/available` | List available pools |
| POST   | `/api/pools/:poolId/register` | Register for a pool |
| GET    | `/api/pools/registered` | List confirmed registrations and current rooms |
| POST   | `/api/pools/:poolId/selfie` | Upload raw JPEG, PNG or WebP (maximum 5 MB) |
| GET    | `/api/pools/:poolId/rooms/:roomId/ice` | Get short-lived ICE credentials during a call |
| POST   | `/api/pools/devices` | Register `{ "token": "...", "platform": "android" }` for push |
| DELETE | `/api/pools/devices` | Remove the current user's `{ "token": "..." }` |
| POST   | `/api/pools/:poolId/rooms/:roomId/likes` | Like a participant: `{ "userId": "..." }` |
| GET    | `/api/pools/matches` | List mutual matches |

Swagger documentation is served at `/api-docs` and opens in your default browser
when the server starts.

Sign-in requires a verified account and returns an access token (15-minute default)
and a rotating refresh token (7-day default), along with the user's `id`, `fullName`,
and `email`. Set `JWT_ACCESS_SECRET` to a random secret of at least 32 bytes.
`ACCESS_TOKEN_TTL_SECONDS` and `REFRESH_TOKEN_TTL_SECONDS` optionally override the
token lifetimes. Refresh tokens are stored hashed in MongoDB and invalidated when
rotated or signed out. A signed-out access token remains valid until its short
expiration because access tokens are stateless.

Signup stores a pending verification (OTP, 10 min expiry) in MongoDB and emails the
code via SMTP (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` in `.env`); without
SMTP config the OTP is printed to the server log. A successful verify-email moves the
record into the `users` collection with `isVerified: true`.

## Pools and Flutter

Users may register and enter a waiting room before the start. At 30 minutes
before the start, waiting users without a new selfie are removed; the selfie
endpoint accepts authenticated uploads from that time onwards. Only confirmed
registrations can enter. Rooms start at or after the pool start when they have
five men and five women. Each room has five ten-minute rounds, with a different
partner each round. The pool closes when its last active room finishes, or
30 minutes after its start if no room has started. Incomplete rooms are closed.
Disconnects release waiting seats but preserve started-room seats and round
timers. Registration remains open until the pool closes.

Paid registration currently creates a **pending** reference. A payment provider
and verified payment callback are not implemented; paid users cannot enter until
that integration marks their registration paid. Do not mark payments paid
without verifying them with the provider.

### Socket protocol

Connect Socket.IO with an access token in `auth.token` or an Authorization
Bearer header. Emit `room:join` with `{ "poolId": "..." }`; listen for
`room:joined`, `room:waiting_update`, `room:selfie_required`, `room:started`,
`room:closed`, `room:completed`, `pool:activated`, `pool:completed` and
`room:error`. Emit `room:leave` to leave. `room:joined.round` is populated on
an active-room join/reconnect.

`call:round` contains `roomId`, one-based `round`, `startsAt`, `endsAt`,
`partnerId`, and `initiator`. Set up a fresh audio WebRTC peer connection,
fetch the ICE servers above, and exchange the following events:

- `call:ready`: `{ roomId, round }`
- `call:offer` / `call:answer`: `{ roomId, round, body: { type, sdp } }`
- `call:ice`: `{ roomId, round, body: RTCIceCandidateInit }`

The server relays signals only to the current partner, adding `senderId`.
Stale-round signals are rejected via `call:error`. Each client should send
`call:ready` after preparing its peer connection; on a partner's readiness or
reconnection, respond with readiness once so the designated initiator can
create a new offer. End the old peer connection at `endsAt` and prepare for
the next `call:round`. A reconnecting user should emit `room:join` again and
use the returned current round and remaining time.

Register each Flutter device's FCM token, refresh it when Firebase rotates it,
and remove it on sign-out. The backend queues selfie-window and round-start
notifications using Firebase Application Default Credentials. Flutter must
create the Android `calls` notification channel and implement notification
handling, permissions, microphone access and WebRTC. FCM notifications alone
do not implement native incoming-call UI or guarantee terminated-app ringing;
iOS APNs/CallKit and Android native call integration still require Flutter and
platform work. Firebase credentials and APNs configuration are not included.

### TURN

Deploy [docker-compose.turn.yml](./docker-compose.turn.yml) on a public Linux
host. Copy [turnserver.conf.example](./turnserver.conf.example) to
`turnserver.conf`, restrict it to the server user, and replace the placeholders
with the public IP, hostname and a random secret. Set the same secret and public
hostname in the API environment; never commit either configuration or the
Firebase credentials. Open TCP and UDP port 3478 and UDP ports 49160–49200 in
the host and cloud firewalls. Start with
`docker compose -f docker-compose.turn.yml up -d`. The 41-port relay range limits concurrent calls; expand it in both
configuration and firewall for production capacity. This example does not
configure TLS/TURNS; add a certificate and TLS listener if required.

The ICE endpoint issues one-hour, HMAC-based TURN credentials only to an
authenticated participant in an active round. The Flutter app and public TURN
host are separate deployments and must be tested on real mobile networks.

To run MongoDB-backed tests against an isolated replica set, set
`TEST_MONGO_URI` to its connection string and run `npm test`. Tests create and
drop their own databases with `tous_*_test_` prefixes.