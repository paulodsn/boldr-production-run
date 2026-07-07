import { query } from "#root/db";
import { FACTORY_TESTING_SQL } from "#root/checks/queries";
import { CheckResult, DateRange, FailureRow } from "#root/checks/types";

/**
 * Check (15): factory-testing pass status per device, aggregated with
 * BOOL_AND/FILTER (not a raw join) to avoid fan-out from multiple test
 * criteria rows per device. Flags devices with no factory_testing record
 * and devices with at least one failing criterion; also reports the
 * run-level pass rate among devices that were actually tested.
 */
export const FACTORY_TESTING_CHECK_ID = "factory-testing-pass-rate";

export interface FactoryTestingRow {
  device_id: number;
  name: string | null;
  serial_number: string | null;
  testing_sessions: number;
  all_pass: boolean | null;
  failed_criteria: number;
  total_criteria: number;
}

export interface FactoryTestingShapeResult {
  rowsOut: FailureRow[];
  passRate: number | null;
  testedCount: number;
  untestedCount: number;
}

/** Pure: flag untested/failing devices and compute the run-level pass rate. */
export const shapeFactoryTesting = (
  rows: FactoryTestingRow[],
): FactoryTestingShapeResult => {
  const rowsOut: FailureRow[] = [];
  let testedCount = 0;
  let untestedCount = 0;
  let passingCount = 0;

  for (const row of rows) {
    if (row.testing_sessions === 0) {
      untestedCount += 1;
      rowsOut.push({
        deviceId: row.device_id,
        name: row.name,
        serialNumber: row.serial_number,
        checkId: FACTORY_TESTING_CHECK_ID,
        detail: "no factory_testing record found",
      });
      continue;
    }

    testedCount += 1;
    if (row.failed_criteria > 0) {
      rowsOut.push({
        deviceId: row.device_id,
        name: row.name,
        serialNumber: row.serial_number,
        checkId: FACTORY_TESTING_CHECK_ID,
        detail: `${row.failed_criteria} of ${row.total_criteria} test_criteria failed`,
      });
    } else {
      passingCount += 1;
    }
  }

  const passRate = testedCount > 0 ? passingCount / testedCount : null;

  return { rowsOut, passRate, testedCount, untestedCount };
};

export const runFactoryTestingPassRateCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rows = await query<FactoryTestingRow>(FACTORY_TESTING_SQL, [
    range.from,
    range.to,
  ]);
  const { rowsOut, passRate, testedCount, untestedCount } =
    shapeFactoryTesting(rows);

  return {
    id: FACTORY_TESTING_CHECK_ID,
    title: "Factory testing pass rate",
    severity: "medium",
    description:
      "Every device should have a factory_testing record with all test_criteria passing.",
    failingCount: rowsOut.length,
    rows: rowsOut,
    meta: { passRate, testedCount, untestedCount },
  };
};
