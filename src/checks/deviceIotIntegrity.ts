import { query } from "#root/db";
import {
  IOT_MISSING_OR_DELETED_SQL,
  IOT_CERT_ARN_SHARED_SQL,
  IOT_CERT_PEM_SHARED_SQL,
} from "#root/checks/queries";
import {
  DuplicateGroupRow,
  MissingRow,
  shapeDuplicateGroups,
  shapeMissingRows,
} from "#root/checks/shapers";
import { CheckResult, DateRange } from "#root/checks/types";

// ---------------------------------------------------------------------------
// Check (10a): device_iot row present and not soft-deleted
// ---------------------------------------------------------------------------

export const IOT_MISSING_CHECK_ID = "iot-missing-or-deleted";

export const runIotMissingCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const rows = await query<MissingRow>(IOT_MISSING_OR_DELETED_SQL, [
    range.from,
    range.to,
  ]);
  const rowsOut = shapeMissingRows(
    rows,
    IOT_MISSING_CHECK_ID,
    "no active device_iot row found (missing or soft-deleted)",
  );

  return {
    id: IOT_MISSING_CHECK_ID,
    title: "device_iot presence",
    severity: "medium",
    description:
      "Every provisioned device must have an active (non-deleted) device_iot row.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};

// ---------------------------------------------------------------------------
// Check (10b): device_iot.iot_cert_arn / iot_cert_pem must not be shared
// ---------------------------------------------------------------------------

export const IOT_CERT_SHARED_CHECK_ID = "iot-cert-shared";

export const runIotCertSharedCheck = async (
  range: DateRange,
): Promise<CheckResult> => {
  const params = [range.from, range.to];
  const [arnRows, pemRows] = await Promise.all([
    query<DuplicateGroupRow>(IOT_CERT_ARN_SHARED_SQL, params),
    query<DuplicateGroupRow>(IOT_CERT_PEM_SHARED_SQL, params),
  ]);

  const rowsOut = [
    ...shapeDuplicateGroups(arnRows, IOT_CERT_SHARED_CHECK_ID, "iot_cert_arn"),
    ...shapeDuplicateGroups(pemRows, IOT_CERT_SHARED_CHECK_ID, "iot_cert_pem"),
  ];

  return {
    id: IOT_CERT_SHARED_CHECK_ID,
    title: "device_iot certificate uniqueness",
    severity: "high",
    description:
      "Neither iot_cert_arn nor iot_cert_pem has a DB uniqueness constraint; a shared cert across devices is a real defect.",
    failingCount: rowsOut.length,
    rows: rowsOut,
  };
};
