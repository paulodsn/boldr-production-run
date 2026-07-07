import { query } from "#root/db";
import {
  BLE_KEY_DUPLICATE_SQL,
  BLE_KEY_MISSING_SQL,
  BLE_KEY_FACTORY_CONSISTENCY_SQL,
} from "#root/checks/queries";
import {
  DuplicateGroupRow,
  MissingRow,
  shapeDuplicateGroups,
  shapeMissingRows,
} from "#root/checks/shapers";
import { CheckResult, DateRange, FailureRow } from "#root/checks/types";

// ---------------------------------------------------------------------------
// Check (5a): ble_key uniqueness + presence on device
// ---------------------------------------------------------------------------

export const BLE_KEY_CHECK_ID = "ble-key-integrity";

export const runBleKeyIntegrityCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const params = [range.from, range.to];
  const [duplicateRows, missingRows] = await Promise.all([
    query<DuplicateGroupRow>(BLE_KEY_DUPLICATE_SQL, params),
    query<MissingRow>(BLE_KEY_MISSING_SQL, params),
  ]);

  const rowsOut = [
    ...shapeDuplicateGroups(duplicateRows, BLE_KEY_CHECK_ID, "ble_key"),
    ...shapeMissingRows(missingRows, BLE_KEY_CHECK_ID, "ble_key is missing"),
  ];

  return {
    id: BLE_KEY_CHECK_ID,
    title: "BLE key uniqueness and presence",
    severity: "high",
    description:
      "ble_key has no DB uniqueness constraint; it must be present and unique across the run.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};

// ---------------------------------------------------------------------------
// Check (5b): device.ble_key vs device_factory_setup.ble_key consistency
// ---------------------------------------------------------------------------

export const BLE_KEY_FACTORY_CONSISTENCY_CHECK_ID = "ble-key-factory-consistency";

export interface BleKeyFactoryConsistencyRow {
  device_id: number;
  name: string | null;
  serial_number: string | null;
  device_ble_key: string | null;
  factory_ble_key: string | null;
}

/** Pure: describe device-vs-factory ble_key mismatches, including "no match found". */
export const shapeBleKeyFactoryConsistency = (
  rows: BleKeyFactoryConsistencyRow[],
): FailureRow[] =>
  rows.map((row) => ({
    deviceId: row.device_id,
    name: row.name,
    serialNumber: row.serial_number,
    checkId: BLE_KEY_FACTORY_CONSISTENCY_CHECK_ID,
    detail:
      row.factory_ble_key === null
        ? "no matching device_factory_setup row found (by device_id, mac_address, or serial_number)"
        : `device.ble_key (${row.device_ble_key ?? "null"}) != device_factory_setup.ble_key (${row.factory_ble_key})`,
  }));

export const runBleKeyFactoryConsistencyCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rows = await query<BleKeyFactoryConsistencyRow>(
    BLE_KEY_FACTORY_CONSISTENCY_SQL,
    [range.from, range.to],
  );
  const rowsOut = shapeBleKeyFactoryConsistency(rows);
  return {
    id: BLE_KEY_FACTORY_CONSISTENCY_CHECK_ID,
    title: "BLE key — device vs factory setup consistency",
    severity: "medium",
    description:
      "device.ble_key must match device_factory_setup.ble_key (matched by device_id, falling back to mac_address/serial_number).",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};
