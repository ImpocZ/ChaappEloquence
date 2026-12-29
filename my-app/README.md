# Eloquence

## Local setup

Install Docker Desktop or Docker Engine with the Compose plugin and start Docker.
Docker builds the Vue frontend, runs the Node.js server and sets up PostgreSQL 17.
You can skip installing Node.js and PostgreSQL on your computer.

### 1. Get the project

If you downloaded a ZIP, extract it and open a terminal in the extracted folder.
To clone the repository instead, run these commands first.

```sh
git clone https://github.com/ImpocZ/ChaappEloquence.git
cd ChaappEloquence
```

Run the remaining commands from `my-app`. **Only copy the template on first setup.**
If you already have `server/.env`, keep it and skip to [rebuilding](#rebuild-after-changes).

```sh
cd my-app
docker compose version
cp server/.env.example server/.env
```

### 2. Configure sign-in and secrets

Edit `server/.env` and keep it out of Git. The template uses
`FRONTEND_ORIGIN=http://localhost:3001`. Register these exact callback URLs
with the providers and paste each app's credentials into the matching fields.

| Provider | Callback or redirect URI | Fields in `server/.env` |
| --- | --- | --- |
| [GitHub OAuth app](https://github.com/settings/applications/new) | `http://localhost:3001/callback` | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` |
| [Google OAuth client](https://console.cloud.google.com/apis/credentials) of type Web application | `http://localhost:3001/auth/google/callback` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |

Set `GIF_API_KEY` to your [KLIPY API key](https://docs.klipy.com/getting-started).
For a fresh database, generate five different random values and assign one each
to `PGPASSWORD`, `MIGRATION_PASSWORD`, `RUNTIME_PASSWORD`, `SECRET_KEY1` and
`SECRET_KEY2`. For example, run this command five times if you have OpenSSL.

```sh
openssl rand -hex 32
```

Keep these values across rebuilds. Compose sets the database host, port, name
and login for each service. Leave `TRUSTED_PROXIES` empty for localhost.

### 3. Start and verify

```sh
docker compose --env-file server/.env config --quiet
docker compose --env-file server/.env up -d --build
docker compose --env-file server/.env ps -a
```

Expect `db` to be healthy, `backend` to be running and both `provision` and
`setup` to exit with code 0. Setup creates the tables and general rooms
automatically. Open [Eloquence](http://localhost:3001) and sign in.

## Rebuild after changes

From `my-app`, run the following after editing Vue files, public assets or server
code. The backend image includes the compiled frontend.

```sh
docker compose --env-file server/.env up -d --build
docker compose --env-file server/.env ps -a
```

If startup fails, check the service logs.

```sh
docker compose --env-file server/.env logs --tail=100 db provision setup backend
```

To stop the stack and keep your database, run the following. Adding `-v`
would delete the database volume.

```sh
docker compose --env-file server/.env down
```

## Docker Compose

If you use `.env` in `my-app`, replace `server/.env` with `.env` in the commands above.
Local builds use the working tree for both setup and backend. To run a
published release instead, set `ELOQUENCE_IMAGE` to a matching image digest
and use `docker compose --env-file .env up --no-build --pull always`.

### Upgrade and database roles

Use a dedicated PostgreSQL 17 database. Before starting the updated stack,
keep the existing `PGPASSWORD` for the `chatting_app` administrator and add
two independent random single-line secrets, `MIGRATION_PASSWORD` and
`RUNTIME_PASSWORD`. Use a private Compose environment file outside the source
tree or supply the values through your deployment system. Keep the existing
volume. Build the new image for both jobs so setup applies migration 13
before the backend starts reading edit timestamps.

| Service | Database login | Responsibility |
| --- | --- | --- |
| `db` | `chatting_app` | Initializes PostgreSQL using the administrator password |
| `provision` | `chatting_app` | Prepares both logins and transfers existing Eloquence objects to the migration role |
| `setup` | `eloquence_migrator` | Applies checksummed migrations, seeds general rooms and grants application permissions |
| `backend` | `eloquence_runtime` | Handles chat, accounts and rate limits with restricted table and column access |

Compose runs these steps in order. Only the short-lived provisioning job
receives all three database passwords. It uses PostgreSQL's [password
prompt](https://www.postgresql.org/docs/17/app-psql.html) and SCRAM.
On later runs it checks existing credentials and leaves passwords unchanged.
Rotate a password in PostgreSQL and update its mounted secret together.

On the first upgrade, take a backup and stop older backends before switching
credentials. The provisioning script expects the original administrator to
own the existing Eloquence tables, enums and trigger function. It restricts
public schema creation and temporary table privileges in the dedicated
database. Setup refreshes access on the application tables, including removal
of previous public and runtime grants. Existing accounts, messages and the
migration history stay in place. Migration 11 adds request counters.
Migration 12 adds two nullable fields to login sessions for temporary approvals.
Migration 13 adds a nullable edit timestamp. Existing messages keep their
original content and show no edit label until the author changes them.

### Configuration

- Set `FRONTEND_ORIGIN` to the exact public browser origin, including the port
  when needed. Use `http://localhost:3001` for direct Compose access,
  `http://localhost:5173` for Vite, or the forwarded HTTPS origin for
  Codespaces or Kubernetes. Keep the frontend and API on the same origin.
- Set `GITHUB_CLIENT_ID`, `GOOGLE_CLIENT_ID`, `GITHUB_CALLBACK_URL` and
  `GOOGLE_CALLBACK_URL` for that deployment. Register the corresponding
  callback paths `/callback` and `/auth/google/callback` with the providers.
  An HTTPS deployment requires callbacks on the same HTTPS origin.
- Compose mounts `RUNTIME_PASSWORD` as the backend's `PGPASSWORD_FILE` alongside
  the two signing keys `SECRET_KEY1` and `SECRET_KEY2`, `GITHUB_CLIENT_SECRET`,
  `GOOGLE_CLIENT_SECRET` and `GIF_API_KEY`. Supply two independent, random
  signing keys and keep them consistent across replicas.
- For direct Node.js runs, give each process only its own environment.
  Use the role in the table for `PGUSER` and that role's password for
  `PGPASSWORD` or `PGPASSWORD_FILE`. Keep the administrator and migration
  credentials out of the server's dotenv file. Each secret supports either
  the variable or its corresponding `_FILE` path. Restart after rotation.

### HTTPS, Codespaces and Kubernetes

HTTP development is limited to `localhost`, `127.0.0.1` and `[::1]`.
For HTTPS, both signed cookies use the [`__Host-` prefix](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie#cookie_prefixes),
`Secure`, `HttpOnly`, `Path=/` and `SameSite=Lax`. Users on HTTPS will sign in
again once after the name change. The browser can return from an OAuth
provider through a top-level GET. The server still enforces the one-hour
session deadline and immediate logout.

- Terminate HTTPS at the ingress and overwrite `X-Forwarded-Proto` with the
  actual browser protocol. Set `TRUSTED_PROXIES` to a comma-separated list
  of the direct ingress IP addresses or restricted CIDRs. Restrict backend
  traffic to that ingress. Both HTTP and Socket.IO require the trusted peer
  to send the single value `https`. Enable WebSocket upgrades and use a TCP
  readiness probe for the internal port. See the [Express proxy guidance](https://expressjs.com/en/guide/behind-proxies/).
- With an `*.app.github.dev` origin the local Codespaces tunnel or Vite proxy
  is trusted over loopback by default. When Docker adds a network hop,
  configure the actual proxy address seen by the container. Avoid trusting
  the whole cluster network. Other HTTPS origins have no default proxy trust.
- For Kubernetes or a local installation outside Compose, run
  `sh deploy/provision.sh` as a separate administrator Job or have the DBA
  prepare the same roles and ownership. The script uses `psql`, `setsid`,
  `PGHOST`, `PGPORT`, `PGDATABASE`, administrator `PGUSER` and mounted paths
  `PGPASSWORD_FILE`, `MIGRATION_PASSWORD_FILE`, `RUNTIME_PASSWORD_FILE`.
  Mount both files from `deploy/` together. With the application image,
  run `node server/setupDatabase.js` as a migration Job and wait for success
  before starting `node server/server.js` in the Deployment. Mount only the
  matching role's secret as `PGPASSWORD_FILE` in each workload.

### Verification in account settings

Adding a sign-in method first asks the existing provider to identify the
current user. Only a matching provider account ID starts the second provider
flow. Deletion allows any linked provider and still requires typing
`DELETE <current username>` on return. A callback alone never deletes data.

A fresh provider check has five minutes to finish. The resulting approval
lasts up to five minutes, applies to one action on one login and is consumed
in the same transaction as the change. Starting another verification
replaces it. A signed cookie carries the browser's proof and PostgreSQL
stores its hash. The GitHub flow also binds the authorization code to its
original request using PKCE. Google checks the ID token and a fresh nonce.
[GitHub](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)
and [Google](https://developers.google.com/identity/openid-connect/openid-connect)
can use an existing provider session when showing the account picker.
A fresh password or MFA prompt depends on the provider.

### Editing messages

Open the message options menu (long-press on a phone) and choose **Edit message**.
You can change your own text or GIF captions in active conversations. Edits
preserve the original send time, attachments and reply target. A forwarded copy
is independent of the original. If another tab saves an edit first, reopen
the editor to see the latest text.

### Request limits

Limits use one-minute windows. PostgreSQL shares account counters across
replicas. Each account gets 90 user lookups, 30 message searches, 30 GIF
searches, 12 GIF verification attempts, 10 username submissions, 60 message
deletions, 60 edit attempts and 60 socket admissions per minute. Each category
is independent. Saved edits also count toward the shared 40-message limit
and repeat-message checks. Editing a caption does not restart the GIF cooldown.

Each backend also limits the direct network peer to 90 OAuth starts, links
or verification requests, 90 callbacks, 180 registration requests and 180 socket handshakes
per minute. Behind a proxy, users can share that budget. Configure per-client
limits at the ingress and size the shared limits for expected traffic.
Rate limits ignore forwarded client IP addresses. HTTP throttling returns 429 and a
`Retry-After` delay in seconds.

## Regression tests

Run `npm test` from `my-app` after installing the project's dependencies. Use
Node.js 24, PostgreSQL 17 server and client tools, and `setsid` as a non-root user on Linux or in
Codespaces. The suite locates `initdb` and `pg_ctl` using `pg_config --bindir`.
Set `PG_BINDIR` to the PostgreSQL 17 binary directory if needed.

Each run starts the application on a temporary loopback port and creates a
private PostgreSQL cluster under `/tmp`. The suite tests a fresh installation and an
upgrade from migration 11, checks the restricted database roles and runs
the application as `eloquence_runtime`. It removes only its own fixture on
shutdown.
GitHub, Google and GIF provider responses are simulated. No Docker service,
application credentials or existing database are required.
