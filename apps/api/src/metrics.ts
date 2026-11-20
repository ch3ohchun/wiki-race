/**
 * Structured SLO metric emission (T4.5 / PRD §9). Each metric is written as a
 * single JSON line prefixed with {@link METRIC_PREFIX} so Workers Logs and the
 * Analytics pipeline can ingest it and alerts can fire on it (the thresholds
 * live in monitoring/alert-rules.json).
 *
 * Emission is a pure side-effect (a `console.log`); it must never mutate game
 * state and never throw into the caller. Instrumentation that wraps game logic
 * therefore stays correctness-neutral.
 */

export const METRIC_PREFIX = "[METRIC] ";

/** SLO metrics tracked across the room/match lifecycle (PRD §9.2). */
export const METRIC_NAMES = [
  "navigation_ack_latency_ms",
  "reconnect_latency_ms",
  "settlement_committed",
  "settlement_duplicate",
  "upstream_error",
] as const;

export type MetricName = (typeof METRIC_NAMES)[number];

const UNIT_BY_METRIC: Record<MetricName, "ms" | "count"> = {
  navigation_ack_latency_ms: "ms",
  reconnect_latency_ms: "ms",
  settlement_committed: "count",
  settlement_duplicate: "count",
  upstream_error: "count",
};

export interface MetricInput {
  name: MetricName;
  value: number;
  /** Optional dimensions for slicing in Analytics (match id, mode, code…). */
  tags?: Record<string, string | number>;
}

export interface Metric {
  name: MetricName;
  value: number;
  unit: "ms" | "count";
  at: number;
  tags?: Record<string, string | number>;
}

/** Build the full metric record (pure; `now` injected for deterministic tests). */
export function buildMetric(input: MetricInput, now: number): Metric {
  return {
    name: input.name,
    value: input.value,
    unit: UNIT_BY_METRIC[input.name],
    at: now,
    ...(input.tags !== undefined ? { tags: input.tags } : {}),
  };
}

/** Emit a metric as a structured log line. Returns the record (for assertions). */
export function emitMetric(input: MetricInput): Metric {
  const metric = buildMetric(input, Date.now());
  console.log(METRIC_PREFIX + JSON.stringify(metric));
  return metric;
}

/** Parse a metric line back out of a log string (for tests / log tooling). */
export function parseMetricLine(line: string): Metric | null {
  if (!line.startsWith(METRIC_PREFIX)) return null;
  try {
    return JSON.parse(line.slice(METRIC_PREFIX.length)) as Metric;
  } catch {
    return null;
  }
}
