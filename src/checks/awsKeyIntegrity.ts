import { query } from "#root/db";
import { AWS_KEY_MISSING_SQL } from "#root/checks/queries";
import { MissingRow, shapeMissingRows } from "#root/checks/shapers";
import { CheckResult, DateRange } from "#root/checks/types";

/**
 * Check (9): every provisioned device must have a device_aws_key row.
 * public_key/certificate_id already have DB uniqueness constraints, so
 * presence/orphan detection is the remaining value here.
 */
export const AWS_KEY_MISSING_CHECK_ID = "aws-key-missing";

export const runAwsKeyMissingCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rows = await query<MissingRow>(AWS_KEY_MISSING_SQL, [
    range.from,
    range.to,
  ]);
  const rowsOut = shapeMissingRows(
    rows,
    AWS_KEY_MISSING_CHECK_ID,
    "no device_aws_key row found",
  );

  return {
    id: AWS_KEY_MISSING_CHECK_ID,
    title: "device_aws_key presence",
    severity: "medium",
    description:
      "Every provisioned device must have a device_aws_key row; per-device certs must never be missing.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};
