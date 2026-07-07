# Implementation Plan: Production-Run Sanity Dashboard (Boldr Klima)

## Source

- Task: Build a read-only dashboard to sanity-check a production run of IoT HVAC controllers over a selected period (device count, MAC/k-root/BLE-key integrity, and additional uniqueness/consistency checks).
- Repo state: `/home/paulo/projects/boldr/boldr-production-run` is **empty** and **not a git repo**. Greenfield standalone app. The authoritative data model lives in the sibling backend `boldr-software/boldr-web` (`boldr-backend`, Prisma 5.22, updated 2026-07-06).
- Generated: 2026-07-06

## Context

The production database is PostgreSQL, accessed by the team via Prisma. The current schema is at
`/home/paulo/projects/boldr/boldr-software/boldr-web/prisma/schema.prisma` (4752 lines). All models the checks touch were read directly; none carry `@map`/`@@map`, so **Postgres table and column names equal the Prisma names** (snake_case). Verified facts:

- **`device`** (`schema.prisma:641-711`): `device_id` PK, `name @unique`, `serial_number String?` (**NOT unique**), `model_id`, `provisioned_at DateTime?`, `first_activation_date DateTime?`, `connected_at DateTime?`, `ble_key String?` (**NOT unique**), `mac_address String? @unique`, `esp_mac String? @unique` (S3), `efr_mac String? @unique` (EFR), `c6_mac String?` (**NOT unique**), `device_code String? @unique`, `kroot_wrapped String?` (**NOT unique**), `client_id Int?`, `is_matter_compatible Boolean @default(false)`, `device_mode DeviceMode`. **No `created_at`/`updated_at` on `device`.**
- **`device_aws_key`** (`:66-77`): `device_id @unique`, `public_key @unique`, `certificate_id String? @unique`, `created_at DateTime @default(now())` (a reliable server-side timestamp).
- **`device_iot`** (`:79-88`): `device_id @unique`, `iot_cert_arn String` (required, **NOT unique**), `iot_cert_pem String` (required, **NOT unique**), `created_at`, `deleted_at DateTime?`.
- **`api_client`** (`:90-99`): `client_id` PK, `name`, `type String` (free text), `model_allowed String[]`.
- **`device_factory_setup`** (`:713-720`): `mac_address @unique`, `ble_key String` (required, **NOT unique**), `serial_number @unique`, `device_id Int? @unique` (nullable link), `thread_mcu_mac String?`. **No timestamp column.**
- **`device_flash_key`** (`:733-736`): `serial_number @unique`, `flash_encryption_key String` (required, **NOT unique**). No `device_id`; join via `serial_number`. No timestamp.
- **`factory_testing`** (`:738-749`): `device_id`, `factory_testing_id` PK, `operator_id`, `test_file`, `tester_id`, `start_ts DateTime`, `@@index([device_id])`.
- **`test_criteria`** (`:751-759`): `factory_testing_id`, `ts`, `name`, `result Int`, `pass Boolean`.
- **`firmware_device`** (`:594-604`): `firmware_id`, `device_id`, `chip Chip`, `created_at`, `@@unique([device_id, chip])`. **`firmware`** (`:522-542`): `firmware_id`, `chip`, `version`, `model_id`, `@@unique([chip, version, model_id])`.
- **`matter_configuration`** (`:2924-2942`): `device_id @unique`, `discriminator`, `passcode`, `matter_uuid`, `qr_code`, `manual_pairing_code`, `version`, `build_args`, `created_at`. **None of the security fields are `@unique`.**
- Enums: `Chip { S3 C6 EFR }` (`:473-477`), `DeviceMode { COMPLETE HUMIDISTAT }` (`:2919-2922`), `FirmwareDeviceSourceTrigger { LEGACY DEV_TEAM RETOOL AUTO_UPDATE FACTORY }` (`:493-499` — confirms the team uses Retool).
- Datasource: `provider = "postgresql"`, `url = env("DATABASE_URL")` (`:6-9`); generator has `binaryTargets` incl. `debian-openssl-3.0.x`, `linux-musl` (`:1-4`).

