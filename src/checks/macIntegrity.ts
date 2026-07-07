import { query } from "#root/db";
import {
  MAC_WITHIN_DEVICE_SQL,
  macCrossDeviceDuplicateSql,
  MAC_DUPLICATE_COLUMNS,
  MAC_CROSS_COLUMN_COLLISION_SQL,
} from "#root/checks/queries";
import { shapeDuplicateGroups, DuplicateGroupRow } from "#root/checks/shapers";
import { CheckResult, DateRange, FailureRow } from "#root/checks/types";

// ---------------------------------------------------------------------------
// Check (2): MAC integrity — within device
// ---------------------------------------------------------------------------

export const MAC_WITHIN_DEVICE_CHECK_ID = "mac-within-device";

export interface MacWithinDeviceRow {
  device_id: number;
  name: string | null;
  serial_number: string | null;
  efr_mac: string | null;
  esp_mac: string | null;
  c6_mac: string | null;
  mac_address: string | null;
}

/** Pure: describe, per offending device, which within-device MAC rule failed. */
export const shapeMacWithinDevice = (
  rows: MacWithinDeviceRow[],
): FailureRow[] =>
  rows.map((row) => {
    const problems: string[] = [];
    if (!row.efr_mac) problems.push("efr_mac is missing");
    if (!row.esp_mac) problems.push("esp_mac is missing");
    if (!row.c6_mac) problems.push("c6_mac is missing");
    if (row.efr_mac && row.esp_mac && row.efr_mac === row.esp_mac) {
      problems.push(`efr_mac equals esp_mac (${row.efr_mac})`);
    }
    if (row.efr_mac && row.c6_mac && row.efr_mac === row.c6_mac) {
      problems.push(`efr_mac equals c6_mac (${row.efr_mac})`);
    }
    if (row.esp_mac && row.c6_mac && row.esp_mac === row.c6_mac) {
      problems.push(`esp_mac equals c6_mac (${row.esp_mac})`);
    }
    if (row.mac_address !== row.esp_mac) {
      problems.push(
        `mac_address (${row.mac_address ?? "null"}) != esp_mac (${row.esp_mac ?? "null"})`,
      );
    }
    return {
      deviceId: row.device_id,
      name: row.name,
      serialNumber: row.serial_number,
      checkId: MAC_WITHIN_DEVICE_CHECK_ID,
      detail: problems.join("; "),
    };
  });

export const runMacWithinDeviceCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rows = await query<MacWithinDeviceRow>(MAC_WITHIN_DEVICE_SQL, [
    range.from,
    range.to,
  ]);
  const rowsOut = shapeMacWithinDevice(rows);
  return {
    id: MAC_WITHIN_DEVICE_CHECK_ID,
    title: "MAC integrity — within device",
    severity: "medium",
    description:
      "efr_mac/esp_mac/c6_mac must be present and mutually distinct on each device; mac_address must equal esp_mac.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};

// ---------------------------------------------------------------------------
// Check (3): MAC integrity — across devices, per column
// ---------------------------------------------------------------------------

export const MAC_CROSS_DEVICE_CHECK_ID = "mac-cross-device";

export const runMacCrossDeviceCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rowsOut: FailureRow[] = [];
  for (const column of MAC_DUPLICATE_COLUMNS) {
    const rows = await query<DuplicateGroupRow>(
      macCrossDeviceDuplicateSql(column),
      [range.from, range.to],
    );
    rowsOut.push(...shapeDuplicateGroups(rows, MAC_CROSS_DEVICE_CHECK_ID, column));
  }
  return {
    id: MAC_CROSS_DEVICE_CHECK_ID,
    title: "MAC integrity — across devices",
    severity: "high",
    description:
      "efr_mac, esp_mac, mac_address, and c6_mac must each be unique across the run (c6_mac has no DB uniqueness constraint, so it is the primary risk here).",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};

// ---------------------------------------------------------------------------
// Check (6): Cross-column MAC collision
// ---------------------------------------------------------------------------

export const MAC_CROSS_COLUMN_CHECK_ID = "mac-cross-column";

export interface MacCrossColumnRow {
  device_id: number;
  name: string | null;
  serial_number: string | null;
  col: string;
  val: string;
}

/** Pure: group raw efr/esp/c6 occurrences by shared value, flag every member. */
export const shapeMacCrossColumn = (rows: MacCrossColumnRow[]): FailureRow[] => {
  const byValue = new Map<string, MacCrossColumnRow[]>();
  for (const row of rows) {
    const group = byValue.get(row.val) ?? [];
    group.push(row);
    byValue.set(row.val, group);
  }

  const failures: FailureRow[] = [];
  for (const group of byValue.values()) {
    for (const row of group) {
      const others = group
        .filter((other) => other !== row)
        .map((other) => `device_id ${other.device_id}.${other.col}`);
      failures.push({
        deviceId: row.device_id,
        name: row.name,
        serialNumber: row.serial_number,
        checkId: MAC_CROSS_COLUMN_CHECK_ID,
        detail: `${row.col} "${row.val}" also appears as ${others.join(", ")}`,
      });
    }
  }
  return failures;
};

export const runMacCrossColumnCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rows = await query<MacCrossColumnRow>(MAC_CROSS_COLUMN_COLLISION_SQL, [
    range.from,
    range.to,
  ]);
  const rowsOut = shapeMacCrossColumn(rows);
  return {
    id: MAC_CROSS_COLUMN_CHECK_ID,
    title: "MAC integrity — cross-column collision",
    severity: "high",
    description:
      "A MAC value must not appear in more than one of efr_mac/esp_mac/c6_mac across the run, even across different devices (mac_address excluded — see 'within device' check).",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};
