# WikiRace load test — summary (PRD §10.4)

Target: live staging `https://wikirace-api-staging.ch3ohchun.workers.dev` (Cloudflare free plan, single region).
Workload: concurrent **solo** matches (session → solo start → navigate 1→2→4 → settle). Solo uses a
server-owned puzzle, so **no Wikimedia upstream is stressed** (PRD §10.4 requirement). Run 2026-11-21.

## Results

| Tier | Matches | Success | Navigate p50 / p95 / p99 (ms) | Solo-start p50/p95/p99 (ms) | Notes |
|------|---------|---------|-------------------------------|-----------------------------|-------|
| 10   | 10      | 100%    | 182 / 267 / 267               | 516 / 608 / 608             | all passed |
| 100  | 100     | 100%    | 474 / 831 / 953               | 484 / 764 / 2061            | all passed; session-create latency high under burst |
| 500  | —       | —       | —                             | —                           | ⏸ BLOCKED — needs dedicated load env |
| 1000 | —       | —       | —                             | —                           | ⏸ BLOCKED — needs dedicated load env |

(Raw JSON: `tier-10.json`, `tier-100.json`.)

## Findings

- **Correctness held**: 0 failed matches at both tiers; every match created a session, started, navigated and settled.
- **Navigate latency** stayed sub-second but **p95 at 100 concurrent (831ms) exceeds the §9.2 SLO target (P95 < 500ms)**.
  Cause is the free single-region plan + cold starts + 100 simultaneous `/api/session` D1 batch inserts. Expected to
  improve on Workers Paid (more CPU, smart placement) and with session-create optimization. Recorded as a pre-GA SLO gap.
- **Session creation** is the heaviest op under burst (p50 ~2s at 100 concurrent) — a hotspot to optimize (e.g. cache,
  defer the guest row, or batch).

## Not client-measurable (observe via Workers Analytics — see T4.5)

Durable Object execution time & errors, D1 write latency, Wikipedia request count/error rate, and per-1k-game Cloudflare
cost are server-side metrics — captured through Workers Analytics / logs, not the client load script.

## 500 / 1000 tiers — BLOCKED

Running 500–1000 concurrent matches from a single client against free-plan staging would be client-bound and would hit
plan limits. These tiers require a distributed k6 run (k6 Cloud or multiple agents) against a Workers Paid environment.
Use `tests/load/k6-solo.js` (uncomment tier500/tier1000) once that environment exists.
