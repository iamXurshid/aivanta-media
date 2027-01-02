"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migration = fs.readFileSync(
  path.join(__dirname, "../supabase/migrations/20270102013414_restrict_postgres_public_default_table_grants.sql"),
  "utf8"
);

assert.ok(
  migration.includes("ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public") &&
  migration.includes("REVOKE ALL ON TABLES FROM anon, authenticated"),
  "New public tables created by postgres must not inherit anon/authenticated table grants."
);
assert.ok(
  migration.includes("REVOKE ALL ON SEQUENCES FROM anon, authenticated"),
  "New public sequences created by postgres must not inherit anon/authenticated sequence grants."
);
assert.ok(
  !migration.includes("FOR ROLE supabase_admin"),
  "Do not target the Supabase-managed role without confirmed membership."
);

console.log("PASS: default public-schema table and sequence grants are restricted for postgres.");
