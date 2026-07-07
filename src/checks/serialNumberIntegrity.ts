import { query } from "#root/db";
import {
  SERIAL_NUMBER_MISSING_SQL,
  SERIAL_NUMBER_DUPLICATE_SQL,
  SERIAL_NUMBER_ORPHAN_FACTORY_SETUP_SQL,
} from "#root/checks/queries";
import {
  DuplicateGroupRow,
  MissingRow,
  shapeDuplicateGroups,
  shapeMissingRows,
} from "#root/checks/shapers";
import { CheckResult, DateRange } from "#root/checks/types";

/**
 * Check (7): device.serial_number must be present, unique across the run,
 * and joinable to device_factory_setup — it is the join key for factory
 * data, so a dup or gap corrupts every serial-based join.
 */
export const SERIAL_NUMBER_CHECK_ID = "serial-number-integrity";

export const runSerialNumberIntegrityCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const params = [range.from, range.to];
  const [missingRows, duplicateRows, orphanRows] = await Promise.all([
    query<MissingRow>(SERIAL_NUMBER_MISSING_SQL, params),
    query<DuplicateGroupRow>(SERIAL_NUMBER_DUPLICATE_SQL, params),
    query<MissingRow>(SERIAL_NUMBER_ORPHAN_FACTORY_SETUP_SQL, params),
  ]);

  const rowsOut = [
    ...shapeMissingRows(missingRows, SERIAL_NUMBER_CHECK_ID, "serial_number is missing"),
    ...shapeDuplicateGroups(duplicateRows, SERIAL_NUMBER_CHECK_ID, "serial_number"),
    ...shapeMissingRows(
      orphanRows,
      SERIAL_NUMBER_CHECK_ID,
      "serial_number has no matching device_factory_setup row",
    ),
  ];

  return {
    id: SERIAL_NUMBER_CHECK_ID,
    title: "serial_number integrity",
    severity: "high",
    description:
      "device.serial_number has no DB uniqueness constraint; it must be present, unique across the run, and present in device_factory_setup.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};
