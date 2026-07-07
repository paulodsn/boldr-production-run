/**
 * All SQL for the sanity dashboard lives in this one file (see README
 * "Schema drift from boldr-web"). Every query is scoped by the shared `run`
 * CTE below, bound to `provisioned_at BETWEEN $1 AND $2` — a run is defined
 * by the provisioned_at date range alone (Beemo Handoff decision #1).
 *
 * Source schema: boldr-software/boldr-web/prisma/schema.prisma (read-only
 * reference; this repo does not own or modify it).
 *
 * All queries are read-only SELECTs, enforced additionally by src/db.ts.
 */

/** Shared scope: every device provisioned in [$1, $2]. */
const RUN_CTE = `
  SELECT *
  FROM device
  WHERE provisioned_at BETWEEN $1 AND $2
`;

const withRun = (body: string): string => `WITH run AS (${RUN_CTE})\n${body}`;

// ---------------------------------------------------------------------------
// (1) Device count + context
// ---------------------------------------------------------------------------

export const DEVICE_COUNT_SQL = withRun(`
  SELECT
    COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE device_mode = 'COMPLETE')::int AS complete,
    COUNT(*) FILTER (WHERE device_mode = 'HUMIDISTAT')::int AS humidistat
  FROM run;
`);

// ---------------------------------------------------------------------------
// (2) MAC integrity — within device (distinctness/nulls + mac_address==esp_mac)
// ---------------------------------------------------------------------------

export const MAC_WITHIN_DEVICE_SQL = withRun(`
  SELECT device_id, name, serial_number, efr_mac, esp_mac, c6_mac, mac_address
  FROM run
  WHERE efr_mac IS NULL OR efr_mac = ''
     OR esp_mac IS NULL OR esp_mac = ''
     OR c6_mac  IS NULL OR c6_mac  = ''
     OR efr_mac = esp_mac
     OR efr_mac = c6_mac
     OR esp_mac = c6_mac
     OR mac_address IS DISTINCT FROM esp_mac
  ORDER BY device_id;
`);

// ---------------------------------------------------------------------------
// (3) MAC integrity — across devices, one column at a time
// ---------------------------------------------------------------------------

/** Fixed whitelist — never derived from request input, safe to interpolate. */
export const MAC_DUPLICATE_COLUMNS = [
  "efr_mac",
  "esp_mac",
  "mac_address",
  "c6_mac",
] as const;
export type MacDuplicateColumn = (typeof MAC_DUPLICATE_COLUMNS)[number];

export const macCrossDeviceDuplicateSql = (column: MacDuplicateColumn): string =>
  withRun(`
    SELECT ${column} AS value,
           COUNT(*)::int AS n,
           array_agg(device_id) AS device_ids,
           array_agg(name) AS names,
           array_agg(serial_number) AS serial_numbers
    FROM run
    WHERE ${column} IS NOT NULL AND ${column} <> ''
    GROUP BY ${column}
    HAVING COUNT(*) > 1;
  `);

// ---------------------------------------------------------------------------
// (6) Cross-column MAC collision (efr/esp/c6 only — mac_address excluded,
// it is checked for equality with esp_mac in (2) instead; see plan).
// ---------------------------------------------------------------------------

export const MAC_CROSS_COLUMN_COLLISION_SQL = withRun(`
  , macs AS (
    SELECT device_id, name, serial_number, 'efr_mac' AS col, efr_mac AS val
    FROM run WHERE efr_mac IS NOT NULL AND efr_mac <> ''
    UNION ALL
    SELECT device_id, name, serial_number, 'esp_mac', esp_mac
    FROM run WHERE esp_mac IS NOT NULL AND esp_mac <> ''
    UNION ALL
    SELECT device_id, name, serial_number, 'c6_mac', c6_mac
    FROM run WHERE c6_mac IS NOT NULL AND c6_mac <> ''
  ),
  dupes AS (
    SELECT val FROM macs GROUP BY val HAVING COUNT(*) > 1
  )
  SELECT m.device_id, m.name, m.serial_number, m.col, m.val
  FROM macs m
  JOIN dupes d ON d.val = m.val
  ORDER BY m.val, m.device_id, m.col;
`);

// ---------------------------------------------------------------------------
// (4) k-root: uniqueness + presence
// ---------------------------------------------------------------------------

