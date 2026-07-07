"use strict";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, children = []) => {
  const node = document.createElement(tag);
  const { dataset, ...rest } = props;
  Object.assign(node, rest);
  if (dataset) Object.assign(node.dataset, dataset);
  for (const child of [].concat(children)) {
    if (child == null) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
};

const fmtDate = (d) => d.toISOString().slice(0, 10);

/** Seed the date inputs to a sensible default window ending today. */
const seedDefaultRange = () => {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - 90);
  $("from").value = fmtDate(from);
  $("to").value = fmtDate(to);
};

let lastReport = null;

const setStatus = (msg, isError = false) => {
  const node = $("status");
  node.textContent = msg;
  node.classList.toggle("error", isError);
};

const sevClass = (sev) => `sev-${sev}`;

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const renderSummary = (summary) => {
  const tiles = $("summary-tiles");
  tiles.replaceChildren();

  const passing = summary.devicesPassingAllChecks;
  const failing = summary.devicesFailingAnyCheck;

  const tileDefs = [
    { num: summary.totalDevices, lbl: "Devices in run", cls: "" },
    {
      num: passing,
      lbl: "Passing all checks",
      cls: passing === summary.totalDevices && summary.totalDevices > 0 ? "good" : "",
    },
    { num: failing, lbl: "Failing ≥1 check", cls: failing > 0 ? "bad" : "good" },
    {
      num: `${summary.checksWithFailures}/${summary.totalChecks}`,
      lbl: "Checks with failures",
      cls: summary.checksWithFailures > 0 ? "bad" : "good",
    },
    { num: summary.byDeviceMode.complete, lbl: "COMPLETE mode", cls: "" },
    { num: summary.byDeviceMode.humidistat, lbl: "HUMIDISTAT mode", cls: "" },
  ];

  for (const t of tileDefs) {
    tiles.append(
      el("div", { className: `tile ${t.cls}`.trim() }, [
        el("div", { className: "num" }, t.num),
        el("div", { className: "lbl" }, t.lbl),
      ]),
    );
  }
  $("summary").hidden = false;
};

const renderFailuresTable = (rows) => {
  if (rows.length === 0) {
    return el("div", { className: "empty" }, "No failing devices in this run. ✓");
  }
  const head = el("thead", {}, [
    el("tr", {}, [
      el("th", {}, "device_id"),
      el("th", {}, "name"),
      el("th", {}, "serial_number"),
      el("th", {}, "detail"),
    ]),
  ]);
  const body = el(
    "tbody",
    {},
    rows.map((r) =>
      el("tr", {}, [
        el("td", {}, r.deviceId),
        el("td", {}, r.name ?? "—"),
        el("td", {}, r.serialNumber ?? "—"),
        el("td", { className: "detail" }, r.detail || "—"),
      ]),
    ),
  );
  return el("div", { className: "table-wrap" }, [el("table", {}, [head, body])]);
};

/** Optional per-check extra context (firmware distribution, pass rate). */
const renderMeta = (check) => {
  const meta = check.meta;
  if (!meta) return null;

  if (Array.isArray(meta.distribution) && meta.distribution.length > 0) {
    const rows = meta.distribution.map((d) =>
      el("tr", {}, [
        el("td", {}, d.chip),
        el("td", {}, d.version),
        el("td", {}, d.count),
      ]),
    );
    return el("div", { className: "table-wrap" }, [
      el("div", { className: "meta-block" }, "Firmware version distribution per chip:"),
      el("table", {}, [
        el("thead", {}, [
          el("tr", {}, [el("th", {}, "chip"), el("th", {}, "version"), el("th", {}, "count")]),
        ]),
        el("tbody", {}, rows),
      ]),
    ]);
  }

  if (typeof meta.testedCount === "number") {
    const pct = meta.passRate == null ? "n/a" : `${Math.round(meta.passRate * 100)}%`;
    return el(
      "div",
      { className: "meta-block" },
      `Tested: ${meta.testedCount} · Untested: ${meta.untestedCount} · Pass rate (of tested): ${pct}`,
    );
  }
  return null;
};

const renderCheck = (check) => {
  const failing = check.failingCount > 0;
  const card = el("div", { className: "check", dataset: { id: check.id } });

  const countNode = el(
    "span",
    { className: `count ${failing ? "fail" : "zero"}` },
    String(check.failingCount),
  );

  const head = el("div", { className: "check-head" }, [
    el("span", { className: "caret" }, "▶"),
    el("span", { className: `sev ${sevClass(check.severity)}` }, check.severity),
    el("div", { className: "check-title" }, [
      el("div", { className: "name" }, check.title),
      el("div", { className: "desc" }, check.description),
    ]),
    countNode,
  ]);

  const body = el("div", { className: "check-body" }, [
    renderMeta(check),
    renderFailuresTable(check.rows),
  ]);

  head.addEventListener("click", () => card.classList.toggle("open"));
  if (failing) card.classList.add("open");

  card.append(head, body);
  return card;
};

const populateFilter = (checks) => {
  const filter = $("check-filter");
  const current = filter.value;
  filter.replaceChildren(
    el("option", { value: "__all__" }, "All checks"),
    el("option", { value: "__failing__" }, "Failing checks only"),
    ...checks.map((c) => el("option", { value: c.id }, `${c.title} (${c.failingCount})`)),
  );
  if ([...filter.options].some((o) => o.value === current)) filter.value = current;
};

const applyFilter = () => {
  if (!lastReport) return;
  const mode = $("check-filter").value;
  for (const card of document.querySelectorAll(".check")) {
    const id = card.dataset.id;
    const check = lastReport.checks.find((c) => c.id === id);
    let show = true;
    if (mode === "__failing__") show = check.failingCount > 0;
    else if (mode !== "__all__") show = id === mode;
    card.hidden = !show;
  }
};

const renderReport = (report) => {
  lastReport = report;
  renderSummary(report.summary);

  // Sort: failing first, then by severity (high > medium > low).
  const sevRank = { high: 0, medium: 1, low: 2 };
  const checks = [...report.checks].sort((a, b) => {
    const af = a.failingCount > 0 ? 0 : 1;
    const bf = b.failingCount > 0 ? 0 : 1;
    if (af !== bf) return af - bf;
    return sevRank[a.severity] - sevRank[b.severity];
  });

  const container = $("checks");
  container.replaceChildren(...checks.map(renderCheck));
  populateFilter(checks);
  applyFilter();
  $("results").hidden = false;
};

// ---------------------------------------------------------------------------
// Fetch + wiring
// ---------------------------------------------------------------------------

const runReport = async () => {
  const from = $("from").value;
  const to = $("to").value;
  if (!from || !to) {
    setStatus("Pick both a From and To date.", true);
    return;
  }
  const btn = $("run");
  btn.disabled = true;
  setStatus("Running checks…");
  try {
    const res = await fetch(`/api/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    renderReport(data);
    setStatus(
      `Run ${from} → ${to}: ${data.summary.totalDevices} devices, ${data.summary.checksWithFailures}/${data.summary.totalChecks} checks with failures.`,
    );
  } catch (err) {
    setStatus(`Failed: ${err.message}`, true);
    $("summary").hidden = true;
    $("results").hidden = true;
  } finally {
    btn.disabled = false;
  }
};

$("period-form").addEventListener("submit", (e) => {
  e.preventDefault();
  runReport();
});
$("check-filter").addEventListener("change", applyFilter);

seedDefaultRange();
