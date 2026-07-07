import { query } from "#root/db";
import {
  FIRMWARE_VERSIONS_SQL,
  FIRMWARE_MISSING_CHIP_SQL,
} from "#root/checks/queries";
import { MissingRow, shapeMissingRows } from "#root/checks/shapers";
import { CheckResult, DateRange, FailureRow } from "#root/checks/types";

// ---------------------------------------------------------------------------
// Check (14a): every device must have a firmware_device row per chip
// ---------------------------------------------------------------------------

export const FIRMWARE_MISSING_CHIP_CHECK_ID = "firmware-missing-chip";

export interface FirmwareMissingChipRow extends MissingRow {
  chip: string;
}

export const runFirmwareMissingChipCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rows = await query<FirmwareMissingChipRow>(FIRMWARE_MISSING_CHIP_SQL, [
    range.from,
    range.to,
  ]);
  const rowsOut = shapeMissingRows(
    rows,
    FIRMWARE_MISSING_CHIP_CHECK_ID,
    (row) => `no firmware_device row for chip ${row.chip}`,
  );

  return {
    id: FIRMWARE_MISSING_CHIP_CHECK_ID,
    title: "Firmware presence per chip",
    severity: "medium",
    description:
      "Every device should have a firmware_device row for each of S3, C6, and EFR.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};

// ---------------------------------------------------------------------------
// Check (14b): flag devices running a minority firmware version per chip
// ---------------------------------------------------------------------------

export const FIRMWARE_VERSION_OUTLIER_CHECK_ID = "firmware-version-outlier";

export interface FirmwareVersionRow {
  device_id: number;
  name: string | null;
  serial_number: string | null;
  chip: string;
  version: string;
}

export interface FirmwareVersionDistributionEntry {
  chip: string;
  version: string;
  count: number;
}

/** Pure: compute the per-chip version distribution and flag minority versions. */
export const shapeFirmwareVersionOutliers = (
  rows: FirmwareVersionRow[],
): { rowsOut: FailureRow[]; distribution: FirmwareVersionDistributionEntry[] } => {
  const countsByChip = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const versions = countsByChip.get(row.chip) ?? new Map<string, number>();
    versions.set(row.version, (versions.get(row.version) ?? 0) + 1);
    countsByChip.set(row.chip, versions);
  }

  const majorityVersionByChip = new Map<string, string>();
  const distribution: FirmwareVersionDistributionEntry[] = [];
  for (const [chip, versions] of countsByChip) {
    let majorityVersion: string | null = null;
    let majorityCount = -1;
    for (const [version, count] of versions) {
      distribution.push({ chip, version, count });
      if (count > majorityCount) {
        majorityCount = count;
        majorityVersion = version;
      }
    }
    if (majorityVersion !== null) {
      majorityVersionByChip.set(chip, majorityVersion);
    }
  }
  distribution.sort((a, b) =>
    a.chip === b.chip ? b.count - a.count : a.chip.localeCompare(b.chip),
  );

  const rowsOut: FailureRow[] = [];
  for (const row of rows) {
    const majorityVersion = majorityVersionByChip.get(row.chip);
    if (majorityVersion !== undefined && row.version !== majorityVersion) {
      rowsOut.push({
        deviceId: row.device_id,
        name: row.name,
        serialNumber: row.serial_number,
        checkId: FIRMWARE_VERSION_OUTLIER_CHECK_ID,
        detail: `chip ${row.chip} version "${row.version}" differs from the run majority "${majorityVersion}"`,
      });
    }
  }

  return { rowsOut, distribution };
};

export const runFirmwareVersionOutlierCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rows = await query<FirmwareVersionRow>(FIRMWARE_VERSIONS_SQL, [
    range.from,
    range.to,
  ]);
  const { rowsOut, distribution } = shapeFirmwareVersionOutliers(rows);

  return {
    id: FIRMWARE_VERSION_OUTLIER_CHECK_ID,
    title: "Firmware version consistency",
    severity: "low",
    description:
      "Reports the firmware version distribution per chip and flags devices running a minority version within the run.",
    failingCount: rowsOut.length,
    rows: rowsOut,
    meta: { distribution },
  };
};
