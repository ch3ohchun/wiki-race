// k6 load test for WikiRace solo matches (PRD §10.4).
// Run: k6 run -e BASE_URL=https://wikirace-api-staging.ch3ohchun.workers.dev tests/load/k6-solo.js
// Solo matches use a server-owned puzzle, so no Wikimedia upstream is stressed.

import http from "k6/http";
import { check } from "k6";
import { Rate, Trend } from "k6/metrics";

const baseUrl = __ENV.BASE_URL || "https://wikirace-api-staging.ch3ohchun.workers.dev";

const navigateLatency = new Trend("navigate_latency", true);
const matchSuccess = new Rate("match_success");

export const options = {
  scenarios: {
    tier10: { executor: "per-vu-iterations", vus: 10, iterations: 1, startTime: "0s" },
    tier100: { executor: "per-vu-iterations", vus: 100, iterations: 1, startTime: "30s" },
    // 500 / 1000 tiers require a dedicated load-test environment (not the free-plan staging):
    // tier500:  { executor: "per-vu-iterations", vus: 500,  iterations: 1, startTime: "60s" },
    // tier1000: { executor: "per-vu-iterations", vus: 1000, iterations: 1, startTime: "90s" },
  },
  thresholds: {
    navigate_latency: ["p(95)<500"], // PRD §9.2: confirmed-op latency P95 < 500ms
    match_success: ["rate>0.99"],
  },
};

export default function () {
  const session = http.get(`${baseUrl}/api/session`);
  const cookie = (session.headers["Set-Cookie"] || "").split(";")[0];
  const headers = { Cookie: cookie, "Content-Type": "application/json" };

  const start = http.post(`${baseUrl}/api/solo`, JSON.stringify({ puzzleId: "demo-en" }), { headers });
  const roomId = start.json("roomId");

  const n1 = http.post(
    `${baseUrl}/api/solo/${roomId}/navigate`,
    JSON.stringify({ fromPageId: 1, toPageId: 2 }),
    { headers },
  );
  const n2 = http.post(
    `${baseUrl}/api/solo/${roomId}/navigate`,
    JSON.stringify({ fromPageId: 2, toPageId: 4 }),
    { headers },
  );

  navigateLatency.add(n1.timings.duration);
  navigateLatency.add(n2.timings.duration);
  const ok = [session, start, n1, n2].every((r) => r.status === 200);
  matchSuccess.add(ok);
  check(n2, { "reached target": (r) => r.status === 200 });
}
