

# Chat Application

A real-time chat application with public rooms, private conversations, user-created game rooms and peer-to-peer audio/video calls. It is a single TypeScript codebase: a React single-page client and a Node.js server (Express + Socket.IO) that stores its data in MongoDB.

<img width="1837" height="965" alt="chat-app1" src="https://github.com/user-attachments/assets/633a127c-2c81-4477-a702-98c81d6dc446" />

## Contents

- [Features](#features)
- [Technology](#technology)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Architecture](#architecture)
- [Server design](#server-design)
- [Client design](#client-design)
- [Real-time protocol](#real-time-protocol)
- [Data model](#data-model)
- [Security](#security)
- [Scalability design](#scalability-design)
- [Project structure](#project-structure)
- [Known limitations](#known-limitations)

## Features

**Accounts and sessions**
- Registration with a username (1–10 characters: letters, digits, `_`, `-`; unique ignoring case) and a password (6–256 characters).
- Sign-in, sign-out and automatic session resume after a page refresh.
- One live session per account: signing in somewhere else ends the older session and tells it why.
- Profile page with an avatar choice (Mario, Wario or Mushroom).
- Administrators (set in the database only) can write in read-only rooms.

**Chat**
- Three areas, each its own Socket.IO namespace:
  - **Home**: the common rooms *General*, *Support* and *Announcements*. *Announcements* is read-only except for administrators.
  - **DMs**: private conversations between two users.
  - **Games**: the common room *Lobby*, plus rooms that users create. A created room is public or private; a private room needs a password to join.
- Message history loaded a page (50 messages) at a time, with "Load older messages".
- Unread counts for every room and conversation, kept on the server so they survive refreshes and new devices.
- Online status and "in a call" status of users.
- Members list for the open room.
- Messages are sent with an acknowledgement; if the server does not answer, the text stays in the input and can be sent again without creating a duplicate.

**Calls**
- Audio and video calls between two users in a DM, using WebRTC. The server only carries the signalling (offers, answers, ICE candidates); media goes directly between the browsers.
- Ringing, answering, declining, cancelling and hanging up, with clear reasons when a call cannot start (offline, busy, and so on).
- One call per user at a time, enforced by the database.

**Resilience**
- A dropped connection does not sign the user out. A banner shows that the client is reconnecting, drafts and the selected room stay, and on reconnect the client asks only for what changed while it was away.
- Temporary server errors are retried with a growing delay.

## Technology

| Area | Technology |
|---|---|
| Client | React 19, React Router 7, Vite 7, TypeScript 5.9, `rc-textarea` |
| Server | Node.js (20.19+ or 22.12+), Express 5, Socket.IO 4, HTTPS |
| Database | MongoDB through Mongoose 9 |
| Calls | WebRTC (browser API); public STUN servers, no TURN server |
| Tooling | `tsx` runs the TypeScript server directly, ESLint, nodemon, Docker |

## Getting started

### Requirements

- Node.js 20.19+ or 22.12+ (the Docker image uses Node 24)
- A running MongoDB
- A TLS certificate and key. The server speaks HTTPS itself, also in development. For local work a self-signed pair is enough:
  ```bash
  openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=localhost \
    -keyout privkey.pem -out fullchain.pem
  ```

### Run locally

1. Install dependencies: `npm install`
2. Create `config.env` (see [Configuration](#configuration)) and put `privkey.pem` and `fullchain.pem` in the folder named by `CERTIFICATE_LOCATION` (the project folder by default).
3. Start: `npm run dev`

`npm run dev` rebuilds on every change and serves the built client from the same Express server; there is no separate Vite dev server. Open `https://localhost:<PORT>`.

### Scripts

| Script | What it does |
|---|---|
| `npm run dev` | nodemon: type-check (`tsc -b`), build the client (`vite build`), start the server with `tsx` |
| `npm run build` | Type-check and build the client into `dist/` |
| `npm run lint` | ESLint |
| `npm run production` | Start the server with `NODE_ENV=production` on port 8181 |

### Run with Docker

The `Dockerfile` builds the client and starts the server. `compose.yaml` maps host port 443 to container port 8181, reads `config.env`, and mounts `/etc/letsencrypt` read-only so the server can use Let's Encrypt certificates:

```bash
docker compose up -d --build
# after each certificate renewal:
docker compose restart chat
```

Keep `config.env` out of the image (list it in `.dockerignore`): compose supplies it at run time.

### Database changes at start-up

On start the server creates its indexes, seeds the namespaces and the common rooms, and runs one-time migrations that bring an older database up to date (room members moved to their own collection, conversations built from private messages, per-room last-message times). Each migration is safe to run again if interrupted, but they change the data: **back up the database before upgrading**. Every start also marks all users offline and clears call offers, because both belong to the previous process.

## Configuration

Settings come from `config.env` (loaded with `dotenv`) and the environment.

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URI` | yes | MongoDB connection string |
| `SESSION_SECRET` | yes | Key that signs session tokens, at least 32 characters (`openssl rand -hex 32`). The server refuses to start without it. |
| `URL` | production | The public address, e.g. `https://chat.example.com`. It is the only origin allowed to open socket connections and the place unknown paths are redirected to. |
| `PORT` | no | Listening port (default 8181) |
| `CERTIFICATE_LOCATION` | no | Folder with `privkey.pem` and `fullchain.pem` (default `.`) |
| `TRUST_PROXY_HOPS` | no | Number of reverse proxies in front of the server (0–10, default 0). Set it only when the proxies exist: it decides which address the rate limits use. |
| `LOG_CLIENT_IPS` | no | `true` logs the address used for rate limiting, to check proxy settings |
| `NODE_ENV` | no | `production` in Docker; `development` for `npm run dev` |

To make a user an administrator, set the role in the database; the application cannot grant it:
```js
db.users.updateOne({ username: "alice" }, { $set: { role: "admin" } })
```

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI[React pages and components]
        Store[(Chat store)]
        Ctx[Contexts: Socket, Multiplex, Room, User]
        RTC[WebRTC service]
        UI --> Store
        UI --> Ctx
        Ctx --> Store
        Ctx --> RTC
    end

    subgraph Server["Node.js server (one HTTPS process)"]
        HTTP[Express: static files, /register, /session]
        IO[Socket.IO: main socket + /home /dm /games]
        Ev[Event handlers]
        Svc[Services]
        Dao[DAOs]
        HTTP --> Svc
        IO --> Ev --> Svc --> Dao
    end

    DB[(MongoDB)]
    Dao --> DB
    Ctx -- "HTTPS (JSON)" --> HTTP
    Ctx -- "WebSocket" --> IO
    RTC <-- "media (peer to peer)" --> RTC2[Other browser]
```

The server is one process that serves three things: the built client (static files), a small JSON API for registration and sign-in, and the Socket.IO server for everything real-time. The client holds the chat state in one store and talks to the server over one connection that carries four Socket.IO namespaces.

### Connections

A signed-in client has one network connection (the Socket.IO "manager") shared by four sockets:

| Socket | Used for |
|---|---|
| main (`/`) | Session, initial data, user status, profile updates, presence subscriptions |
| `/home` | Messages and history of the common rooms |
| `/dm` | Private messages, conversations, call signalling |
| `/games` | Game rooms: creating, joining, leaving, messages |

Every socket authenticates with the session cookie, which the browser sends with the connection. Separate namespaces keep each area's handlers, rooms and rate limits apart.

## Server design

The server is layered. Each layer only talks to the one below it:

```
routes / events      what arrives (HTTP request, socket event): validate, rate limit, answer
   ↓
controllers          HTTP only: sign-in, sign-out, registration
services             rules that span several records (who may read a room, what a new client needs)
   ↓
DAOs                 every database query lives here
   ↓
schemas              Mongoose models and indexes
```

### Sign-in and sessions

1. `POST /session` checks the password (scrypt hash, constant-time comparison; a dummy hash is checked for unknown users so timing does not reveal which names exist) and starts a **session**: a new random session ID stored on the user.
2. The server answers with an **httpOnly, Secure, SameSite=Strict `__Host-session` cookie** holding an HMAC-signed token (user ID, session ID, expiry; valid 24 hours). Scripts on the page cannot read it.
3. The client then connects its sockets. Each socket's middleware verifies the token **and** that its session ID is still the user's current one, so a replaced or ended session cannot open new connections. The user ID always comes from the token, never from anything the client claims.
4. Signing in again replaces the session: the older connections are told (`session-replaced`) and closed. Signing out ends the session, closes all of its connections and clears the cookie. Open connections are also closed when the token expires.

The client never sees the token. It keeps only a hint in `sessionStorage` ("this tab was signed in") so a refresh tries to resume instead of showing the sign-in page; the server decides whether the cookie is still valid.

### Event handlers

Handlers register through `safeOn`, which logs failures instead of crashing the process, and answer through `sendAck`, which tolerates clients that send no acknowledgement callback. Nothing the client sends is trusted: the server builds each message itself (sender, date and type come from the server; the client only supplies recipient and text), checks types and lengths, and checks membership before reading or writing a room.

| File | Responsibility |
|---|---|
| `mainEvents` | Marks users online/offline, sends initial data or a reconnect sync, profile updates |
| `commonEvents` | Joins a connecting socket to its rooms, sends what it missed |
| `homeEvents`, `gamesEvents`, `dmEvents` | Messages and room actions of each namespace |
| `historyEvents` | Message history pages and "mark as read" |
| `webRtcEvents` | Call signalling |

### Rooms, members and messages

- **Rooms** (Home and Games) and their **memberships** are separate collections. The four common rooms store no memberships at all: everybody is a member of them. Only user-created rooms have membership documents.
- A message is stored once, then sent to the Socket.IO room of its recipients. A client may send the same message again after a missing acknowledgement; a per-sender `clientId` with a unique index makes that harmless (the second attempt is recognised, not stored or sent again).
- Messages have indexes for the two access patterns: all messages of a room, and the messages between two users.

### Conversations and unread counts

- **Conversations** (DMs) have one document per user and conversation: partner, last-message time and an unread counter. A new message upserts both users' documents (increasing the recipient's counter). Loading all of a user's conversations is therefore one query plus one batched lookup of the partners' names.
- **Rooms** record when they last had a message, and each user has a **read marker** per room. At sign-in the server finds the rooms whose last message is newer than the user's marker (one query for all markers) and counts messages only in those rooms, up to 100.
- Clients send `mark-read` when the user looks at a room or conversation, which moves the marker (or resets the counter). A room without a marker gets one at the time the user was last active, so a room that was never opened does not start counting from zero at every sign-in.

### Presence

Status changes (online, offline, in a call, avatar) are not broadcast. A client tells the server which users it is currently showing (the members of the open room and its conversation partners) and the server joins its main socket to one Socket.IO room per such user. Changes are collected for one second and sent as **one batch per client**. Opening a room is answered with the current state of its members. Registrations are the one exception: a new user is announced to everyone.

### Calls (WebRTC signalling)

The server relays offers, answers and ICE candidates between the two users and keeps one **offer document** per call in the database. A unique index over the participants of each offer guarantees a user is in only one call: saving fails atomically if the caller or the callee is already in another one, which also resolves two users calling each other at the same moment. Events of one socket are processed in order (an ICE candidate is never handled before its offer), calls are rate limited per caller, per caller/callee pair and per callee, and a dropped connection ends the user's call and tells the other side.

### Reconnecting

When a connection drops, the client keeps its state and remembers the last time it heard from the server (socket pings count). On reconnect it presents that time in the handshake, and the server sends **only what changed since**:

- the main socket: users who registered meanwhile and the signed-in user;
- each namespace socket, after it has rejoined its rooms (so nothing falls in between): rooms that are new or whose members changed, and new messages (at most 500).

If more than 500 messages are missing, the client drops its fetched history for that namespace and fetches it again when a room is opened. A page refresh, or an absence of more than 24 hours, loads everything again.

### Rate limiting and abuse control

In-memory counters (the server is a single process) limit: sign-in attempts (per address, and per address and username, never per username alone, so nobody can lock another user out), registrations, room-password guesses, room creation, joining and leaving rooms, calls, and **messages per user** (10 per 10 seconds, 600 per hour, 2000 per day, shared by all namespaces). Each socket also has an event-rate cap, and message size is capped (2,000 characters; 100 KB per socket packet).

## Client design

### State: one store

All chat state (users, namespaces, rooms, messages, the selected room, read markers, last room error) lives in one **immutable external store** (`createStore`, read with `useSyncExternalStore`). Every update returns new objects for what changed, and components subscribe to the slice they need through small hooks in `hooks/useChat.ts`. A component that only needs an action does not re-render when a message arrives.

Rooms are loaded without messages. The store tracks per room whether its newest page has been fetched, whether older messages exist, and where the next page starts. Live messages are merged with fetched pages without duplicates.

### Contexts

| Context | Holds |
|---|---|
| `UserProvider` | The signed-in user, derived from the store |
| `SocketProvider` | The main socket: sign-in, sign-out, connection status, resume, reconnect and retry logic, session-ended handling |
| `MultiplexProvider` | The namespace sockets and their events, call state and the WebRTC lifecycle |
| `RoomProvider` | Chat actions (send, join, leave, create, change room) with acknowledgements and timeouts; they read the current state when they run, so they keep a stable identity |

### Services (no React)

| Service | Responsibility |
|---|---|
| `webRtcService` | Peer connection, media streams, offers/answers, ICE handling |
| `historyService` | Fetching message pages |
| `presenceService` | Telling the server whom to send status changes of |
| `readService` | Sending `mark-read` while a room is visible |
| `syncCursor` | Remembering from when a reconnecting socket may be missing changes |
| `namespaceRetry` | Reconnecting a namespace socket that the server refused |
| `sessionCookieRemoval` | Making sure a sign-out really removes the cookie, retrying across refreshes and tabs |

### Pages and routes

| Route | Page |
|---|---|
| `/` | Landing page: sign-in and registration forms (redirects to `/rooms` when signed in) |
| `/rooms` | The chat: namespace menu, room or conversation list, messages, member list |
| `/profile` | Avatar selection |

`App` wraps every page in the providers, the header, a reconnect banner and the **call panel**. The call panel is rendered once, in `App`, so a call continues while the user navigates. A route-level error boundary around the pages keeps the providers (sockets, rooms, user) mounted if a page throws, so a call goes on and nobody is signed out; the outer boundary is only the last resort.

### UI behaviour worth knowing

- A send, join or create action disables its control while in flight and is guarded against double activation with a synchronous ref.
- IME composition (Chinese, Japanese, Korean) is respected: Enter confirms a candidate instead of sending.
- During a call the user stays in the conversation: room switching and the profile page are locked.
- Layout adapts to mobile with a tabbed header.

## Real-time protocol

### HTTP

| Request | Purpose |
|---|---|
| `POST /register` | Create an account (JSON only) |
| `POST /session` | Sign in; sets the session cookie |
| `DELETE /session` | Sign out; clears the cookie |

Only JSON bodies are parsed, on purpose: a form post from another site cannot be turned into a sign-in on the visitor's behalf.

### Socket events

Events are named in `src/serverApplication/utils/constants.ts`; the main ones:

| Socket | Event | Direction | Purpose |
|---|---|---|---|
| main | `namespaces` | server → client | Initial data: namespaces with rooms (no messages), signed-in user, all users, server time |
| main | `sync` | server → client | After a reconnect: new users and the signed-in user |
| main | `watch-users` | client → server (ack) | Choose whose status changes to receive; answered with their current state |
| main | `presence-update` | server → client | A batch of user changes |
| main | `user-updated` | both | Profile change; also announces a new user |
| main | `session-replaced`, `server-error` | server → client | The session ended, or data could not be loaded |
| namespaces | `sync` | server → client | After a reconnect: changed rooms and new messages |
| namespaces | `get-history` | client → server (ack) | A page of messages (`before` cursor) |
| namespaces | `mark-read` | client → server | The user has seen a room or conversation |
| namespaces | `missed-messages` | server → client | Messages sent between loading the data and joining the rooms |
| home, games | `chat-message` | both (ack) | Room messages |
| games | `create-room`, `change-room`, `leave-room` | client → server (ack) | Room management |
| games | `update-rooms`, `update-custom-game-room`, `user-joined`, `user-left` | server → client | Room and membership changes |
| dm | `private-message`, `create-room` | client → server (ack) | DMs |
| dm | `new-offer`, `new-answer`, `deny-call`, `end-call`, `new-offer-cancelled`, `new-offer-awaiting`, `answer-response`, ICE candidate events | both | Call signalling |

Client requests that need an answer use acknowledgements with a 5–10 second timeout, so no action waits forever.

## Data model

| Collection | Key fields | Notes |
|---|---|---|
| `users` | `username` (unique, case-insensitive), `password` (scrypt hash), `avatar`, `online`, `inCall`, `role`, `sessionId`, `lastActive` | `sessionId` is the current session |
| `namespaces` | `_id` (0 Home, 1 DMs, 2 Games), `name`, `endpoint`, `image` | Seeded at start |
| `rooms` | `name` (unique, case-insensitive), `namespaceId`, `private`, `password` (hash), `lastMessageAt`, `changedAt` | `changedAt` is what a reconnecting client asks for |
| `memberships` | `roomId`, `userId` (unique pair) | Not stored for the common rooms |
| `messages` | `from`, `to` (room ID, or user ID for a DM), `public`, `text`, `date`, `clientId` | Unique `(from, clientId)` makes resends harmless |
| `conversations` | `userId`, `partnerId` (unique pair), `lastMessageAt`, `unread` | One per user and conversation |
| `readmarkers` | `userId`, `roomId` (unique pair), `readAt` | |
| `offers` | `offerer`, `answerer`, SDP offer/answer, ICE candidates, `participants` | A unique index on `participants` allows one call per user |
| `migrations` | one document per finished one-time migration | |

Mongoose is configured with `sanitizeFilter`, so any `{ "$ne": ... }` that reaches a filter from user input is treated as a value, not an operator; operators written in the server's own code are marked `mongoose.trusted`.

## Security

- **Sessions**: signed token in an httpOnly, Secure, SameSite=Strict, `__Host-` cookie; server-side session ID checked on every connection; 24-hour expiry; replaced or ended sessions stop working at once.
- **Passwords**: scrypt with a random salt and constant-time comparison; limits on length; uniform timing for unknown users.
- **CSRF and cross-site WebSocket hijacking**: SameSite=Strict cookie, an `Origin` check on connection requests, JSON-only parsing, a CORS allow-list of one origin.
- **Open redirects**: unknown paths are redirected to the configured address, never to a host taken from the request.
- **Authorization on the server**: membership is checked before reading history, joining, sending or marking a room read; private-room member lists are hidden from non-members; read-only rooms check the user's role; a client cannot create rooms outside Games.
- **Injection**: `sanitizeFilter`, type checks (`assertString`, typed event arguments) and whitelisted user fields (the password hash and session ID are never loaded for ordinary lookups).
- **Information hiding**: the administrator flag and last-seen times are sent only to the user they belong to; errors that are not meant for users are logged, and the client gets a generic message.
- **Abuse**: the rate limits above; bounded stored data (ICE candidate caps, message length, packet size).
- **Process**: unhandled errors are logged; an uncaught exception exits so Docker restarts a clean process.

## Scalability design

What has been done:

- **Data on demand**: rooms and conversations are sent without messages; histories are fetched a page at a time; unread counts come with the room list.
- **Few queries**: loading conversations is two queries, and unread counts are only counted for rooms with news. Memberships and read markers are indexed collections.
- **Targeted, batched presence**: status changes go only to clients that show the user, once a second.
- **Reconnects send changes only**, not everything.
- **No unbounded arrays** in documents (membership and conversations are their own collections).

What is still single-process (so the application currently runs as **one server process**): rate limits, message budgets and the presence batcher are in memory; start-up marks all users offline and clears all calls; Socket.IO events reach only clients on the same process. Running several servers needs the Socket.IO Redis adapter, shared rate-limit and presence state, a one-time start-up job, and sticky sessions (or WebSocket-only transport). Other open items: paging the member and user lists, retention of old messages, a TURN server for calls, and load testing.

## Project structure

```
app.ts                           Express + HTTPS + Socket.IO setup
server.js                        Connects to the database, initialises, listens
config.env                       Settings (not committed to the image)
Dockerfile, compose.yaml         Container build and run
src/
  main.tsx, App.tsx, routes.ts   Client entry, layout, routes
  types.ts                       Types shared by client and server
  socket-client.js               The sockets and the session hint
  pages/                         Landing, Rooms, Profile, Error
  components/                    UI: forms, headers, lists, chat, modals, call panel
  contexts/                      Socket, Multiplex, Room and User providers
  hooks/                         Hooks over the contexts and the store
  clientApplication/
    stores/                      createStore, chatStore
    services/                    webRtc, history, presence, read, syncCursor, retries
    utils/                       Small helpers (keyboard)
  serverApplication/
    controllers/                 HTTP: sign-in/out, registration
    routes/                      Express routers
    middleware/                  Socket authentication, request checks
    events/                      Socket event handlers per namespace
    services/                    Cross-record rules
    dao/                         Database access
    schemas/                     Mongoose models and indexes
    utils/                       Constants, rate limits, sessions, presence, sync helpers
    errors/                      AppError and friends
```

## Known limitations

- Runs as a single server process (see above).
- Calls use STUN only; users behind some strict networks cannot connect without a TURN server.
- The list of all users, and the member lists of non-common rooms, are still sent in full at sign-in.
- Old messages are never deleted.
- A message limit slows storage growth but does not cap it, and its counters reset on a server restart.
- The repository contains no automated tests yet.
