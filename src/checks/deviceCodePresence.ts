import { query } from "#root/db";
import { DEVICE_CODE_MISSING_SQL } from "#root/checks/queries";
import { MissingRow, shapeMissingRows } from "#root/checks/shapers";
import { CheckResult, DateRange } from "#root/checks/types";

/**
 * Check (8): device_code already has a DB uniqueness constraint, so presence
 * (null/empty) is the only thing worth checking here.
 */
export const DEVICE_CODE_CHECK_ID = "device-code-presence";

export const runDeviceCodePresenceCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rows = await query<MissingRow>(DEVICE_CODE_MISSING_SQL, [
    range.from,
    range.to,
  ]);
  const rowsOut = shapeMissingRows(
    rows,
    DEVICE_CODE_CHECK_ID,
    "device_code is missing",
  );

  return {
    id: DEVICE_CODE_CHECK_ID,
    title: "device_code presence",
    severity: "low",
    description: "device_code must be present on every provisioned device.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};
