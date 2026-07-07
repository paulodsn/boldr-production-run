import { query } from "#root/db";
import { COMPLETENESS_SQL } from "#root/checks/queries";
import { CheckResult, DateRange, FailureRow } from "#root/checks/types";

/**
 * Check (16): devices with provisioned_at set but missing any critical
 * field/row — a rollup distinct from the per-field checks above, useful as
 * a single "is this device fully provisioned" view.
 */
export const COMPLETENESS_CHECK_ID = "completeness";

export interface CompletenessRow {
  device_id: number;
  name: string | null;
  serial_number: string | null;
  missing_ble_key: boolean;
  missing_kroot_wrapped: boolean;
  missing_esp_mac: boolean;
  missing_efr_mac: boolean;
  missing_c6_mac: boolean;
  missing_mac_address: boolean;
  missing_serial_number: boolean;
  missing_device_code: boolean;
  missing_aws_key: boolean;
  missing_iot: boolean;
  missing_factory_setup: boolean;
  missing_flash_key: boolean;
  missing_matter_config: boolean;
}

const MISSING_FIELD_LABELS: Array<[keyof CompletenessRow, string]> = [
  ["missing_ble_key", "ble_key"],
  ["missing_kroot_wrapped", "kroot_wrapped"],
  ["missing_esp_mac", "esp_mac"],
  ["missing_efr_mac", "efr_mac"],
  ["missing_c6_mac", "c6_mac"],
  ["missing_mac_address", "mac_address"],
  ["missing_serial_number", "serial_number"],
  ["missing_device_code", "device_code"],
  ["missing_aws_key", "device_aws_key"],
  ["missing_iot", "device_iot"],
  ["missing_factory_setup", "device_factory_setup"],
  ["missing_flash_key", "device_flash_key"],
  ["missing_matter_config", "matter_configuration"],
];

/** Pure: list which critical fields/rows are missing for each device. */
export const shapeCompleteness = (rows: CompletenessRow[]): FailureRow[] => {
  const failures: FailureRow[] = [];
  for (const row of rows) {
    const missing = MISSING_FIELD_LABELS.filter(([key]) => row[key]).map(
      ([, label]) => label,
    );
    if (missing.length > 0) {
      failures.push({
        deviceId: row.device_id,
        name: row.name,
        serialNumber: row.serial_number,
        checkId: COMPLETENESS_CHECK_ID,
        detail: `missing: ${missing.join(", ")}`,
      });
    }
  }
  return failures;
};

export const runCompletenessCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rows = await query<CompletenessRow>(COMPLETENESS_SQL, [
    range.from,
    range.to,
  ]);
  const rowsOut = shapeCompleteness(rows);

  return {
    id: COMPLETENESS_CHECK_ID,
    title: "Provisioning completeness",
    severity: "medium",
    description:
      "Devices with provisioned_at set should have every critical field/row populated (ble_key, kroot_wrapped, MACs, serial_number, device_code, device_aws_key, device_iot, device_factory_setup, device_flash_key, and matter_configuration when matter-compatible).",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};
