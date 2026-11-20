import { env, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import alertRulesConfig from "../monitoring/alert-rules.json";
import {
  AlertRulesValidationError,
  type AlertRulesConfig,
  validateAlertRules,
} from "../src/alerts";
import { METRIC_NAMES, type MetricInput, buildMetric, emitMetric, parseMetricLine } from "../src/metrics";
import type { RoomDO } from "../src/room-do";

const LINKS = [
  { pageId: 1, linkedPageIds: [2, 3] },
  { pageId: 2, linkedPageIds: [1, 4] },
  { pageId: 4, linkedPageIds: [] },
];

function stubFor(roomId: string) {
  return env.ROOM.get(env.ROOM.idFromName(roomId));
}
async function seedUser(id: string): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
    .bind(id, id, 0)
    .run();
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("metrics — emission", () => {
  it("builds a record with the metric's unit and injected timestamp", () => {
    expect(buildMetric({ name: "navigation_ack_latency_ms", value: 42 }, 123)).toEqual({
      name: "navigation_ack_latency_ms",
      value: 42,
      unit: "ms",
      at: 123,
    });
    expect(buildMetric({ name: "settlement_committed", value: 1 }, 9).unit).toBe("count");
  });

  it("emits a parseable, prefixed JSON line and round-trips it", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const emitted = emitMetric({ name: "reconnect_latency_ms", value: 7, tags: { playerId: "p1" } });
    expect(spy).toHaveBeenCalledTimes(1);
    const line = spy.mock.calls[0]?.[0] as string;
    expect(parseMetricLine(line)).toEqual(emitted);
    expect(parseMetricLine("plain log, not a metric")).toBeNull();
  });
});

describe("metrics — alert rules schema check", () => {
  it("the committed alert-rules.json passes validation", () => {
    const config = validateAlertRules(alertRulesConfig);
    expect(config.service).toBe("wikirace-api");
    expect(config.rules.length).toBeGreaterThan(0);
  });

  it("every alert rule targets a metric the server actually emits", () => {
    const config = alertRulesConfig as AlertRulesConfig;
    for (const rule of config.rules) {
      expect(METRIC_NAMES).toContain(rule.metric);
    }
  });

  it("rejects an unknown metric, a bad window, and duplicate ids with all issues listed", () => {
    let error: AlertRulesValidationError | undefined;
    try {
      validateAlertRules({
        version: 1,
        service: "x",
        rules: [
          {
            id: "a",
            metric: "not_a_metric",
            statistic: "p95",
            comparison: "gt",
            threshold: 1,
            windowMinutes: 0,
            severity: "warning",
            summary: "s",
          },
          {
            id: "a",
            metric: "settlement_duplicate",
            statistic: "sum",
            comparison: "gt",
            threshold: 0,
            windowMinutes: 5,
            severity: "critical",
            summary: "s",
          },
        ],
      });
    } catch (e) {
      error = e as AlertRulesValidationError;
    }
    expect(error).toBeInstanceOf(AlertRulesValidationError);
    const joined = error?.issues.join("\n") ?? "";
    expect(joined).toContain('metric "not_a_metric"');
    expect(joined).toContain("windowMinutes");
    expect(joined).toContain('"a" is duplicated');
  });

  it("rejects a non-object root", () => {
    expect(() => validateAlertRules(null)).toThrow(AlertRulesValidationError);
  });
});

describe("metrics — RoomDO SLO instrumentation", () => {
  it("emits navigation_ack_latency_ms on an accepted move", async () => {
    await seedUser("m-nav");
    const captured: MetricInput[] = [];
    await runInDurableObject(stubFor("m-nav-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setMetricSink((m) => captured.push(m));
      await room.ensurePlayer("m-nav", "A");
      await room.startMatch({
        startPageId: 1,
        targetPageId: 4,
        rulesetVersion: "v1",
        wikiLanguage: "en",
        links: LINKS,
        startedAt: Date.now(),
      });
      await room.handleNavigate("m-nav", {
        actionId: "n1",
        fromPageId: 1,
        toPageId: 2,
        serverTime: Date.now(),
      });
    });
    const ack = captured.filter((m) => m.name === "navigation_ack_latency_ms");
    expect(ack.length).toBe(1);
    expect(ack[0]?.value).toBeGreaterThanOrEqual(0);
    expect(ack[0]?.tags?.matchId).toBeDefined();
  });

  it("emits reconnect_latency_ms when a player resumes", async () => {
    await seedUser("m-rc");
    const captured: MetricInput[] = [];
    const stub = env.ROOM.get(env.ROOM.idFromName("m-rc-room"));
    await runInDurableObject(stub, async (instance, state) => {
      const room = instance as unknown as RoomDO;
      room.setMetricSink((m) => captured.push(m));
      await room.ensurePlayer("m-rc", "A");
      const pair = new WebSocketPair();
      const server = pair[1];
      state.acceptWebSocket(server);
      await room.webSocketMessage(
        server,
        JSON.stringify({
          type: "RESUME",
          protocolVersion: 1,
          matchId: crypto.randomUUID(),
          playerSession: "m-rc",
          actionId: crypto.randomUUID(),
          expectedStateVersion: 0,
          payload: { lastSequenceNumber: 0 },
        }),
      );
    });
    expect(captured.filter((m) => m.name === "reconnect_latency_ms").length).toBe(1);
  });

  it("emits settlement_committed once, then settlement_duplicate on a repeat settle", async () => {
    await seedUser("m-set");
    const captured: MetricInput[] = [];
    await runInDurableObject(stubFor("m-set-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setMetricSink((m) => captured.push(m));
      await room.ensurePlayer("m-set", "A");
      const t0 = Date.now();
      await room.startMatch({
        startPageId: 1,
        targetPageId: 4,
        rulesetVersion: "v1",
        wikiLanguage: "en",
        links: LINKS,
        startedAt: t0,
      });
      // Navigate partway (not to the target) so the only settlements are the
      // two explicit calls below — a target hit would auto-settle via
      // onPlayerFinished and skew the committed/duplicate counts.
      await room.handleNavigate("m-set", { actionId: "s1", fromPageId: 1, toPageId: 2, serverTime: t0 + 1 });
      await room.settle();
      await room.settle();
    });
    expect(captured.filter((m) => m.name === "settlement_committed").length).toBe(1);
    expect(captured.filter((m) => m.name === "settlement_duplicate").length).toBe(1);
  });
});
