import { query } from "#root/db";
import { KROOT_DUPLICATE_SQL, KROOT_MISSING_SQL } from "#root/checks/queries";
import {
  DuplicateGroupRow,
  MissingRow,
  shapeDuplicateGroups,
  shapeMissingRows,
} from "#root/checks/shapers";
import { CheckResult, DateRange } from "#root/checks/types";

/** Check (4): kroot_wrapped must be unique across the run and never null/empty. */
export const KROOT_CHECK_ID = "kroot-integrity";

export const runKrootIntegrityCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const params = [range.from, range.to];
  const [duplicateRows, missingRows] = await Promise.all([
    query<DuplicateGroupRow>(KROOT_DUPLICATE_SQL, params),
    query<MissingRow>(KROOT_MISSING_SQL, params),
  ]);

  const rowsOut = [
    ...shapeDuplicateGroups(duplicateRows, KROOT_CHECK_ID, "kroot_wrapped"),
    ...shapeMissingRows(missingRows, KROOT_CHECK_ID, "kroot_wrapped is missing"),
  ];

  return {
    id: KROOT_CHECK_ID,
    title: "k-root uniqueness and presence",
    severity: "high",
    description:
      "kroot_wrapped has no DB uniqueness constraint; it must be present and unique across the run.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};
