import { readFileSync } from "fs";
import path from "path";
import { describe, it, expect, beforeAll } from "vitest";
import { JSDOM } from "jsdom";

/**
 * End-to-end render test for the vanilla dashboard: load the real index.html,
 * stub fetch with a representative /api/report payload, execute the real
 * app.js, submit the form, and assert the DOM populates. Exercises the exact
 * render path a browser would (catches DOM-API misuse and API/shape drift)
 * without needing a headless browser.
 */

const PUBLIC = path.resolve(__dirname, "../public");
const html = readFileSync(path.join(PUBLIC, "index.html"), "utf8");
const appJs = readFileSync(path.join(PUBLIC, "app.js"), "utf8");

const fixture = {
  summary: {
    range: { from: "2026-04-01T00:00:00.000", to: "2026-06-30T23:59:59.999" },
    totalDevices: 3,
    byDeviceMode: { complete: 2, humidistat: 1 },
    totalChecks: 4,
    checksWithFailures: 1,
    devicesFailingAnyCheck: 1,
    devicesPassingAllChecks: 2,
  },
  checks: [
    {
      id: "kroot-integrity",
      title: "k-root uniqueness and presence",
      severity: "high",
      description: "kroot_wrapped must be unique and present.",
      failingCount: 1,
      rows: [
        {
          deviceId: 5,
          name: "dev-5",
          serialNumber: "S5",
          checkId: "kroot-integrity",
          detail: 'kroot_wrapped "abc" is shared with device_id(s) 6',
        },
      ],
    },
    {
      id: "device-code-presence",
      title: "device_code presence",
      severity: "low",
      description: "device_code must be present.",
      failingCount: 0,
      rows: [],
    },
    {
      id: "firmware-version-outlier",
      title: "Firmware version consistency",
      severity: "low",
      description: "Reports firmware distribution per chip.",
      failingCount: 0,
      rows: [],
      meta: { distribution: [{ chip: "S3", version: "1.0", count: 2 }] },
    },
    {
      id: "factory-testing-pass-rate",
      title: "Factory testing pass rate",
      severity: "medium",
      description: "Every device should pass factory testing.",
      failingCount: 0,
      rows: [],
      meta: { passRate: 0.5, testedCount: 2, untestedCount: 0 },
    },
  ],
};

// `doc`/`w` are typed loosely: jsdom supplies the real DOM at runtime, and the
// project's tsconfig deliberately omits the "dom" lib (matching boldr-web), so
// DOM global type names are unavailable here.
let dom: JSDOM;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let doc: any;

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeAll(async () => {
  dom = new JSDOM(html, { runScripts: "dangerously", url: "http://localhost/" });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w = dom.window as any;
  // Stub fetch to return the fixture report.
  w.fetch = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(fixture),
    });
  doc = w.document;

  // Execute the real dashboard script in the window context.
  w.eval(appJs);

  // Submit the period form and let the (stubbed) fetch + render settle.
  const form = doc.getElementById("period-form");
  form.dispatchEvent(
    new w.Event("submit", { bubbles: true, cancelable: true }),
  );
  for (let i = 0; i < 10; i++) await tick();
});

describe("dashboard render", () => {
  it("seeds both date inputs on load", () => {
    expect(doc.getElementById("from").value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(doc.getElementById("to").value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("reveals the summary and renders six tiles, leading with the device count", () => {
    expect(doc.getElementById("summary").hidden).toBe(false);
    const tiles = doc.querySelectorAll("#summary-tiles .tile");
    expect(tiles).toHaveLength(6);
    expect(tiles[0].querySelector(".num")?.textContent).toBe("3");
  });

  it("renders one card per check", () => {
    expect(doc.querySelectorAll("#checks .check")).toHaveLength(4);
  });

  it("shows the failing check's row in a table with the conflicting value", () => {
    const failCard = doc.querySelector('.check[data-id="kroot-integrity"]');
    expect(failCard).not.toBeNull();
    expect(failCard?.classList.contains("open")).toBe(true); // failing => expanded
    const cells = failCard?.querySelectorAll("tbody td");
    expect(cells && cells.length).toBeGreaterThan(0);
    const detail = failCard?.querySelector("td.detail")?.textContent ?? "";
    expect(detail).toContain("shared with device_id(s) 6");
  });

  it("renders the firmware distribution meta block", () => {
    const fwCard = doc.querySelector('.check[data-id="firmware-version-outlier"]');
    expect(fwCard?.textContent).toContain("Firmware version distribution");
    expect(fwCard?.querySelector("tbody td")?.textContent).toBe("S3");
  });

  it("renders the factory-testing pass-rate meta line", () => {
    const ftCard = doc.querySelector('.check[data-id="factory-testing-pass-rate"]');
    expect(ftCard?.textContent).toContain("Pass rate (of tested): 50%");
  });

  it("shows a clean message for a passing check with no rows", () => {
    const okCard = doc.querySelector('.check[data-id="device-code-presence"]');
    expect(okCard?.querySelector(".empty")).not.toBeNull();
  });

  it("updates the status line with the run summary", () => {
    expect(doc.getElementById("status")?.textContent).toContain(
      "1/4 checks with failures",
    );
  });
});
