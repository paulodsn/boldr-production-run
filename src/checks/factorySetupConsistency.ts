import { query } from "#root/db";
import { FACTORY_SETUP_CONSISTENCY_SQL } from "#root/checks/queries";
import { CheckResult, DateRange, FailureRow } from "#root/checks/types";

/**
 * Check (13): device_factory_setup <-> device consistency. Matched by
 * device_id, falling back to mac_address/serial_number when the device_id
 * link is null. Flags: no matching row at all, missing device_id linkage
 * (matched only via the fallback), mac/serial/ble_key mismatches, and
 * missing thread_mcu_mac (informational).
 */
export const FACTORY_SETUP_CONSISTENCY_CHECK_ID = "factory-setup-consistency";

export interface FactorySetupConsistencyRow {
  device_id: number;
  name: string | null;
  serial_number: string | null;
  device_factory_setup_id: number | null;
  factory_device_id_link: number | null;
  factory_mac_address: string | null;
  device_mac_address: string | null;
  factory_serial_number: string | null;
  device_serial_number: string | null;
  factory_ble_key: string | null;
  device_ble_key: string | null;
  thread_mcu_mac: string | null;
}

/** Pure: describe every mismatch/gap found for a device_factory_setup row. */
export const shapeFactorySetupConsistency = (
  rows: FactorySetupConsistencyRow[],
): FailureRow[] => {
  const failures: FailureRow[] = [];

  for (const row of rows) {
    const problems: string[] = [];

    if (row.device_factory_setup_id === null) {
      problems.push(
        "no device_factory_setup row found (by device_id, mac_address, or serial_number)",
      );
    } else {
      if (row.factory_device_id_link === null) {
        problems.push(
          "device_factory_setup.device_id linkage is missing (matched only via mac_address/serial_number fallback)",
        );
      }
      if (row.factory_mac_address !== row.device_mac_address) {
        problems.push(
          `mac_address mismatch: device=${row.device_mac_address ?? "null"} factory=${row.factory_mac_address ?? "null"}`,
        );
      }
      if (row.factory_serial_number !== row.device_serial_number) {
        problems.push(
          `serial_number mismatch: device=${row.device_serial_number ?? "null"} factory=${row.factory_serial_number ?? "null"}`,
        );
      }
      if (row.factory_ble_key !== row.device_ble_key) {
        problems.push(
          `ble_key mismatch: device=${row.device_ble_key ?? "null"} factory=${row.factory_ble_key ?? "null"}`,
        );
      }
      if (!row.thread_mcu_mac) {
        problems.push("thread_mcu_mac is missing (informational)");
      }
    }

    if (problems.length > 0) {
      failures.push({
        deviceId: row.device_id,
        name: row.name,
        serialNumber: row.serial_number,
        checkId: FACTORY_SETUP_CONSISTENCY_CHECK_ID,
        detail: problems.join("; "),
      });
    }
  }

  return failures;
};

export const runFactorySetupConsistencyCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rows = await query<FactorySetupConsistencyRow>(
    FACTORY_SETUP_CONSISTENCY_SQL,
    [range.from, range.to],
  );
  const rowsOut = shapeFactorySetupConsistency(rows);

  return {
    id: FACTORY_SETUP_CONSISTENCY_CHECK_ID,
    title: "device_factory_setup consistency",
    severity: "medium",
    description:
      "device_factory_setup.mac_address/serial_number/ble_key must match device, device_id linkage must exist, and thread_mcu_mac should be present.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};
