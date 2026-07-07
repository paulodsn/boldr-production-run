import "dotenv/config";
import { describe, it, expect, afterAll } from "vitest";
import { query, getPool } from "#root/db";

/**
 * Read-only safety (plan Step 6): the pool is opened with
 * `default_transaction_read_only=on`, so any write must be rejected by
 * Postgres regardless of the connecting role's privileges.
 *
 * Requires a reachable DATABASE_URL (skipped otherwise, e.g. in CI without a
 * database). The probe is `UPDATE ... WHERE false`: it is unambiguously a write
 * statement, yet touches zero rows even in the impossible case it were allowed.
 */
const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("read-only pool", () => {
  afterAll(async () => {
    await getPool().end();
  });

  it("accepts a SELECT", async () => {
    const rows = await query<{ ok: number }>("SELECT 1 AS ok");
    expect(rows[0].ok).toBe(1);
  });

  it("rejects an UPDATE with a read-only transaction error", async () => {
    await expect(
      query("UPDATE device SET name = name WHERE false"),
    ).rejects.toThrow(/read-only transaction/i);
  });

  it("rejects an INSERT with a read-only transaction error", async () => {
    await expect(
      query(
        "INSERT INTO device (name, model_id, device_mode) VALUES ('__ro_probe__', 0, 'COMPLETE')",
      ),
    ).rejects.toThrow(/read-only transaction/i);
  });
});
