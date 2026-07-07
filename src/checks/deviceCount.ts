import { query } from "#root/db";
import { DEVICE_COUNT_SQL } from "#root/checks/queries";
import { DateRange } from "#root/checks/types";

export interface DeviceCountSummary {
  total: number;
  complete: number;
  humidistat: number;
}

/** Check (1): device count in the run + device_mode breakdown. Feeds the
 * report `summary`, not the failures list — there is nothing to "fail". */
export const getDeviceCountSummary = async (
  range: DateRange,
): Promise<DeviceCountSummary> => {
  const rows = await query<DeviceCountSummary>(DEVICE_COUNT_SQL, [
    range.from,
    range.to,
  ]);
  return rows[0] ?? { total: 0, complete: 0, humidistat: 0 };
};