export const KROOT_DUPLICATE_SQL = withRun(`
  SELECT kroot_wrapped AS value,
         COUNT(*)::int AS n,
         array_agg(device_id) AS device_ids,
         array_agg(name) AS names,
         array_agg(serial_number) AS serial_numbers
  FROM run
  WHERE kroot_wrapped IS NOT NULL AND kroot_wrapped <> ''
  GROUP BY kroot_wrapped
  HAVING COUNT(*) > 1;
`);

export const KROOT_MISSING_SQL = withRun(`
  SELECT device_id, name, serial_number
  FROM run
  WHERE kroot_wrapped IS NULL OR kroot_wrapped = ''
  ORDER BY device_id;
`);

// ---------------------------------------------------------------------------
// (5) BLE key: uniqueness + presence + device_factory_setup consistency
// ---------------------------------------------------------------------------

export const BLE_KEY_DUPLICATE_SQL = withRun(`
  SELECT ble_key AS value,
         COUNT(*)::int AS n,
         array_agg(device_id) AS device_ids,
         array_agg(name) AS names,
         array_agg(serial_number) AS serial_numbers
  FROM run
  WHERE ble_key IS NOT NULL AND ble_key <> ''
  GROUP BY ble_key
  HAVING COUNT(*) > 1;
`);

export const BLE_KEY_MISSING_SQL = withRun(`
  SELECT device_id, name, serial_number
  FROM run
  WHERE ble_key IS NULL OR ble_key = ''
  ORDER BY device_id;
`);

/**
 * device_factory_setup match: prefer device_id linkage, fall back to
 * mac_address/serial_number when device_id is null (~2% of rows per Step 1
 * findings). Shared shape reused by the factory-setup consistency check (13).
 */
const FACTORY_SETUP_LATERAL_MATCH = `
  LEFT JOIN LATERAL (
    SELECT fs.*
    FROM device_factory_setup fs
    WHERE fs.device_id = r.device_id
       OR fs.mac_address = r.mac_address
       OR fs.serial_number = r.serial_number
    ORDER BY (fs.device_id = r.device_id) DESC NULLS LAST
    LIMIT 1
  ) fs ON true
`;

export const BLE_KEY_FACTORY_CONSISTENCY_SQL = withRun(`
  SELECT r.device_id, r.name, r.serial_number,
         r.ble_key AS device_ble_key, fs.ble_key AS factory_ble_key
  FROM run r
  ${FACTORY_SETUP_LATERAL_MATCH}
  WHERE fs.ble_key IS DISTINCT FROM r.ble_key
  ORDER BY r.device_id;
`);

// ---------------------------------------------------------------------------
// (7) serial_number: presence + uniqueness + orphan vs device_factory_setup
// ---------------------------------------------------------------------------

export const SERIAL_NUMBER_MISSING_SQL = withRun(`
  SELECT device_id, name
  FROM run
  WHERE serial_number IS NULL OR serial_number = ''
  ORDER BY device_id;
`);

export const SERIAL_NUMBER_DUPLICATE_SQL = withRun(`
  SELECT serial_number AS value,
         COUNT(*)::int AS n,
         array_agg(device_id) AS device_ids,
         array_agg(name) AS names,
         array_agg(serial_number) AS serial_numbers
  FROM run
  WHERE serial_number IS NOT NULL AND serial_number <> ''
  GROUP BY serial_number
  HAVING COUNT(*) > 1;
`);

export const SERIAL_NUMBER_ORPHAN_FACTORY_SETUP_SQL = withRun(`
  SELECT r.device_id, r.name, r.serial_number
  FROM run r
  LEFT JOIN device_factory_setup fs ON fs.serial_number = r.serial_number
  WHERE r.serial_number IS NOT NULL AND r.serial_number <> ''
    AND fs.device_factory_setup_id IS NULL
  ORDER BY r.device_id;
`);

// ---------------------------------------------------------------------------
// (8) device_code: presence (already @unique, so presence is the value)
// ---------------------------------------------------------------------------

export const DEVICE_CODE_MISSING_SQL = withRun(`
  SELECT device_id, name, serial_number
  FROM run
  WHERE device_code IS NULL OR device_code = ''
  ORDER BY device_id;
`);

// ---------------------------------------------------------------------------
// (9) device_aws_key: row present per device
// ---------------------------------------------------------------------------

export const AWS_KEY_MISSING_SQL = withRun(`
  SELECT r.device_id, r.name, r.serial_number
  FROM run r
  LEFT JOIN device_aws_key k ON k.device_id = r.device_id
  WHERE k.device_aws_key_id IS NULL
  ORDER BY r.device_id;
`);