**The constraint asymmetry that defines the risk profile.** These already have DB `@unique` indexes, so cross-device duplicates across the _whole table_ are impossible unless a constraint changes: `esp_mac`, `efr_mac`, `mac_address`, `device_code`, `device_aws_key.public_key`, `device_aws_key.certificate_id`, `device_factory_setup.mac_address`, `device_factory_setup.serial_number`, `device_flash_key.serial_number`. The genuinely at-risk (NO unique) columns where the dashboard adds real detection value are: **`c6_mac`, `kroot_wrapped`, `ble_key`, `device.serial_number`, `device_iot.iot_cert_arn/iot_cert_pem`, `device_factory_setup.ble_key`, `device_flash_key.flash_encryption_key`, and all `matter_configuration` security fields.** For the `@unique` columns the dashboard still checks presence/nulls and cross-column collisions (which unique indexes do NOT catch), belt-and-suspenders.

**Convention to reuse.** The Prisma singleton + raw-SQL pattern is `db.$queryRaw(Prisma.sql\`select 1\`)`in`boldr-web/src/utils/postgres_db.server.ts:22-48`; `pg ^8.11.3` is already a dependency. Standalone scripts instantiate their own client (`src/scripts/replicateHealthCheck.ts:21-24`). Tooling: TypeScript, `tsx`for running,`vitest`for tests, Node pinned`v18.20.7` (`.nvmrc`), path alias `#root/\*`.

## Approach

Build a **small standalone read-only Node/TypeScript service** in `boldr-production-run` that connects to the production DB over a **read-only connection**, runs each sanity check as a parameterized aggregate SQL query scoped to a date range, and serves a **single static HTML page** that renders summary tiles + a failures table with a period selector.

**Database access — recommended: `pg` (node-postgres) with a read-only role, not a duplicated Prisma schema.** The checks are all aggregate SQL (GROUP BY ... HAVING, LEFT JOIN existence, UNION ALL); they need no ORM models. Using `pg` avoids maintaining a 4752-line copy of `schema.prisma` (drift risk) and structurally cannot run migrations. It still matches team convention because `pg` is already used in `boldr-web`, and the queries are portable. Read-only safety is enforced at three layers: (1) connect as a DB role with only `SELECT`, (2) `default_transaction_read_only = on` / wrap every query in a `READ ONLY` transaction, (3) the code only ever issues `SELECT`.

- _Alternative A — Prisma with `$queryRaw` only, schema via `prisma db pull`._ Matches the `postgres_db.server.ts` pattern most literally and gives typed results, but pulls a large duplicate schema and adds the (avoidable) capability to run migrations. Acceptable if the team insists on Prisma parity. **Rejected as primary** for drift + surface-area reasons; the SQL is identical either way.
- _Alternative B — SQL views + Retool (no app)._ The team already runs Retool (`FirmwareDeviceSourceTrigger.RETOOL`). Lowest operational maintenance and easiest for non-devs to tweak, but not version-controlled in this repo, not unit-testable with `vitest`, and depends on the Retool platform. **Rejected as primary**, but every check query below is written as portable SQL specifically so it can be dropped into a Retool query or a `psql` script unchanged. Recommend also materializing the queries as SQL views (Phase 5, optional) so Retool can consume them.

**Frontend — vanilla HTML + a small JS module, no React/build step.** The UI is one page: a period selector (from/to date inputs + optional model/client filters) that calls one JSON endpoint and renders tiles, per-check counts, and a failures table. This keeps dependencies minimal and matches the "small standalone" ask; a framework is unjustified for one page.

**Period anchor — recommended `device.provisioned_at`, corroborated by `device_aws_key.created_at`.** Rationale: `provisioned_at` is the factory-provisioning timestamp, lives directly on `device` (no join), and being nullable it also powers the "provisioned but incomplete" completeness check. `device` has no `created_at`, so the only same-table alternatives (`first_activation_date`, `connected_at`) are end-user events (too late). `device_factory_setup` has no timestamp at all. `factory_testing.start_ts` is test-time. `device_aws_key.created_at` is a server-default timestamp set at provisioning and is a good cross-check / fallback when `provisioned_at` is null. **See Open questions** on whether `provisioned_at` is reliably populated at manufacture and whether a run is scoped by date alone or also by `client_id`/`model_id`.

## Steps

### Step 1: Verify scope assumptions against live data (read-only) or record them as assumptions

