import path from "path";
import { createHash, timingSafeEqual } from "crypto";
import express, { NextFunction, Request, Response } from "express";
import { checkDbConnection } from "#root/db";
import { runAllChecks } from "#root/checks/index";

/**
 * Read-only HTTP surface for the production-run sanity dashboard.
 *
 *   GET /healthz                     -> { ok, db } liveness + DB reachability
 *   GET /api/report?from=&to=        -> { summary, checks[] } (see checks/index)
 *   GET /                            -> static single-page dashboard (public/)
 *
 * There are intentionally no mutating routes; the underlying pool is opened
 * with default_transaction_read_only=on (see src/db.ts).
 *
 * Every route is gated by HTTP Basic Auth (see requireBasicAuth) because the
 * report exposes production device secrets. Credentials come from
 * BASIC_AUTH_USER / BASIC_AUTH_PASSWORD.
 */

const app = express();
const PORT = Number(process.env.PORT ?? 4100);
// Resolved from the project root (where both `npm run dev` and `npm start` are
// launched) so it is independent of the src/ vs build/src/ output depth.
const PUBLIC_DIR = path.join(process.cwd(), "public");

// ---------------------------------------------------------------------------
// HTTP Basic Auth — in front of every route
// ---------------------------------------------------------------------------

const AUTH_USER = process.env.BASIC_AUTH_USER;
const AUTH_PASSWORD = process.env.BASIC_AUTH_PASSWORD;
const AUTH_ENABLED = Boolean(AUTH_USER && AUTH_PASSWORD);

if (!AUTH_ENABLED) {
  console.warn(
    "[auth] BASIC_AUTH_USER / BASIC_AUTH_PASSWORD are not both set — the " +
      "dashboard is UNPROTECTED. Set them (see docker-compose.yml / .env) " +
      "before exposing it, since the report contains production secrets.",
  );
}

/** Constant-time string compare (hash first so length never leaks or throws). */
const safeEqual = (a: string, b: string): boolean =>
  timingSafeEqual(
    createHash("sha256").update(a).digest(),
    createHash("sha256").update(b).digest(),
  );

/** Parse `Authorization: Basic <base64(user:pass)>` into its two parts. */
const parseBasicAuth = (
  header: string | undefined,
): { user: string; password: string } | null => {
  if (!header) return null;
  const [scheme, encoded] = header.split(" ");
  if (scheme?.toLowerCase() !== "basic" || !encoded) return null;
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  const sep = decoded.indexOf(":");
  if (sep === -1) return null;
  return { user: decoded.slice(0, sep), password: decoded.slice(sep + 1) };
};

const requireBasicAuth = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  if (!AUTH_ENABLED) {
    next();
    return;
  }
  const creds = parseBasicAuth(req.headers.authorization);
  if (creds) {
    // Evaluate both comparisons before AND-ing, so which field mismatched is
    // not observable via timing.
    const userOk = safeEqual(creds.user, AUTH_USER as string);
    const passOk = safeEqual(creds.password, AUTH_PASSWORD as string);
    if (userOk && passOk) {
      next();
      return;
    }
  }
  res.set(
    "WWW-Authenticate",
    'Basic realm="Production-Run Dashboard", charset="UTF-8"',
  );
  res.status(401).send("Authentication required.");
};

app.use(requireBasicAuth);

/**
 * Accept a bare calendar date (YYYY-MM-DD, what the HTML date input emits) or
 * a full ISO datetime. Returns a normalized timestamp string suitable for the
 * `provisioned_at BETWEEN $1 AND $2` bound, or null if the input is invalid.
 *
 * A bare `from` date is anchored to the start of that day and a bare `to` date
 * to the end of the day, so the selected range is inclusive of both endpoints
 * (a user picking "to = 2026-06-25" expects devices provisioned that day to be
 * included). Bounds are expressed without a timezone offset to match the
 * `timestamp without time zone` column.
 */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export const normalizeBound = (
  value: unknown,
  edge: "start" | "end",
): string | null => {
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }
  const raw = value.trim();

  if (DATE_ONLY.test(raw)) {
    // Guard against impossible calendar dates (e.g. 2026-13-40) that the regex
    // alone would accept.
    const asDate = new Date(`${raw}T00:00:00`);
    if (Number.isNaN(asDate.getTime())) {
      return null;
    }
    return edge === "start" ? `${raw}T00:00:00.000` : `${raw}T23:59:59.999`;
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return raw;
};

app.get("/healthz", async (_req: Request, res: Response) => {
  try {
    await checkDbConnection();
    res.json({ ok: true, db: "up" });
  } catch (error) {
    res
      .status(503)
      .json({ ok: false, db: "down", error: (error as Error).message });
  }
});

app.get("/api/report", async (req: Request, res: Response) => {
  const from = normalizeBound(req.query.from, "start");
  const to = normalizeBound(req.query.to, "end");

  if (!from || !to) {
    res.status(400).json({
      error:
        "Both `from` and `to` are required and must be valid dates (YYYY-MM-DD or ISO datetime).",
    });
    return;
  }

  try {
    const report = await runAllChecks({ from, to });
    res.json(report);
  } catch (error) {
    console.error("[/api/report] failed:", error);
    res.status(500).json({ error: (error as Error).message });
  }
});

app.use(express.static(PUBLIC_DIR));

// Only start listening when run directly (not when imported by tests).
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(
      `[production-run-dashboard] listening on http://localhost:${PORT}`,
    );
  });
}

export { app };
