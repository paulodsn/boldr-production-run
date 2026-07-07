import { describe, it, expect } from "vitest";
import {
  shapeDuplicateGroups,
  shapeMissingRows,
  DuplicateGroupRow,
  MissingRow,
} from "#root/checks/shapers";

describe("shapeDuplicateGroups", () => {
  it("emits one FailureRow per member of each duplicate group, naming the others", () => {
    const groups: DuplicateGroupRow[] = [
      {
        value: "AA:BB:CC",
        n: 2,
        device_ids: [10, 20],
        names: ["dev-10", "dev-20"],
        serial_numbers: ["S10", "S20"],
      },
    ];

    const rows = shapeDuplicateGroups(groups, "c6-dup", "c6_mac");

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      deviceId: 10,
      name: "dev-10",
      serialNumber: "S10",
      checkId: "c6-dup",
    });
    expect(rows[0].detail).toContain("AA:BB:CC");
    expect(rows[0].detail).toContain("20"); // references the other device
    expect(rows[1].detail).toContain("10");
  });

  it("returns no rows for an empty group list (a clean run)", () => {
    expect(shapeDuplicateGroups([], "x", "col")).toEqual([]);
  });

  it("tolerates a 3-way collision", () => {
    const rows = shapeDuplicateGroups(
      [
        {
          value: "v",
          n: 3,
          device_ids: [1, 2, 3],
          names: [null, null, null],
          serial_numbers: [null, null, null],
        },
      ],
      "id",
      "field",
    );
    expect(rows).toHaveLength(3);
    expect(rows[0].detail).toContain("2, 3");
  });
});

describe("shapeMissingRows", () => {
  it("supports a static detail string", () => {
    const input: MissingRow[] = [
      { device_id: 1, name: "a", serial_number: "S1" },
    ];
    const rows = shapeMissingRows(input, "aws-missing", "no device_aws_key row");
    expect(rows).toEqual([
      {
        deviceId: 1,
        name: "a",
        serialNumber: "S1",
        checkId: "aws-missing",
        detail: "no device_aws_key row",
      },
    ]);
  });

  it("supports a per-row detail function", () => {
    const input = [{ device_id: 2, name: null, chip: "C6" }];
    const rows = shapeMissingRows(
      input,
      "fw-missing",
      (r) => `no firmware for ${r.chip}`,
    );
    expect(rows[0].detail).toBe("no firmware for C6");
    expect(rows[0].serialNumber).toBeNull();
  });
});
