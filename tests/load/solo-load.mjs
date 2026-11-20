#!/usr/bin/env node
// Load test: N concurrent solo matches against a WikiRace deployment.
// Solo matches use a server-owned puzzle, so NO Wikimedia upstream is stressed
// (PRD §10.4). Emits client-measurable §10.4 metrics as JSON.
//
// Usage: node solo-load.mjs <concurrency> [baseUrl]
//
// Server-side metrics (Durable Object exec time/errors, D1 write latency,
// Wikipedia request count, per-1k cost) are observed via Workers Analytics
// (see T4.5 monitoring) — not measurable from the client.

const concurrency = Number(process.argv[2] ?? 10);
const baseUrl = process.argv[3] ?? "https://wikirace-api-staging.ch3ohchun.workers.dev";

async function timed(fn) {
  const start = performance.now();
  try {
    const value = await fn();
    return { value, ms: performance.now() - start, ok: true };
  } catch (error) {
    return { error: String(error), ms: performance.now() - start, ok: false };
  }
}

async function runMatch() {
  const ops = {};

  const session = await timed(() => fetch(`${baseUrl}/api/session`));
  ops.session = session.ms;
  if (!session.ok || !session.value.ok) return { ok: false, ops };
  const cookie = (session.value.headers.get("set-cookie") ?? "").split(";")[0];

  const start = await timed(() =>
    fetch(`${baseUrl}/api/solo`, {
      method: "POST",
      headers: { Cookie: cookie, "content-type": "application/json" },
      body: JSON.stringify({ puzzleId: "demo-en" }),
    }),
  );
  ops.start = start.ms;
  if (!start.ok || !start.value.ok) return { ok: false, ops };
  const { roomId } = await start.value.json();

  const nav = async (fromPageId, toPageId) =>
    timed(() =>
      fetch(`${baseUrl}/api/solo/${roomId}/navigate`, {
        method: "POST",
        headers: { Cookie: cookie, "content-type": "application/json" },
        body: JSON.stringify({ fromPageId, toPageId }),
      }),
    );

  const n1 = await nav(1, 2);
  const n2 = await nav(2, 4); // reaches the target → settles
  ops.nav1 = n1.ms;
  ops.nav2 = n2.ms;

  const ok = n1.ok && n1.value.ok && n2.ok && n2.value.ok;
  return { ok, ops };
}

function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[Math.max(0, index)] * 10) / 10;
}

function latency(values) {
  return { p50: percentile(values, 50), p95: percentile(values, 95), p99: percentile(values, 99) };
}

async function main() {
  const wallStart = performance.now();
  const results = await Promise.all(
    Array.from({ length: concurrency }, () => runMatch().catch(() => ({ ok: false, ops: {} }))),
  );
  const wallMs = performance.now() - wallStart;

  const succeeded = results.filter((r) => r.ok).length;
  const navLatencies = results.flatMap((r) => [r.ops.nav1, r.ops.nav2].filter((x) => x != null));
  const startLatencies = results.map((r) => r.ops.start).filter((x) => x != null);
  const sessionLatencies = results.map((r) => r.ops.session).filter((x) => x != null);

  const report = {
    tier: concurrency,
    baseUrl,
    matches: concurrency,
    succeeded,
    failed: concurrency - succeeded,
    successRate: Math.round((succeeded / concurrency) * 1000) / 1000,
    wallClockMs: Math.round(wallMs),
    matchesPerSecond: Math.round((concurrency / (wallMs / 1000)) * 10) / 10,
    operationLatencyMs: {
      session: latency(sessionLatencies),
      soloStart: latency(startLatencies),
      navigate: latency(navLatencies),
    },
    note: "Solo HTTP load — no WebSocket / Wikimedia upstream. DO/D1/cost metrics via Workers Analytics.",
  };
  console.log(JSON.stringify(report, null, 2));
}

main();
