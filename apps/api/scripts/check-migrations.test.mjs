import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { analyzeMigrations, readMigrations, stripSqlComments } from "./check-migrations.mjs";

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations");

test("the real migrations pass the backward-compatibility gate", () => {
  const { issues } = analyzeMigrations(readMigrations(migrationsDir));
  assert.deepEqual(issues, [], `unexpected issues:\n${issues.join("\n")}`);
});

test("strips line and block comments", () => {
  assert.equal(stripSqlComments("A -- note\nB /* x */ C").replace(/\s+/g, " ").trim(), "A B C");
});

test("flags DROP TABLE, DROP COLUMN and RENAME as breaking", () => {
  const { issues } = analyzeMigrations([
    { name: "0001_a.sql", sql: "DROP TABLE users;" },
    { name: "0002_b.sql", sql: "ALTER TABLE matches DROP COLUMN mode;" },
    { name: "0003_c.sql", sql: "ALTER TABLE rooms RENAME TO lobbies;" },
  ]);
  assert.ok(issues.some((i) => i.includes("DROP TABLE")));
  assert.ok(issues.some((i) => i.includes("DROP COLUMN")));
  assert.ok(issues.some((i) => i.includes("RENAME")));
});

test("flags ADD COLUMN NOT NULL without DEFAULT, but allows it with DEFAULT", () => {
  const bad = analyzeMigrations([{ name: "0001_a.sql", sql: "ALTER TABLE users ADD COLUMN age INTEGER NOT NULL;" }]);
  assert.ok(bad.issues.some((i) => i.includes("NOT NULL without DEFAULT")));

  const ok = analyzeMigrations([
    { name: "0001_a.sql", sql: "ALTER TABLE users ADD COLUMN age INTEGER NOT NULL DEFAULT 0;" },
  ]);
  assert.deepEqual(ok.issues, []);
});

test("an @allow-breaking acknowledgement suppresses the breaking-DDL rule", () => {
  const { issues } = analyzeMigrations([
    { name: "0001_a.sql", sql: "-- @allow-breaking: drop legacy table, no longer read\nDROP TABLE legacy;" },
  ]);
  assert.deepEqual(issues, []);
});

test("enforces gap-free, non-duplicate sequential numbering", () => {
  const gap = analyzeMigrations([
    { name: "0001_a.sql", sql: "SELECT 1;" },
    { name: "0003_c.sql", sql: "SELECT 1;" },
  ]);
  assert.ok(gap.issues.some((i) => i.includes("out-of-sequence")));

  const dupe = analyzeMigrations([
    { name: "0001_a.sql", sql: "SELECT 1;" },
    { name: "0001_b.sql", sql: "SELECT 1;" },
  ]);
  assert.ok(dupe.issues.some((i) => i.includes("duplicate")));

  const badName = analyzeMigrations([{ name: "init.sql", sql: "SELECT 1;" }]);
  assert.ok(badName.issues.some((i) => i.includes("4-digit prefix")));
});

test("flags an empty migration", () => {
  const { issues } = analyzeMigrations([{ name: "0001_a.sql", sql: "-- just a comment\n" }]);
  assert.ok(issues.some((i) => i.includes("no SQL statements")));
});
