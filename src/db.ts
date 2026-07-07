/* eslint-disable no-var */
// Declare global pool variable, so there is only one instance (mirrors the
// Prisma singleton pattern in boldr-web/src/utils/postgres_db.server.ts).
import fs from "fs";
import path from "path";
import "dotenv/config";
import { Pool, PoolConfig, QueryResultRow } from "pg";

declare global {
  var __pool: Pool | undefined;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

const isLocalHost = (connectionString: string): boolean => {
  try {
    return LOCAL_HOSTS.has(new URL(connectionString).hostname);
  } catch {
    return false;
  }
};

/**
 * TLS configuration (see README "Connecting to a remote/RDS database").
 *
 * Amazon RDS refuses unencrypted connections ("no pg_hba.conf entry ... no
 * encryption"), so any non-local host must connect over SSL. By default we
 * verify the server certificate against AWS's bundled root CA
 * (`certs/rds-global-bundle.pem`) — this both satisfies the SSL requirement
 * and protects against man-in-the-middle attacks over the public internet.
 *
 * Overridable via `DATABASE_SSL`:
 *   - `disable`   : no TLS (plaintext) — the default for localhost.
 *   - `no-verify` : encrypt but do NOT verify the cert (use only if the CA
 *                   bundle is unavailable and you accept the MITM risk).
 *   - `verify`    : force cert verification even for a local host.
 * `DATABASE_SSL_CA` overrides the CA bundle path.
 */
const buildSslConfig = (connectionString: string): PoolConfig["ssl"] => {
  const mode = process.env.DATABASE_SSL;
  if (mode === "disable") return undefined;
  if (mode !== "verify" && !mode && isLocalHost(connectionString)) {
    return undefined;
  }
  if (mode === "no-verify") return { rejectUnauthorized: false };

  const caPath =
    process.env.DATABASE_SSL_CA ??
    path.join(process.cwd(), "certs", "rds-global-bundle.pem");
  if (fs.existsSync(caPath)) {
    return { ca: fs.readFileSync(caPath, "utf8"), rejectUnauthorized: true };
  }
  // Remote host but no CA bundle to verify against: encrypt anyway so the
  // connection succeeds, but warn that the peer identity is unverified.
  console.warn(
    `[db] SSL required for remote host but no CA bundle at ${caPath}; ` +
      "connecting with rejectUnauthorized=false (peer NOT verified). " +
      "Set DATABASE_SSL_CA or restore certs/rds-global-bundle.pem.",
  );
  return { rejectUnauthorized: false };
};

/**
 * Read-only enforcement (see README "Read-only safety"):
 *
 * The provided local credentials (postgres/postgres) are superuser, so a
 * DB-level SELECT-only role is not available here. The primary guard is the
 * `-c default_transaction_read_only=on` connection option below: Postgres
 * rejects any INSERT/UPDATE/DELETE/DDL issued on a connection opened with
 * this option, regardless of the role's actual privileges. The secondary
 * guard is that this codebase only ever issues SELECT statements (see
 * src/checks/queries.ts). Both are covered by test/db.readonly.test.ts.
 */
const createPool = (): Pool => {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }

  return new Pool({
    connectionString,
    options: "-c default_transaction_read_only=on",
    ssl: buildSslConfig(connectionString),
  });
};

/**
 * Lazily create (and memoize on `global`) the single pool. Deferring creation
 * to first use — rather than at import time — means importing this module (or
 * any check that transitively imports it) never requires DATABASE_URL, so the
 * pure check-shaping functions stay unit-testable without a database.
 */
const getPool = (): Pool => {
  if (!global.__pool) {
    global.__pool = createPool();
  }
  return global.__pool;
};

const checkDbConnection = async (): Promise<void> => {
  await getPool().query("SELECT 1");
};

/**
 * Thin query helper. Intentionally does not accept anything other than a
 * SQL string + positional params — there is no `execute`/`run` helper here,
 * only `query`, to keep the "SELECT-only code" guarantee obvious at a glance.
 */
const query = async <T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: ReadonlyArray<unknown>,
): Promise<T[]> => {
  const result = await getPool().query<T>(text, params as unknown[]);
  return result.rows;
};

export { getPool, query, checkDbConnection };
