#!/usr/bin/env node
/**
 * Backward-compatibility gate for D1 migrations (T4.6).
 *
 * Rolling deploys mean the *old* Worker can briefly run against the *new*
 * schema, and migrations are applied before the new code is fully rolled out.
 * So migrations must be additive: no destructive or renaming DDL, and no new
 * NOT NULL column without a DEFAULT (which fails inserts from old code and on
 * existing rows). Numbering must be gap-free and append-only.
 *
 * A migration can opt out of the breaking-DDL rules with an acknowledgement
 * comment `-- @allow-breaking: <reason>` (numbering is always enforced).
 *
 * Exposed as a pure function (`analyzeMigrations`) for tests; the CLI reads the
 * migrations directory and exits non-zero on any issue.
 */

import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

/** Strip `--` line comments and `/* *\/` block comments from SQL. */
export function stripSqlComments(sql) {
  return sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
}

const BREAKING_PATTERNS = [
  { re: /\bDROP\s+TABLE\b/i, label: "DROP TABLE" },
  { re: /\bALTER\s+TABLE\b[^;]*\bDROP\s+COLUMN\b/i, label: "DROP COLUMN" },
  { re: /\bALTER\s+TABLE\b[^;]*\bRENAME\b/i, label: "ALTER TABLE ... RENAME" },
];

/**
 * @param {{ name: string, sql: string }[]} entries
 * @returns {{ issues: string[] }}
 */
export function analyzeMigrations(entries) {
  const issues = [];

  // --- Numbering: 4-digit prefix, contiguous from 0001, no gaps/dupes. ---
  const numbered = [];
  for (const { name } of entries) {
    const m = /^(\d{4})_[^/]+\.sql$/.exec(name);
    if (!m) {
      issues.push(`${name}: must be named NNNN_<desc>.sql with a 4-digit prefix`);
      continue;
    }
    numbered.push({ name, n: Number(m[1]) });
  }
  numbered.sort((a, b) => a.n - b.n);
  const seen = new Set();
  let expected = 1;
  for (const { name, n } of numbered) {
    if (seen.has(n)) {
      issues.push(`${name}: duplicate migration number ${String(n).padStart(4, "0")}`);
      continue;
    }
    seen.add(n);
    if (n !== expected) {
      issues.push(
        `${name}: out-of-sequence (expected ${String(expected).padStart(4, "0")}, got ${String(n).padStart(4, "0")})`,
      );
    }
    expected = n + 1;
  }

  // --- Per-file content rules. ---
  for (const { name, sql } of entries) {
    const body = stripSqlComments(sql);
    if (body.trim().length === 0) {
      issues.push(`${name}: contains no SQL statements`);
      continue;
    }

    const allowBreaking = /--\s*@allow-breaking/i.test(sql);
    if (!allowBreaking) {
      for (const { re, label } of BREAKING_PATTERNS) {
        if (re.test(body)) {
          issues.push(
            `${name}: backward-incompatible ${label} (add "-- @allow-breaking: <reason>" to override)`,
          );
        }
      }
      for (const clause of body.match(/\bADD\s+COLUMN\b[^,;)]*/gi) ?? []) {
        if (/\bNOT\s+NULL\b/i.test(clause) && !/\bDEFAULT\b/i.test(clause)) {
          issues.push(
            `${name}: ADD COLUMN ... NOT NULL without DEFAULT is backward-incompatible (${clause.trim()})`,
          );
        }
      }
    }
  }

  return { issues };
}

/** Read `*.sql` files from a migrations directory as {name, sql} entries. */
export function readMigrations(dir) {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .map((name) => ({ name, sql: readFileSync(path.join(dir, name), "utf8") }));
}

// --- CLI ---
const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const dir = process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations");
  const { issues } = analyzeMigrations(readMigrations(dir));
  if (issues.length > 0) {
    console.error(`✘ Migration backward-compatibility check failed (${issues.length}):`);
    for (const issue of issues) console.error(`  - ${issue}`);
    process.exit(1);
  }
  console.log("✓ Migrations are backward-compatible (additive, gap-free).");
}