// ---------------------------------------------------------------------------
// (10) device_iot: row present, not soft-deleted, cert not shared
// ---------------------------------------------------------------------------

export const IOT_MISSING_OR_DELETED_SQL = withRun(`
  SELECT r.device_id, r.name, r.serial_number
  FROM run r
  LEFT JOIN device_iot i ON i.device_id = r.device_id
  WHERE i.device_iot_id IS NULL OR i.deleted_at IS NOT NULL
  ORDER BY r.device_id;
`);

export const IOT_CERT_ARN_SHARED_SQL = withRun(`
  SELECT i.iot_cert_arn AS value,
         COUNT(*)::int AS n,
         array_agg(r.device_id) AS device_ids,
         array_agg(r.name) AS names,
         array_agg(r.serial_number) AS serial_numbers
  FROM device_iot i
  JOIN run r ON r.device_id = i.device_id
  WHERE i.deleted_at IS NULL
  GROUP BY i.iot_cert_arn
  HAVING COUNT(*) > 1;
`);

export const IOT_CERT_PEM_SHARED_SQL = withRun(`
  SELECT i.iot_cert_pem AS value,
         COUNT(*)::int AS n,
         array_agg(r.device_id) AS device_ids,
         array_agg(r.name) AS names,
         array_agg(r.serial_number) AS serial_numbers
  FROM device_iot i
  JOIN run r ON r.device_id = i.device_id
  WHERE i.deleted_at IS NULL
  GROUP BY i.iot_cert_pem
  HAVING COUNT(*) > 1;
`);

// ---------------------------------------------------------------------------
// (11) device_flash_key: shared key (join via serial_number) + presence
// ---------------------------------------------------------------------------

export const FLASH_KEY_SHARED_SQL = withRun(`
  SELECT fk.flash_encryption_key AS value,
         COUNT(*)::int AS n,
         array_agg(r.device_id) AS device_ids,
         array_agg(r.name) AS names,
         array_agg(r.serial_number) AS serial_numbers
  FROM device_flash_key fk
  JOIN run r ON r.serial_number = fk.serial_number
  GROUP BY fk.flash_encryption_key
  HAVING COUNT(*) > 1;
`);

export const FLASH_KEY_MISSING_SQL = withRun(`
  SELECT r.device_id, r.name, r.serial_number
  FROM run r
  LEFT JOIN device_flash_key fk ON fk.serial_number = r.serial_number
  WHERE r.serial_number IS NOT NULL AND r.serial_number <> ''
    AND fk.serial_number IS NULL
  ORDER BY r.device_id;
`);

// ---------------------------------------------------------------------------
// (12) matter_configuration: missing config + duplicate security fields
// ---------------------------------------------------------------------------

export const MATTER_MISSING_CONFIG_SQL = withRun(`
  SELECT r.device_id, r.name, r.serial_number
  FROM run r
  LEFT JOIN matter_configuration m ON m.device_id = r.device_id
  WHERE r.is_matter_compatible = true AND m.matter_configuration_id IS NULL
  ORDER BY r.device_id;
`);

/** Fixed whitelist — never derived from request input, safe to interpolate. */
export const MATTER_DUPLICATE_FIELDS = [
  "passcode",
  "discriminator",
  "qr_code",
  "manual_pairing_code",
  "matter_uuid",
] as const;
export type MatterDuplicateField = (typeof MATTER_DUPLICATE_FIELDS)[number];

export const matterDuplicateFieldSql = (field: MatterDuplicateField): string =>
  withRun(`
    SELECT m.${field} AS value,
           COUNT(*)::int AS n,
           array_agg(r.device_id) AS device_ids,
           array_agg(r.name) AS names,
           array_agg(r.serial_number) AS serial_numbers
    FROM matter_configuration m
    JOIN run r ON r.device_id = m.device_id
    GROUP BY m.${field}
    HAVING COUNT(*) > 1;
  `);

// ---------------------------------------------------------------------------
// (13) device_factory_setup <-> device consistency
// ---------------------------------------------------------------------------

export const FACTORY_SETUP_CONSISTENCY_SQL = withRun(`
  SELECT
    r.device_id, r.name, r.serial_number,
    fs.device_factory_setup_id,
    fs.device_id AS factory_device_id_link,
    fs.mac_address AS factory_mac_address, r.mac_address AS device_mac_address,
    fs.serial_number AS factory_serial_number, r.serial_number AS device_serial_number,
    fs.ble_key AS factory_ble_key, r.ble_key AS device_ble_key,
    fs.thread_mcu_mac
  FROM run r
  ${FACTORY_SETUP_LATERAL_MATCH}
  ORDER BY r.device_id;
`);