- Files: none (investigation). Reference schema: `boldr-web/prisma/schema.prisma:641-711, :90-99`.
- Change: If a DATABASE_URL is available, run read-only `SELECT`s to confirm: (a) `provisioned_at` fill rate and min/max per candidate run; (b) `api_client.type` distinct values (is there a `FACTORY` client?) and which `client_id`s map to factory provisioning; (c) distinct `model.slug`/`model_id` for Klima; (d) whether `device_factory_setup.device_id` is generally populated or whether joins must fall back to `mac_address`/`serial_number`; (e) the Postgres enum type name for `Chip` (expected `"Chip"`, case-sensitive) via `SELECT enum_range(NULL::"Chip")`. If no DATABASE_URL, record each as an assumption in the README and proceed with `provisioned_at`-only scoping.
- Reuse: read-only query pattern from `boldr-web/src/utils/postgres_db.server.ts:46-48`.
- Verify: a short findings note (fill rates, client types, enum name) exists; every unconfirmed item is listed as an assumption. No writes issued.

### Step 2: Scaffold the standalone read-only service

- Files: new files in `/home/paulo/projects/boldr/boldr-production-run`, following `boldr-web` conventions: `package.json` (scripts `dev`/`build`/`start`/`test:unit` mirroring `boldr-web/package.json`), `tsconfig.json` (copy shape of `boldr-web/tsconfig.json`), `.nvmrc` (`v18.20.7`), `.env.example` (`DATABASE_URL=postgresql://postgres:postgres@localhost:5432/main`, `PORT=`), `.gitignore`, `vitest.config.ts`, `README.md`. **Decided:** deployment is local, DB is `postgresql://postgres:postgres@localhost:5432/main`. Note: these are superuser credentials, so layer-1 protection (SELECT-only role) is unavailable; enforcement relies on `default_transaction_read_only=on` on the pool plus SELECT-only code. The README should mention that creating a dedicated read-only role is a recommended hardening step.
- Change: create a `pg` `Pool` in `src/db.ts` that (1) requires `DATABASE_URL`, (2) sets `options: '-c default_transaction_read_only=on'` on the pool (or runs `SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY` on connect), and (3) exposes a single `query<T>(text, params)` helper. Mirror the singleton/guard style of `postgres_db.server.ts:17-44`.
- Reuse: `pg` (already used in `boldr-web`, `pg ^8.11.3`); connection-guard pattern from `postgres_db.server.ts`.
- Verify: `npm run build` compiles; a `SELECT 1` health check succeeds; attempting any `INSERT`/`UPDATE` on the pool throws `cannot execute ... in a read-only transaction` (documented manual check).

### Step 3: Implement the check module (one pure function per check, all period-scoped)

- Files: new `src/checks/` with one file per check group returning `{ id, title, severity, rows[] }`, plus `src/checks/index.ts` that runs all and aggregates counts. New `src/checks/queries.ts` holding the SQL (see **Verification plan** for the exact query set). All queries take `($1 from, $2 to)` and optional `model_id`/`client_id` filters applied to the `device` scope CTE.
- Change: implement the final check set (see list below). Each check returns the offending rows with `device_id`, `name`, `serial_number`, the failed check id, and the conflicting value(s) so the UI can render them directly.
- Reuse: the `run` CTE (`SELECT ... FROM device WHERE provisioned_at BETWEEN $1 AND $2 [AND model_id=.. AND client_id=..]`) is shared by every query.
- Verify: `vitest` unit tests per check against a seeded local Postgres (docker-compose in `boldr-web/docker-compose.yml` is a reference) OR against fixture result sets; each test asserts a known duplicate/null/mismatch is flagged and a clean fixture is not.

### Step 4: Read-only HTTP API

- Files: new `src/server.ts` (Express or Node `http`; Express matches `boldr-web`), exposing `GET /api/report?from=&to=&model_id=&client_id=` returning `{ summary, checks[] }`, and `GET /healthz`.
- Change: parse/validate the date range (reject missing/invalid), call `src/checks/index.ts`, return JSON. No mutating routes exist.
- Reuse: Express is already the team's HTTP framework (`boldr-web/package.json`).
- Verify: `curl "/api/report?from=2026-06-01&to=2026-07-01"` returns well-formed JSON with a `summary` and one entry per check; invalid dates return 400.

### Step 5: Single-page dashboard UI

