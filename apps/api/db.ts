import pg from "pg";
import {
  randomBytes,
  createHash,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export const token = () => randomBytes(32).toString("base64url");
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export function password(s: string) {
  const salt = token();
  return salt + "." + scryptSync(s, salt, 64).toString("hex");
}
export function matches(s: string, digest: string) {
  const [salt, key] = digest.split(".");
  return timingSafeEqual(scryptSync(s, salt, 64), Buffer.from(key, "hex"));
}
export async function transaction<T>(fn: (c: pg.PoolClient) => Promise<T>) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
