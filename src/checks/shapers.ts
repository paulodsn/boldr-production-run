import { FailureRow } from "#root/checks/types";

/**
 * Raw shape of a "duplicate value across the run" query result, i.e. every
 * query in queries.ts that does `GROUP BY <col> HAVING COUNT(*) > 1` and
 * array_aggs the device_id/name/serial_number of each member of the group.
 */
export interface DuplicateGroupRow {
  value: string;
  n: number;
  device_ids: number[];
  names: (string | null)[];
  serial_numbers: (string | null)[];
}

/**
 * Pure shaping: turn duplicate-group query rows into one FailureRow per
 * offending device, listing the other device_ids that share the value.
 * Shared across every "column X must be unique across the run" check
 * (cross-device MACs, kroot_wrapped, ble_key, serial_number, matter fields,
 * iot certs, flash_encryption_key).
 */
export const shapeDuplicateGroups = (
  rows: DuplicateGroupRow[],
  checkId: string,
  fieldLabel: string,
): FailureRow[] => {
  const failures: FailureRow[] = [];
  for (const group of rows) {
    group.device_ids.forEach((deviceId, index) => {
      const otherDeviceIds = group.device_ids.filter((id) => id !== deviceId);
      failures.push({
        deviceId,
        name: group.names[index] ?? null,
        serialNumber: group.serial_numbers[index] ?? null,
        checkId,
        detail: `${fieldLabel} "${group.value}" is shared with device_id(s) ${otherDeviceIds.join(", ")}`,
      });
    });
  }
  return failures;
};

/** Raw shape of a "devices missing a related row" LEFT JOIN ... IS NULL query. */
export interface MissingRow {
  device_id: number;
  name: string | null;
  serial_number?: string | null;
}

/**
 * Pure shaping for "devices missing a row/field" checks. `detail` may be a
 * static string or a function of the row, for checks that need to describe
 * per-row context (e.g. which chip is missing firmware).
 */
export const shapeMissingRows = <T extends MissingRow>(
  rows: T[],
  checkId: string,
  detail: string | ((row: T) => string),
): FailureRow[] =>
  rows.map((row) => ({
    deviceId: row.device_id,
    name: row.name,
    serialNumber: row.serial_number ?? null,
    checkId,
    detail: typeof detail === "function" ? detail(row) : detail,
  }));