- Files: new `public/index.html` + `public/app.js` + `public/styles.css`, served statically by `src/server.ts`.
- Change: render (a) a **period selector** (from/to date inputs + optional model/client dropdowns + Run button); (b) **summary tiles**: Total devices in run, Devices passing all checks, and a failing-count tile per check category; (c) a **failures table**: `device name | serial_number | failed check | conflicting value(s)`, filterable by check; (d) collapsible per-check sections. Fetch `/api/report` and render; no server-side templating framework needed.
- Reuse: none (greenfield UI); keep to vanilla JS to avoid a build step.
- Verify: load the page, pick a range, click Run; tiles and the failures table populate from the API; a run with a seeded duplicate shows the failure row with both device names and the shared value.

### Step 6: Tests, docs, and read-only safety verification

- Files: `test/` (vitest), `README.md`. (SQL views for Retool dropped — decided: ignore Retool.)
- Change: document setup, the read-only role requirement, the period-anchor decision, and all assumptions from Step 1. Add a test asserting the pool rejects writes.
- Reuse: `vitest` config shape from `boldr-web/vitest.config.ts`.
- Verify: `npm run test:unit` green; README lists every check and its meaning; write-rejection test passes.

## Final sanity-check set (grouped)

**Requested (the user's four):**

1. **Device count** in the period (+ context breakdown by `model_id` / `device_mode` / `client_id`).
2. **MAC integrity — within device**: `efr_mac`, `esp_mac`, `c6_mac` must be three distinct, non-null values; flag any equal pair or null/empty. **Decided:** `mac_address` is the network/primary MAC and must **equal** `esp_mac` — flag any device where `mac_address IS DISTINCT FROM esp_mac`.
3. **MAC integrity — across devices**: each of `efr_mac`/`esp_mac`/`mac_address`/`c6_mac` unique across the run. `c6_mac` is the only one without a DB `@unique`, so it is the primary risk; the others are belt-and-suspenders + presence.
4. **k-root**: `kroot_wrapped` unique across devices + not null (no `@unique` — high risk).
5. **BLE key**: `ble_key` unique across devices + not null; **plus** consistency with `device_factory_setup.ble_key` (join on `device_id`, fall back to `mac_address`/`serial_number`).

**Extra checks judged worthwhile (with rationale):** 6. **Cross-column MAC collision** — a single value appearing in more than one MAC slot across the run (e.g. device A's `efr_mac` == device B's `esp_mac`). Rationale: the per-column `@unique` indexes cannot catch this; it's a real mislabeling/cloning signature. One `UNION ALL` query covers within-device, cross-device, and cross-column at once. **Decided:** `mac_address` is excluded from the collision set — it equals `esp_mac` by design (checked in #2), so including it would flag every device. 7. **`serial_number`** presence + uniqueness on `device` (NOT unique — high risk), cross-checked against `device_factory_setup.serial_number` and `device_flash_key.serial_number` (both `@unique`). Rationale: serial is the join key for flash/factory data; a dup or gap corrupts every serial-based join. 8. **`device_code`** presence (has `@unique`, so presence/null is the value). 9. **`device_aws_key`** — row present for each provisioned device; `public_key` and `certificate_id` unique (have `@unique`; adds presence + orphan detection). Rationale: per-device certs must never be shared/missing. 10. **`device_iot`** — row present and not soft-deleted (`deleted_at IS NULL`); `iot_cert_arn`/`iot_cert_pem` **not shared across devices** (neither is `@unique` — real risk). 11. **`device_flash_key.flash_encryption_key`** unique across the run (NOT unique — a shared flash-encryption key is a serious security defect) + presence via `serial_number` join. 12. **`matter_configuration`** — for `is_matter_compatible = true` devices, a config row must exist; `passcode`, `discriminator`, `qr_code`, `manual_pairing_code`, `matter_uuid` must each be unique (none are `@unique` — security-relevant collisions are the point). 13. **`device_factory_setup` ↔ `device` consistency** — `mac_address`, `serial_number`, `ble_key` match and `device_id` linkage exists; optional `thread_mcu_mac` presence. 14. **Firmware version consistency** — per `Chip` (S3/C6/EFR), report the version distribution across the run and flag outliers; flag devices missing a `firmware_device` row for any chip. 15. **Factory-testing pass rate** — per device: `BOOL_AND(test_criteria.pass)`; flag devices with any failing criterion and devices with no `factory_testing` record; show run-level pass rate. 16. **Completeness** — devices with `provisioned_at` set but missing any critical field/row: `ble_key`, `kroot_wrapped`, MACs, `serial_number`, `device_code`, `device_aws_key`, `device_iot`, `device_factory_setup`, `device_flash_key`, and `matter_configuration` (when matter-compatible).

## Risks

- **`provisioned_at` reliability / index.** It is nullable and app-set; if unpopulated at manufacture time, date scoping misses devices. It also appears unindexed on `device` (no `@@index` in `:641-711`) — fine for occasional runs on a modest table, but note it. Mitigation: corroborate with `device_aws_key.created_at`; confirm fill rate in Step 1.
- **`@unique` gives false comfort.** For unique-indexed columns, cross-device dupes are impossible table-wide, so those checks rarely fire — but they do NOT catch cross-column collisions (check 6) or nulls. Keep both.
- **Enum type name in raw SQL.** Casting `'S3'::"Chip"` assumes the Postgres enum is named `"Chip"`; verify in Step 1 before relying on the "missing firmware per chip" query.
- **Schema drift from `boldr-web`.** This repo does not own the schema. Using `pg` + portable SQL (not a duplicated Prisma schema) minimizes drift; still, column renames in `boldr-web` would silently break queries. Mitigation: keep queries in one `queries.ts` file and note the source schema path in the README.
- **Read-only enforcement.** A misconfigured connection role could allow writes. Mitigation: DB-level read-only role + `default_transaction_read_only=on` + code that only issues `SELECT`; add the write-rejection test (Step 6).
- **Join fan-out on `factory_testing`/`test_criteria`.** A device with many test rows can inflate counts; use aggregation (`BOOL_AND`, `FILTER`) not raw joins in the summary.

## Open questions

- **Run scoping**: Is a production run defined by `provisioned_at` date range alone, or also by `client_id` (a factory `api_client`) and/or `model_id`? This changes the shared `run` CTE and the UI filters. Impact: affects device count and every scoped check.

answer: defined by `provisioned_at`

- **`provisioned_at` trustworthiness**: Is it reliably set at manufacture, or should `device_aws_key.created_at` be the primary anchor (or a fallback for null `provisioned_at`)? Impact: which devices land in the run.

answer: we can use provisioned_at

- **`mac_address` semantics**: Is `device.mac_address` the network/primary MAC that should equal `esp_mac` (S3), or a fourth independent MAC that must be distinct from all three chip MACs? Impact: whether the within-device distinctness check treats `mac_address` as expected-equal or expected-distinct.

answer: the network/primary MAC that should equal `esp_mac`

- **Global vs per-run uniqueness**: Should duplicate checks be scoped to the selected run only, or global across all runs (e.g. a `c6_mac` reused in a _different_ run)? Impact: whether the `run` CTE bounds the duplicate queries or only the reporting.

answer: be scoped to the selected run only

- **Deployment target**: Where does this run (local engineer laptop, internal host, container) and does a read-only DB role already exist? Impact: `.env`/role setup in Step 2.

answer: local database: postgresql://postgres:postgres@localhost:5432/main

- **Retool coexistence**: Should the check queries also be published as SQL views for the existing Retool instance (Phase 5 optional), or is the standalone app the sole surface? Impact: whether `sql/views.sql` is in scope.

no, ignore retool

## Verification plan

After all steps, with a local Postgres seeded from a `boldr-web`-shaped schema (reference `boldr-web/docker-compose.yml`, `Dockerfile.postgres`):

1. `npm run build && npm run test:unit` — all check unit tests green.
2. Start the service; `curl "/healthz"` returns ok; `curl "/api/report?from=2026-06-01&to=2026-07-06"` returns `summary` + all checks.
3. Seed known defects and confirm each is flagged: a duplicated `c6_mac`, a duplicated `kroot_wrapped`, two devices sharing a `ble_key`, a `device`↔`device_factory_setup` `ble_key` mismatch, a shared `flash_encryption_key`, a matter-compatible device with no `matter_configuration`, a device missing its `device_aws_key`, and a failing `test_criteria`. Each must appear in the failures table with the conflicting value(s).
4. Confirm read-only safety: issue an `INSERT`/`UPDATE` through the pool and confirm it is rejected (`read-only transaction`).
5. Confirm a clean seeded run reports 100% passing and zero failure rows.

**Exact query sketches (portable SQL; the `run` CTE is shared):**

```sql
-- shared scope
WITH run AS (
  SELECT * FROM device
  WHERE provisioned_at BETWEEN $1 AND $2
  -- decided: a run is defined by provisioned_at date range ONLY (no model_id/client_id filter)
)

-- (1) device count + context
SELECT COUNT(*) AS total,
       COUNT(*) FILTER (WHERE device_mode='COMPLETE')  AS complete,
       COUNT(*) FILTER (WHERE device_mode='HUMIDISTAT') AS humidistat
FROM run;

-- (2) within-device MAC distinctness / nulls + mac_address==esp_mac consistency (decided)
SELECT device_id, name, efr_mac, esp_mac, c6_mac, mac_address
FROM run
WHERE efr_mac IS NULL OR esp_mac IS NULL OR c6_mac IS NULL
   OR efr_mac = esp_mac OR efr_mac = c6_mac OR esp_mac = c6_mac
   OR mac_address IS DISTINCT FROM esp_mac;  -- mac_address is the primary MAC, must equal the S3 esp_mac

-- (3) across-device duplicate per MAC column (repeat for esp_mac, efr_mac, mac_address)
SELECT c6_mac AS value, COUNT(*) AS n, array_agg(device_id) AS device_ids
FROM run WHERE c6_mac IS NOT NULL
GROUP BY c6_mac HAVING COUNT(*) > 1;

-- (6) cross-column MAC collision (within + across + cross-column in one pass)
-- mac_address intentionally EXCLUDED: it must equal esp_mac (checked in #2), so
-- including it would flag every device as a duplicate.
, macs AS (
  SELECT device_id, 'efr_mac' AS col, efr_mac AS val FROM run WHERE efr_mac IS NOT NULL
  UNION ALL SELECT device_id, 'esp_mac', esp_mac FROM run WHERE esp_mac IS NOT NULL
  UNION ALL SELECT device_id, 'c6_mac',  c6_mac  FROM run WHERE c6_mac  IS NOT NULL
)
SELECT val AS mac_value, COUNT(*) AS n,
       array_agg(device_id || ':' || col) AS occurrences
FROM macs GROUP BY val HAVING COUNT(*) > 1;

-- (4) kroot duplicates + nulls
SELECT kroot_wrapped AS value, COUNT(*) AS n, array_agg(device_id) AS ids
FROM run WHERE kroot_wrapped IS NOT NULL
GROUP BY kroot_wrapped HAVING COUNT(*) > 1;
SELECT device_id, name FROM run WHERE kroot_wrapped IS NULL OR kroot_wrapped = '';

-- (5) ble_key duplicates + device vs factory_setup consistency
SELECT ble_key AS value, COUNT(*) AS n, array_agg(device_id) AS ids
FROM run WHERE ble_key IS NOT NULL GROUP BY ble_key HAVING COUNT(*) > 1;
SELECT r.device_id, r.name, r.ble_key AS device_ble, f.ble_key AS factory_ble
FROM run r
JOIN device_factory_setup f
  ON f.device_id = r.device_id            -- fall back to f.mac_address=r.mac_address / f.serial_number=r.serial_number
WHERE r.ble_key IS DISTINCT FROM f.ble_key;

-- (11) shared flash_encryption_key (join via serial_number)
SELECT fk.flash_encryption_key, COUNT(*) AS n, array_agg(fk.serial_number) AS serials
FROM device_flash_key fk JOIN run r ON r.serial_number = fk.serial_number
GROUP BY fk.flash_encryption_key HAVING COUNT(*) > 1;

-- (9/10) missing per-device cert rows
SELECT r.device_id, r.name FROM run r
LEFT JOIN device_aws_key k ON k.device_id = r.device_id
WHERE k.device_aws_key_id IS NULL;
SELECT r.device_id, r.name FROM run r
LEFT JOIN device_iot i ON i.device_id = r.device_id
WHERE i.device_iot_id IS NULL OR i.deleted_at IS NOT NULL;
-- shared iot cert (device_iot has no @unique on the cert columns)
SELECT i.iot_cert_pem, COUNT(*) AS n FROM device_iot i JOIN run r ON r.device_id = i.device_id
WHERE i.deleted_at IS NULL GROUP BY i.iot_cert_pem HAVING COUNT(*) > 1;

-- (12) matter: missing config for matter-compatible + duplicate security fields (repeat per field)
SELECT r.device_id, r.name FROM run r
LEFT JOIN matter_configuration m ON m.device_id = r.device_id
WHERE r.is_matter_compatible = true AND m.matter_configuration_id IS NULL;
SELECT m.passcode, COUNT(*) AS n FROM matter_configuration m JOIN run r ON r.device_id = m.device_id
GROUP BY m.passcode HAVING COUNT(*) > 1;

-- (14) firmware version distribution per chip + missing chip firmware
SELECT fd.chip, f.version, COUNT(*) AS n
FROM firmware_device fd JOIN firmware f ON f.firmware_id = fd.firmware_id
JOIN run r ON r.device_id = fd.device_id
GROUP BY fd.chip, f.version ORDER BY fd.chip, n DESC;
SELECT r.device_id, r.name, c.chip FROM run r
CROSS JOIN (VALUES ('S3'::"Chip"), ('C6'), ('EFR')) AS c(chip)   -- verify enum type name in Step 1
LEFT JOIN firmware_device fd ON fd.device_id = r.device_id AND fd.chip = c.chip
WHERE fd.device_id IS NULL;

-- (15) factory testing pass status + missing tests
SELECT r.device_id, r.name,
       BOOL_AND(tc.pass) AS all_pass,
       COUNT(tc.*) FILTER (WHERE NOT tc.pass) AS failed_criteria
FROM run r
LEFT JOIN factory_testing ft ON ft.device_id = r.device_id
LEFT JOIN test_criteria  tc ON tc.factory_testing_id = ft.factory_testing_id
GROUP BY r.device_id, r.name;

-- (16) completeness
SELECT r.device_id, r.name,
       (r.ble_key IS NULL) AS missing_ble, (r.kroot_wrapped IS NULL) AS missing_kroot,
       (r.mac_address IS NULL) AS missing_mac, (r.serial_number IS NULL) AS missing_serial,
       (r.device_code IS NULL) AS missing_device_code,
       (ak.device_aws_key_id IS NULL) AS missing_aws_key,
       (io.device_iot_id IS NULL) AS missing_iot,
       (fs.device_factory_setup_id IS NULL) AS missing_factory_setup,
       (fk.serial_number IS NULL) AS missing_flash_key,
       (r.is_matter_compatible AND mc.matter_configuration_id IS NULL) AS missing_matter
FROM run r
LEFT JOIN device_aws_key       ak ON ak.device_id = r.device_id
LEFT JOIN device_iot           io ON io.device_id = r.device_id
LEFT JOIN device_factory_setup fs ON fs.device_id = r.device_id
LEFT JOIN device_flash_key     fk ON fk.serial_number = r.serial_number
LEFT JOIN matter_configuration mc ON mc.device_id = r.device_id;
```

## Out of scope

- Any write, migration, backfill, or repair of flagged devices (dashboard is read-only).
- Owning or modifying the `boldr-web` Prisma schema.
- Authentication/authorization and multi-tenant access control (add later if the dashboard is hosted beyond an internal/trusted network).
- Alerting/scheduling (e.g. auto-run per run completion) — reporting only.
- Anything Retool-related, including SQL views (decided: ignore Retool).

## Beemo Handoff

Implement the steps above in order, one at a time. Preserve the plan's intent, keep scope tight, add the listed tests, and stop and report if a step is unsafe, ambiguous, or conflicts with current code. Do not implement out-of-scope items without caller confirmation.

**All open questions are now answered (inline above, 2026-07-06). Decisions in force:** (1) a run is scoped by `provisioned_at` date range only — no `client_id`/`model_id` filters in the UI or queries; (2) `provisioned_at` is the period anchor; (3) `mac_address` is the primary MAC and must equal `esp_mac` (consistency check in #2; excluded from cross-column collision check #6); (4) duplicate checks are scoped to the selected run only (the shared `run` CTE bounds every duplicate query); (5) local deployment against `postgresql://postgres:postgres@localhost:5432/main`; (6) Retool is out of scope entirely.
