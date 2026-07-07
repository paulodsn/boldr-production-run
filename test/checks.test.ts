import { describe, it, expect } from "vitest";
import {
  shapeMacWithinDevice,
  shapeMacCrossColumn,
  MacWithinDeviceRow,
  MacCrossColumnRow,
} from "#root/checks/macIntegrity";
import {
  shapeFactorySetupConsistency,
  FactorySetupConsistencyRow,
} from "#root/checks/factorySetupConsistency";
import { shapeCompleteness, CompletenessRow } from "#root/checks/completeness";
import {
  shapeFirmwareVersionOutliers,
  FirmwareVersionRow,
} from "#root/checks/firmwareConsistency";
import {
  shapeFactoryTesting,
  FactoryTestingRow,
} from "#root/checks/factoryTestingPassRate";

const macRow = (o: Partial<MacWithinDeviceRow>): MacWithinDeviceRow => ({
  device_id: 1,
  name: "d",
  serial_number: "S",
  efr_mac: "EF:00",
  esp_mac: "ES:00",
  c6_mac: "C6:00",
  mac_address: "ES:00", // by design equals esp_mac
  ...o,
});

describe("shapeMacWithinDevice", () => {
  it("flags a missing c6_mac", () => {
    const [row] = shapeMacWithinDevice([macRow({ c6_mac: null })]);
    expect(row.detail).toContain("c6_mac is missing");
  });

  it("flags equal chip MACs", () => {
    const [row] = shapeMacWithinDevice([macRow({ efr_mac: "ES:00" })]);
    // efr == esp, and now mac_address(ES:00) == esp(ES:00) is fine
    expect(row.detail).toContain("efr_mac equals esp_mac");
  });

  it("flags mac_address that does not equal esp_mac", () => {
    const [row] = shapeMacWithinDevice([macRow({ mac_address: "OTHER" })]);
    expect(row.detail).toContain("mac_address");
    expect(row.detail).toContain("esp_mac");
  });

  it("a clean device (only offending rows reach the shaper) still reports no problems", () => {
    // The SQL only returns offenders, but a clean row passed in yields an empty detail.
    const [row] = shapeMacWithinDevice([macRow({})]);
    expect(row.detail).toBe("");
  });
});

describe("shapeMacCrossColumn", () => {
  it("groups a value shared across columns/devices and flags every occurrence", () => {
    const input: MacCrossColumnRow[] = [
      { device_id: 1, name: "a", serial_number: "S1", col: "efr_mac", val: "SHARED" },
      { device_id: 2, name: "b", serial_number: "S2", col: "esp_mac", val: "SHARED" },
    ];
    const rows = shapeMacCrossColumn(input);
    expect(rows).toHaveLength(2);
    expect(rows[0].detail).toContain("device_id 2.esp_mac");
    expect(rows[1].detail).toContain("device_id 1.efr_mac");
  });
});

describe("shapeFactorySetupConsistency", () => {
  const base: FactorySetupConsistencyRow = {
    device_id: 1,
    name: "d",
    serial_number: "S1",
    device_factory_setup_id: 99,
    factory_device_id_link: 1,
    factory_mac_address: "M",
    device_mac_address: "M",
    factory_serial_number: "S1",
    device_serial_number: "S1",
    factory_ble_key: "B",
    device_ble_key: "B",
    thread_mcu_mac: "T",
  };

  it("flags a missing factory_setup row", () => {
    const rows = shapeFactorySetupConsistency([
      { ...base, device_factory_setup_id: null },
    ]);
    expect(rows[0].detail).toContain("no device_factory_setup row");
  });

  it("flags a ble_key mismatch", () => {
    const rows = shapeFactorySetupConsistency([
      { ...base, factory_ble_key: "DIFFERENT" },
    ]);
    expect(rows[0].detail).toContain("ble_key mismatch");
  });

  it("does not flag a fully-consistent device", () => {
    expect(shapeFactorySetupConsistency([base])).toEqual([]);
  });
});

describe("shapeCompleteness", () => {
  const complete: CompletenessRow = {
    device_id: 1,
    name: "d",
    serial_number: "S",
    missing_ble_key: false,
    missing_kroot_wrapped: false,
    missing_esp_mac: false,
    missing_efr_mac: false,
    missing_c6_mac: false,
    missing_mac_address: false,
    missing_serial_number: false,
    missing_device_code: false,
    missing_aws_key: false,
    missing_iot: false,
    missing_factory_setup: false,
    missing_flash_key: false,
    missing_matter_config: false,
  };

  it("lists exactly the missing fields", () => {
    const rows = shapeCompleteness([
      { ...complete, missing_kroot_wrapped: true, missing_aws_key: true },
    ]);
    expect(rows[0].detail).toBe("missing: kroot_wrapped, device_aws_key");
  });

  it("does not flag a complete device", () => {
    expect(shapeCompleteness([complete])).toEqual([]);
  });
});

describe("shapeFirmwareVersionOutliers", () => {
  it("flags minority versions per chip and reports the distribution", () => {
    const rows: FirmwareVersionRow[] = [
      { device_id: 1, name: "a", serial_number: "S1", chip: "S3", version: "1.0" },
      { device_id: 2, name: "b", serial_number: "S2", chip: "S3", version: "1.0" },
      { device_id: 3, name: "c", serial_number: "S3", chip: "S3", version: "0.9" },
    ];
    const { rowsOut, distribution } = shapeFirmwareVersionOutliers(rows);
    expect(rowsOut).toHaveLength(1);
    expect(rowsOut[0].deviceId).toBe(3);
    expect(rowsOut[0].detail).toContain("0.9");
    expect(rowsOut[0].detail).toContain("1.0");
    expect(distribution).toContainEqual({ chip: "S3", version: "1.0", count: 2 });
  });

  it("does not flag when all devices share the same version", () => {
    const rows: FirmwareVersionRow[] = [
      { device_id: 1, name: "a", serial_number: "S1", chip: "C6", version: "2.0" },
      { device_id: 2, name: "b", serial_number: "S2", chip: "C6", version: "2.0" },
    ];
    const { rowsOut } = shapeFirmwareVersionOutliers(rows);
    expect(rowsOut).toEqual([]);
  });
});

describe("shapeFactoryTesting", () => {
  const row = (o: Partial<FactoryTestingRow>): FactoryTestingRow => ({
    device_id: 1,
    name: "d",
    serial_number: "S",
    testing_sessions: 1,
    all_pass: true,
    failed_criteria: 0,
    total_criteria: 5,
    ...o,
  });

  it("flags untested devices and counts them", () => {
    const { rowsOut, untestedCount, passRate } = shapeFactoryTesting([
      row({ testing_sessions: 0, all_pass: null, total_criteria: 0 }),
    ]);
    expect(untestedCount).toBe(1);
    expect(rowsOut[0].detail).toContain("no factory_testing record");
    expect(passRate).toBeNull(); // nobody tested
  });

  it("flags devices with failing criteria and computes pass rate among tested", () => {
    const { rowsOut, passRate, testedCount } = shapeFactoryTesting([
      row({ failed_criteria: 2 }),
      row({ device_id: 2, failed_criteria: 0 }),
    ]);
    expect(testedCount).toBe(2);
    expect(passRate).toBe(0.5);
    expect(rowsOut).toHaveLength(1);
    expect(rowsOut[0].detail).toContain("2 of 5");
  });
});
