import { query } from "#root/db";
import {
  FLASH_KEY_SHARED_SQL,
  FLASH_KEY_MISSING_SQL,
} from "#root/checks/queries";
import {
  DuplicateGroupRow,
  MissingRow,
  shapeDuplicateGroups,
  shapeMissingRows,
} from "#root/checks/shapers";
import { CheckResult, DateRange } from "#root/checks/types";

/**
 * Check (11): device_flash_key.flash_encryption_key (joined via
 * serial_number) has no DB uniqueness constraint — a shared flash-encryption
 * key is a serious security defect. Also flags devices with no flash key row.
 */
export const FLASH_KEY_CHECK_ID = "flash-key-integrity";

export const runFlashKeyIntegrityCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const params = [range.from, range.to];
  const [sharedRows, missingRows] = await Promise.all([
    query<DuplicateGroupRow>(FLASH_KEY_SHARED_SQL, params),
    query<MissingRow>(FLASH_KEY_MISSING_SQL, params),
  ]);

  const rowsOut = [
    ...shapeDuplicateGroups(
      sharedRows,
      FLASH_KEY_CHECK_ID,
      "flash_encryption_key",
    ),
    ...shapeMissingRows(
      missingRows,
      FLASH_KEY_CHECK_ID,
      "no device_flash_key row found for this serial_number",
    ),
  ];

  return {
    id: FLASH_KEY_CHECK_ID,
    title: "flash_encryption_key uniqueness and presence",
    severity: "high",
    description:
      "flash_encryption_key must be present (joined via serial_number) and unique across the run; sharing it is a security defect.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};
