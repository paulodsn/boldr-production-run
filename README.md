# Production-Run Sanity Dashboard (Boldr Klima)

A small, **read-only** dashboard to sanity-check a production run of Boldr Klima
IoT HVAC controllers over a selected period: device count and the
MAC / k-root / BLE-key / certificate / provisioning integrity of every device
provisioned in that window.

It connects to the production Postgres database, runs each check as a
parameterised aggregate `SELECT`, and serves a single static HTML page with
summary tiles and a per-check failures table.

> This repo does **not** own the schema. The authoritative data model lives in
> `boldr-software/boldr-web/prisma/schema.prisma`. All SQL here is kept in one
> file (`src/checks/queries.ts`) so a column rename upstream is easy to trace.

---

## Quick start

```bash
nvm use                 # Node v18.20.7 (see .nvmrc)
npm install
cp .env.example .env    # then edit DATABASE_URL / PORT if needed
npm run dev             # tsx watch -> http://localhost:4100
```

Open <http://localhost:4100>, pick a **From**/**To** date, and click **Run**.

| Script              | What it does                                        |
| ------------------- | --------------------------------------------------- |
| `npm run dev`       | Run with `tsx watch` (the normal local run mode).   |
| `npm run build`     | Type-check + compile to `build/`.                   |
| `npm start`         | Run the compiled server (`node build/src/server.js`). Launch from the project root so `public/` resolves. |
| `npm run test:unit` | Run the vitest suite.                               |

### Environment

| Var                   | Example                                              | Notes                                                        |
| --------------------- | ---------------------------------------------------- | ------------------------------------------------------------ |
| `DATABASE_URL`        | `postgresql://postgres:postgres@localhost:5432/main` | Read-only usage only (below).                                |
| `BASIC_AUTH_USER`     | `admin`                                              | HTTP Basic Auth user. Required to protect the dashboard.     |
| `BASIC_AUTH_PASSWORD` | `change-me`                                          | HTTP Basic Auth password. If unset, auth is off (with warn). |
| `PORT`                | `4100`                                               | HTTP port (defaults to 4100).                                |
| `DATABASE_SSL`        | `verify`                                             | TLS override — see "Connecting to a remote / RDS database".  |

---

## Deploy (Docker Compose)

The dashboard ships with a `Dockerfile` + `docker-compose.yml` for running it in
your own infrastructure (keeping production secrets on your systems). It needs
network access to the database — point it at a **read replica**.

```bash
cp .env.example .env     # set DATABASE_URL, BASIC_AUTH_USER, BASIC_AUTH_PASSWORD
docker compose up -d --build
```

- Compose refuses to start unless `DATABASE_URL`, `BASIC_AUTH_USER`, and
  `BASIC_AUTH_PASSWORD` are set in `.env`.
- The image is multi-stage (build → prod-deps-only runtime), runs as the
  non-root `node` user, and carries the RDS CA bundle for verified TLS.
- A built-in healthcheck polls `/healthz` (authenticated) every 30s.
- `.env` is never baked into the image (see `.dockerignore`).

## Authentication

Every route — including `/` and `/healthz` — is behind HTTP Basic Auth
(`BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD`). Credentials are compared in
constant time. If either var is unset the server logs a prominent warning and
serves **unauthenticated** — always set both before exposing the dashboard,
since the report contains production secrets. Basic Auth sends credentials
base64-encoded, so terminate TLS in front of it (reverse proxy / load balancer)
on any untrusted network.

---

## HTTP API

- `GET /healthz` → `{ ok, db }` — liveness + DB reachability.
- `GET /api/report?from=<date>&to=<date>` → `{ summary, checks[] }`.
  - `from`/`to` accept `YYYY-MM-DD` (inclusive of both endpoints — `to` is
    anchored to end-of-day) or a full ISO datetime. Missing/invalid → `400`.
- `GET /` → the static dashboard (`public/`).

There are **no mutating routes**.

---

## Connecting to a remote / RDS database

