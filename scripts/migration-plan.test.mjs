import assert from "node:assert/strict";
import { test } from "node:test";
import { isMigrationFile, migrationName, pendingMigrations } from "./migration-plan.mjs";

test("_migrations keys on basename, not path", () => {
  assert.equal(migrationName("/migrations/0002_todos.sql"), "0002_todos.sql");
  assert.equal(migrationName("archive/0001_example.sql"), "0001_example.sql");
  assert.equal(migrationName("0001_example.sql"), "0001_example.sql");
});

test("a file already applied from another directory does not re-apply", () => {
  // Moving a migration must not cause it to run twice.
  assert.deepEqual(pendingMigrations(["/migrations/0001_example.sql"], ["0001_example.sql"]), []);
});

test("pending migrations are returned in name order", () => {
  assert.deepEqual(
    pendingMigrations(
      ["/migrations/0003_c.sql", "/migrations/0001_a.sql", "/migrations/0002_b.sql"],
      ["0001_a.sql"],
    ),
    [
      { name: "0002_b.sql", path: "/migrations/0002_b.sql" },
      { name: "0003_c.sql", path: "/migrations/0003_c.sql" },
    ],
  );
});

test("non-.sql entries are dropped (including subdirectory names)", () => {
  assert.equal(isMigrationFile("archive"), false);
  assert.deepEqual(pendingMigrations(["archive", "README.md"], []), []);
});

test("an empty migration directory has no pending migrations", () => {
  assert.deepEqual(pendingMigrations([], []), []);
});
