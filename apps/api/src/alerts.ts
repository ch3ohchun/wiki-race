/**
 * Schema + validator for the error/SLO alert-rules config
 * (monitoring/alert-rules.json, T4.5). This is a hand-written validator rather
 * than a zod schema so the Worker pulls in no extra dependency; it still fails
 * loudly with a list of issues, and it cross-checks every rule's `metric`
 * against the metrics the server actually emits ({@link METRIC_NAMES}).
 */

import { METRIC_NAMES, type MetricName } from "./metrics";

export const STATISTICS = ["p50", "p95", "p99", "sum", "avg", "count"] as const;
export const COMPARISONS = ["gt", "gte", "lt", "lte"] as const;
export const SEVERITIES = ["info", "warning", "critical"] as const;

export type Statistic = (typeof STATISTICS)[number];
export type Comparison = (typeof COMPARISONS)[number];
export type Severity = (typeof SEVERITIES)[number];

export interface AlertRule {
  id: string;
  metric: MetricName;
  statistic: Statistic;
  comparison: Comparison;
  threshold: number;
  windowMinutes: number;
  severity: Severity;
  summary: string;
}

export interface AlertRulesConfig {
  version: number;
  service: string;
  rules: AlertRule[];
}

export class AlertRulesValidationError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid alert rules:\n- ${issues.join("\n- ")}`);
    this.name = "AlertRulesValidationError";
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Validate an alert-rules config. Throws {@link AlertRulesValidationError} with
 * a complete list of problems, so a schema check surfaces every issue at once.
 */
export function validateAlertRules(raw: unknown): AlertRulesConfig {
  const issues: string[] = [];

  if (!isRecord(raw)) {
    throw new AlertRulesValidationError(["root must be an object"]);
  }
  if (raw.version !== 1) {
    issues.push("version must be 1");
  }
  if (typeof raw.service !== "string" || raw.service.length === 0) {
    issues.push("service must be a non-empty string");
  }
  if (!Array.isArray(raw.rules) || raw.rules.length === 0) {
    throw new AlertRulesValidationError([...issues, "rules must be a non-empty array"]);
  }

  const seenIds = new Set<string>();
  raw.rules.forEach((rule, i) => {
    const at = `rules[${i}]`;
    if (!isRecord(rule)) {
      issues.push(`${at} must be an object`);
      return;
    }
    if (typeof rule.id !== "string" || rule.id.length === 0) {
      issues.push(`${at}.id must be a non-empty string`);
    } else if (seenIds.has(rule.id)) {
      issues.push(`${at}.id "${rule.id}" is duplicated`);
    } else {
      seenIds.add(rule.id);
    }
    if (!METRIC_NAMES.includes(rule.metric as MetricName)) {
      issues.push(`${at}.metric "${String(rule.metric)}" is not an emitted metric`);
    }
    if (!STATISTICS.includes(rule.statistic as Statistic)) {
      issues.push(`${at}.statistic "${String(rule.statistic)}" is invalid`);
    }
    if (!COMPARISONS.includes(rule.comparison as Comparison)) {
      issues.push(`${at}.comparison "${String(rule.comparison)}" is invalid`);
    }
    if (typeof rule.threshold !== "number" || !Number.isFinite(rule.threshold)) {
      issues.push(`${at}.threshold must be a finite number`);
    }
    if (
      typeof rule.windowMinutes !== "number" ||
      !Number.isInteger(rule.windowMinutes) ||
      rule.windowMinutes <= 0
    ) {
      issues.push(`${at}.windowMinutes must be a positive integer`);
    }
    if (!SEVERITIES.includes(rule.severity as Severity)) {
      issues.push(`${at}.severity "${String(rule.severity)}" is invalid`);
    }
    if (typeof rule.summary !== "string" || rule.summary.length === 0) {
      issues.push(`${at}.summary must be a non-empty string`);
    }
  });

  if (issues.length > 0) {
    throw new AlertRulesValidationError(issues);
  }
  return raw as unknown as AlertRulesConfig;
}
