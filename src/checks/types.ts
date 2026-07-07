export type Severity = "high" | "medium" | "low";

/** One offending device surfaced by a check, shaped for direct UI rendering. */
export interface FailureRow {
  deviceId: number;
  name: string | null;
  serialNumber: string | null;
  checkId: string;
  detail: string;
}

export interface CheckResult {
  id: string;
  title: string;
  severity: Severity;
  /** One-line explanation of what the check verifies, shown in the UI. */
  description: string;
  failingCount: number;
  rows: FailureRow[];
  /** Optional check-specific extra data (e.g. version distribution, pass rate). */
  meta?: Record<string, unknown>;
}

export interface DateRange {
  from: string;
  to: string;
}
