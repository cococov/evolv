import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import type { PoolClient } from "pg";

export async function migrate(c: PoolClient) {
  await c.query("SELECT pg_advisory_xact_lock(819395)");
  await c.query(
    "CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY,digest text NOT NULL)",
  );
  for (const name of (await readdir("db"))
    .filter((n) => n.endsWith(".sql"))
    .sort()) {
    const sql = await readFile("db/" + name, "utf8");
    const digest = createHash("sha256").update(sql).digest("hex");
    const {
      rows: [old],
    } = await c.query("SELECT digest FROM migrations WHERE name=$1", [name]);
    if (old && old.digest !== digest)
      throw Error("Applied migration changed: " + name);
    if (!old) {
      await c.query(sql);
      await c.query("INSERT INTO migrations VALUES($1,$2)", [name, digest]);
    }
  }
}