Amazon RDS refuses unencrypted connections; a plaintext attempt fails with
`no pg_hba.conf entry for host "<ip>", user "...", database "...", no encryption`.
`src/db.ts` therefore connects over TLS for any non-local host and, by default,
**verifies the server certificate** against AWS's bundled root CA
(`certs/rds-global-bundle.pem`) — this satisfies the SSL requirement *and*
protects against man-in-the-middle attacks over the public internet.

- The CA bundle is AWS's public, region-independent
  [`global-bundle.pem`](https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem).
  Refresh it with:
  `curl -o certs/rds-global-bundle.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem`
- `DATABASE_SSL` overrides the behaviour: `disable` (plaintext, the default for
  localhost), `no-verify` (encrypt but skip cert verification), or `verify`
  (force verification even for a local host).
- `DATABASE_SSL_CA` overrides the CA bundle path.

Connecting to a production **read replica** (e.g.
`…production-readonly…rds.amazonaws.com`) is a strong extra read-only guard: a
hot-standby replica physically rejects writes regardless of the connecting role.

---

## Read-only safety

Three layers, in order of strength:

1. **(Recommended, not enabled by the default local creds.)** Connect as a DB
   role granted only `SELECT`. The provided local credentials
   (`postgres`/`postgres`) are superuser, so this layer is unavailable locally —
   **creating a dedicated read-only role is the recommended hardening step
   before pointing this at any shared/production database.**
2. **Read-only transactions.** The `pg` pool is opened with
   `-c default_transaction_read_only=on` (`src/db.ts`), so Postgres rejects any
   `INSERT`/`UPDATE`/`DELETE`/DDL regardless of the role's privileges.
3. **SELECT-only code.** The only DB entry point is `query()` — there is no
   `execute`/`run` helper — and every statement in `src/checks/queries.ts` is a
   `SELECT`.

Layers 2 and 3 are covered by `test/db.readonly.test.ts`, which asserts the pool
accepts a `SELECT` and rejects both an `UPDATE` and an `INSERT` with a
`read-only transaction` error.

---

## Scoping decisions (from the plan)

- **A run is defined by `provisioned_at` date range alone** — no `model_id` /
  `client_id` filter. `provisioned_at` is the factory-provisioning timestamp on
  `device`; it is the period anchor.
- **All duplicate checks are scoped to the selected run only** — the shared
  `run` CTE (`provisioned_at BETWEEN $1 AND $2`) bounds every query. A value
  reused in a _different_ run is not flagged.
- **`mac_address` is the network/primary MAC and must equal `esp_mac` (S3).**
  It is checked for equality in the within-device MAC check and deliberately
  excluded from the cross-column collision check (it equals `esp_mac` by
  design, so including it would flag every device).
- **Retool is out of scope** — no SQL views are published.

---

## The checks

Each returns `{ id, title, severity, description, failingCount, rows[] }`; some
also carry a `meta` block (e.g. firmware distribution, factory-test pass rate).
Severity reflects the security/blast-radius impact of a defect, and (for
uniqueness checks) whether the column already has a DB `@unique` constraint —
columns **without** one are the genuine detection targets.