// ---------------------------------------------------------------------------
// (14) Firmware version consistency per chip
// ---------------------------------------------------------------------------

export const FIRMWARE_VERSIONS_SQL = withRun(`
  SELECT r.device_id, r.name, r.serial_number, fd.chip::text AS chip, f.version
  FROM run r
  JOIN firmware_device fd ON fd.device_id = r.device_id
  JOIN firmware f ON f.firmware_id = fd.firmware_id
  ORDER BY fd.chip, r.device_id;
`);

/**
 * Expected chips are derived from the live `Chip` enum rather than hardcoded,
 * because the enum's membership differs by environment (e.g. {S3, C6, EFR} on
 * some DBs, {S3, C6} on production). Hardcoding a value the DB's enum does not
 * define raises `invalid input value for enum "Chip"` and fails the whole
 * report. `enum_range(NULL::"Chip")` returns every declared chip in order.
 */
export const FIRMWARE_MISSING_CHIP_SQL = withRun(`
  , chips AS (
    SELECT unnest(enum_range(NULL::"Chip")) AS chip
  )
  SELECT r.device_id, r.name, r.serial_number, c.chip::text AS chip
  FROM run r
  CROSS JOIN chips c
  LEFT JOIN firmware_device fd ON fd.device_id = r.device_id AND fd.chip = c.chip
  WHERE fd.device_id IS NULL
  ORDER BY r.device_id, c.chip;
`);

// ---------------------------------------------------------------------------
// (15) Factory testing pass rate
// ---------------------------------------------------------------------------

export const FACTORY_TESTING_SQL = withRun(`
  SELECT r.device_id, r.name, r.serial_number,
         COUNT(DISTINCT ft.factory_testing_id)::int AS testing_sessions,
         BOOL_AND(tc.pass) AS all_pass,
         COUNT(tc.*) FILTER (WHERE tc.pass = false)::int AS failed_criteria,
         COUNT(tc.*)::int AS total_criteria
  FROM run r
  LEFT JOIN factory_testing ft ON ft.device_id = r.device_id
  LEFT JOIN test_criteria tc ON tc.factory_testing_id = ft.factory_testing_id
  GROUP BY r.device_id, r.name, r.serial_number
  ORDER BY r.device_id;
`);

// ---------------------------------------------------------------------------
// (16) Completeness
// ---------------------------------------------------------------------------

export const COMPLETENESS_SQL = withRun(`
  SELECT r.device_id, r.name, r.serial_number,
    (r.ble_key IS NULL OR r.ble_key = '') AS missing_ble_key,
    (r.kroot_wrapped IS NULL OR r.kroot_wrapped = '') AS missing_kroot_wrapped,
    (r.esp_mac IS NULL OR r.esp_mac = '') AS missing_esp_mac,
    (r.efr_mac IS NULL OR r.efr_mac = '') AS missing_efr_mac,
    (r.c6_mac IS NULL OR r.c6_mac = '') AS missing_c6_mac,
    (r.mac_address IS NULL OR r.mac_address = '') AS missing_mac_address,
    (r.serial_number IS NULL OR r.serial_number = '') AS missing_serial_number,
    (r.device_code IS NULL OR r.device_code = '') AS missing_device_code,
    (ak.device_aws_key_id IS NULL) AS missing_aws_key,
    (io.device_iot_id IS NULL OR io.deleted_at IS NOT NULL) AS missing_iot,
    (fs.device_factory_setup_id IS NULL) AS missing_factory_setup,
    (fk.serial_number IS NULL) AS missing_flash_key,
    (r.is_matter_compatible AND mc.matter_configuration_id IS NULL) AS missing_matter_config
  FROM run r
  LEFT JOIN device_aws_key       ak ON ak.device_id = r.device_id
  LEFT JOIN device_iot           io ON io.device_id = r.device_id
  LEFT JOIN device_factory_setup fs ON fs.device_id = r.device_id
  LEFT JOIN device_flash_key     fk ON fk.serial_number = r.serial_number
  LEFT JOIN matter_configuration mc ON mc.device_id = r.device_id
  ORDER BY r.device_id;
`);
