import { getDeviceCountSummary } from "#root/checks/deviceCount";
import {
  runMacWithinDeviceCheck,
  runMacCrossDeviceCheck,
  runMacCrossColumnCheck,
} from "#root/checks/macIntegrity";
import { runKrootIntegrityCheck } from "#root/checks/krootIntegrity";
import {
  runBleKeyIntegrityCheck,
  runBleKeyFactoryConsistencyCheck,
} from "#root/checks/bleKeyIntegrity";
import { runSerialNumberIntegrityCheck } from "#root/checks/serialNumberIntegrity";
import { runDeviceCodePresenceCheck } from "#root/checks/deviceCodePresence";
import { runAwsKeyMissingCheck } from "#root/checks/awsKeyIntegrity";
import {
  runIotMissingCheck,
  runIotCertSharedCheck,
} from "#root/checks/deviceIotIntegrity";
import { runFlashKeyIntegrityCheck } from "#root/checks/flashKeyIntegrity";
import {
  runMatterMissingConfigCheck,
  runMatterDuplicateFieldsCheck,
} from "#root/checks/matterConfigIntegrity";
import { runFactorySetupConsistencyCheck } from "#root/checks/factorySetupConsistency";
import {
  runFirmwareMissingChipCheck,
  runFirmwareVersionOutlierCheck,
} from "#root/checks/firmwareConsistency";
import { runFactoryTestingPassRateCheck } from "#root/checks/factoryTestingPassRate";
import { runCompletenessCheck } from "#root/checks/completeness";
import { CheckResult, DateRange } from "#root/checks/types";

export interface Report {
  summary: {
    range: DateRange;
    totalDevices: number;
    byDeviceMode: { complete: number; humidistat: number };
    totalChecks: number;
    checksWithFailures: number;
    devicesFailingAnyCheck: number;
    devicesPassingAllChecks: number;
  };
  checks: CheckResult[];
}

/** Every failure-oriented check, run in parallel and scoped to the same range. */
const CHECK_RUNNERS: Array<(range: DateRange) => Promise<CheckResult>> = [
  runMacWithinDeviceCheck,
  runMacCrossDeviceCheck,
  runMacCrossColumnCheck,
  runKrootIntegrityCheck,
  runBleKeyIntegrityCheck,
  runBleKeyFactoryConsistencyCheck,
  runSerialNumberIntegrityCheck,
  runDeviceCodePresenceCheck,
  runAwsKeyMissingCheck,
  runIotMissingCheck,
  runIotCertSharedCheck,
  runFlashKeyIntegrityCheck,
  runMatterMissingConfigCheck,
  runMatterDuplicateFieldsCheck,
  runFactorySetupConsistencyCheck,
  runFirmwareMissingChipCheck,
  runFirmwareVersionOutlierCheck,
  runFactoryTestingPassRateCheck,
  runCompletenessCheck,
];

export const runAllChecks = async (range: DateRange): Promise<Report> => {
  const [deviceCount, checks] = await Promise.all([
    getDeviceCountSummary(range),
    Promise.all(CHECK_RUNNERS.map((run) => run(range))),
  ]);

  const devicesFailingAnyCheck = new Set<number>();
  let checksWithFailures = 0;
  for (const check of checks) {
    if (check.failingCount > 0) {
      checksWithFailures += 1;
    }
    for (const row of check.rows) {
      devicesFailingAnyCheck.add(row.deviceId);
    }
  }

  return {
    summary: {
      range,
      totalDevices: deviceCount.total,
      byDeviceMode: {
        complete: deviceCount.complete,
        humidistat: deviceCount.humidistat,
      },
      totalChecks: checks.length,
      checksWithFailures,
      devicesFailingAnyCheck: devicesFailingAnyCheck.size,
      devicesPassingAllChecks: Math.max(
        deviceCount.total - devicesFailingAnyCheck.size,
        0,
      ),
    },
    checks,
  };
};