| Check id                    | Severity | What it verifies |
| --------------------------- | -------- | ---------------- |
| `mac-within-device`         | medium   | `efr_mac`/`esp_mac`/`c6_mac` present & mutually distinct; `mac_address == esp_mac`. |
| `mac-cross-device`          | high     | `efr_mac`/`esp_mac`/`mac_address`/`c6_mac` each unique across the run (`c6_mac` has no `@unique`). |
| `mac-cross-column`          | high     | No MAC value appears in more than one of `efr_mac`/`esp_mac`/`c6_mac` (a cloning/mislabel signature `@unique` cannot catch). |
| `kroot-integrity`           | high     | `kroot_wrapped` present & unique across the run (no `@unique`). |
| `ble-key-integrity`         | high     | `ble_key` present & unique across the run (no `@unique`). |
| `ble-key-factory-consistency` | medium | `device.ble_key` matches `device_factory_setup.ble_key` (matched by `device_id`, falling back to `mac_address`/`serial_number`). |
| `serial-number-integrity`   | high     | `serial_number` present & unique on `device` (no `@unique`); every serial has a `device_factory_setup` row. |
| `device-code-presence`      | low      | `device_code` present (already `@unique`). |
| `aws-key-missing`           | medium   | Every device has a `device_aws_key` row. |
| `iot-missing-or-deleted`    | medium   | Every device has a live (not soft-deleted) `device_iot` row. |
| `iot-cert-shared`           | high     | `iot_cert_arn` / `iot_cert_pem` not shared across devices (neither is `@unique`). |
| `flash-key-integrity`       | high     | `flash_encryption_key` present & unique across the run (no `@unique` — a shared flash key is a serious defect). |
| `matter-missing-config`     | medium   | Every `is_matter_compatible` device has a `matter_configuration` row. |
| `matter-duplicate-fields`   | high     | `passcode`/`discriminator`/`qr_code`/`manual_pairing_code`/`matter_uuid` each unique (none are `@unique`). |
| `factory-setup-consistency` | medium   | `device_factory_setup` mac/serial/ble_key match `device`, `device_id` linkage exists, `thread_mcu_mac` present (informational). |
| `firmware-missing-chip`     | medium   | Every device has a `firmware_device` row for each of S3/C6/EFR. |
| `firmware-version-outlier`  | low      | Reports firmware version distribution per chip and flags run-minority versions. |
| `factory-testing-pass-rate` | medium   | Every device has a `factory_testing` record with all `test_criteria` passing; reports the run pass rate. |
| `completeness`              | medium   | Rollup: any critical field/row missing on a provisioned device. |

Device count (#1 in the plan) feeds the `summary`, not the failures list — there
is nothing to "fail".

---

## Verified assumptions (Step 1, checked live against the local DB)

- **`Chip` enum** membership differs by environment — `{S3, C6, EFR}` on the
  dev DB but `{S3, C6}` on production. The "missing firmware per chip" query
  therefore derives the expected chips dynamically from
  `enum_range(NULL::"Chip")` rather than hardcoding them (hardcoding a value the
  enum does not define raises `invalid input value for enum "Chip"` and fails
  the whole report). Note `efr_mac` is still populated on production devices
  even though there is no EFR *firmware* chip.
- **`provisioned_at`** is populated for a subset of `device` rows and is the run
  anchor. On the current local DB, provisioned devices span
  **2026-04-15 → 2026-06-25**; devices with a null `provisioned_at` are (by
  design) outside every run.
- **`device_factory_setup.device_id`** is populated for ~98% of rows; the
  BLE/factory-setup joins fall back to `mac_address`/`serial_number` for the
  rest (`FACTORY_SETUP_LATERAL_MATCH` in `queries.ts`).
- **`factory_testing` may be empty** for a given run/DB. When it is, every
  device is (correctly) flagged as "no factory_testing record" and the pass rate
  is `n/a`.

`provisioned_at` is nullable and unindexed on `device`; date scoping is fine for
occasional runs on a modest table but would want an index if this grew hot.

---

## Architecture

```
src/
  db.ts                  Lazy pg Pool singleton (read-only), single query() helper
  server.ts              Express: /healthz, /api/report, static public/
  checks/
    queries.ts           All SQL, one shared `run` CTE (schema-drift surface)
    shapers.ts           Pure row-shaping shared across checks
    <check>.ts           One module per check: pure shape fn + async runner
    index.ts             Runs all checks in parallel, builds the summary
public/                  Vanilla HTML/CSS/JS dashboard (no build step)
test/                    vitest: pure shapers, normalizeBound, read-only pool
```

Each check separates a **pure shaping function** (unit-tested with fixtures, no
DB) from a thin **async runner** that executes the SQL and calls the shaper.

---

## Out of scope

- Any write, migration, backfill, or repair of flagged devices.
- Owning or modifying the `boldr-web` Prisma schema.
- Authentication / access control (add before hosting beyond a trusted network).
- Alerting / scheduling.
- Retool / SQL views.
# boldr-production-run
