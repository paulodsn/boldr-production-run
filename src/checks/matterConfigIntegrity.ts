import { query } from "#root/db";
import {
  MATTER_MISSING_CONFIG_SQL,
  MATTER_DUPLICATE_FIELDS,
  matterDuplicateFieldSql,
} from "#root/checks/queries";
import {
  DuplicateGroupRow,
  MissingRow,
  shapeDuplicateGroups,
  shapeMissingRows,
} from "#root/checks/shapers";
import { CheckResult, DateRange, FailureRow } from "#root/checks/types";

// ---------------------------------------------------------------------------
// Check (12a): matter_configuration must exist for matter-compatible devices
// ---------------------------------------------------------------------------

export const MATTER_MISSING_CONFIG_CHECK_ID = "matter-missing-config";

export const runMatterMissingConfigCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rows = await query<MissingRow>(MATTER_MISSING_CONFIG_SQL, [
    range.from,
    range.to,
  ]);
  const rowsOut = shapeMissingRows(
    rows,
    MATTER_MISSING_CONFIG_CHECK_ID,
    "is_matter_compatible is true but no matter_configuration row exists",
  );

  return {
    id: MATTER_MISSING_CONFIG_CHECK_ID,
    title: "Matter configuration presence",
    severity: "medium",
    description:
      "Every is_matter_compatible device must have a matter_configuration row.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};

// ---------------------------------------------------------------------------
// Check (12b): matter security fields must be unique across the run
// ---------------------------------------------------------------------------

export const MATTER_DUPLICATE_FIELDS_CHECK_ID = "matter-duplicate-fields";

export const runMatterDuplicateFieldsCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rowsOut: FailureRow[] = [];
  for (const field of MATTER_DUPLICATE_FIELDS) {
    const rows = await query<DuplicateGroupRow>(matterDuplicateFieldSql(field), [
      range.from,
      range.to,
    ]);
    rowsOut.push(
      ...shapeDuplicateGroups(rows, MATTER_DUPLICATE_FIELDS_CHECK_ID, field),
    );
  }

  return {
    id: MATTER_DUPLICATE_FIELDS_CHECK_ID,
    title: "Matter security field uniqueness",
    severity: "high",
    description:
      "passcode, discriminator, qr_code, manual_pairing_code, and matter_uuid have no DB uniqueness constraints; collisions are security-relevant.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};
