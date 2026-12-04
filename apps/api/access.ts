import type { FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import { pool, hash } from "./db.ts";
import { adminSessionDigest } from "./discord.ts";
export const failure = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });
export const bearer = (r: FastifyRequest) =>
  hash(
    /^Bearer ([A-Za-z0-9_-]{43})$/.exec(r.headers.authorization ?? "")?.[1] ??
      "",
  );
export async function admin(r: FastifyRequest, db: Pool | PoolClient = pool) {
  const { rows } = await db.query(
    "SELECT a.id,a.owner FROM admin_sessions s JOIN admins a ON a.id=s.admin AND a.discord_id=s.discord_id WHERE s.digest=$1 AND expires>now()",
    [adminSessionDigest(r)],
  );
  if (!rows.length) throw failure(401, "Admin session required");
  return rows[0];
}
export async function projectAccess(
  r: FastifyRequest,
  project: string,
  write: boolean,
  db: Pool | PoolClient = pool,
) {
  const actor = await admin(r, db);
  const {
    rows: [scope],
  } = await db.query(
    `SELECT p.*,m.role FROM projects p LEFT JOIN members m ON m.project=p.key AND m.admin=$2 WHERE p.key=$1 AND ($3 OR m.admin IS NOT NULL) FOR ${write ? "UPDATE" : "SHARE"} OF p`,
    [project, actor.id, actor.owner],
  );
  if (!scope) throw failure(404, "Project unavailable");
  let role = scope.role;
  if (write && !actor.owner) {
    // A membership can change while this transaction waits for the project lock.
    const membership = await db.query(
      "SELECT role FROM members WHERE project=$1 AND admin=$2",
      [project, actor.id],
    );
    role = membership.rows[0]?.role;
    if (!["admin", "collaborator"].includes(role))
      throw failure(403, "Permission denied");
  }
  return {
    actor,
    scope,
    requests: scope.requests as boolean,
    manage: actor.owner || role === "admin",
  };
}
export async function staff(
  r: FastifyRequest,
  project: string,
  db?: PoolClient,
) {
  const access = await projectAccess(r, project, !!db, db);
  if (!access.requests) throw failure(403, "Requests disabled");
  return access.actor;
}
export async function participant(
  c: PoolClient,
  r: FastifyRequest,
  project: string,
  write: boolean,
  module:
    | "requests"
    | "voting"
    | "feedback"
    | "comments"
    | "kanban"
    | "roadmap" = "requests",
) {
  const {
    rows: [p],
  } = await c.query("SELECT * FROM projects WHERE key=$1 FOR SHARE", [project]);
  if (!p) throw failure(404, "Project unavailable");
  if (
    !p[module] ||
    (["voting", "comments"].includes(module) && !p.requests) ||
    (module === "kanban" && !p.board_shared) ||
    (module === "requests" && write && !p.submissions)
  )
    throw failure(403, "Module disabled");
  if (
    !r.headers.authorization &&
    module === "feedback" &&
    write &&
    p.anonymous_feedback
  )
    return null;
  if (!r.headers.authorization && !write && p.public_read) return null;
  const {
    rows: [s],
  } = await c.query(
    "SELECT s.identity FROM participant_sessions s JOIN integrations i ON (i.project,i.digest)=(s.project,s.integration) WHERE s.digest=$1 AND s.project=$2 AND s.expires>now() AND NOT i.revoked FOR SHARE OF i,s",
    [bearer(r), project],
  );
  if (!s) throw failure(401, "Participant session required");
  if (write) {
    const {
      rows: [bucket],
    } = await c.query(
      `INSERT INTO participation_limits VALUES($1,$2,date_trunc('minute',now()),1)
 ON CONFLICT(project,identity) DO UPDATE SET window_start=EXCLUDED.window_start, used=CASE WHEN participation_limits.window_start=EXCLUDED.window_start THEN participation_limits.used+1 ELSE 1 END RETURNING used`,
      [project, s.identity],
    );
    if (bucket.used > p.participation_limit)
      throw failure(429, "Participation limit reached");
  }
  return s.identity as string;
}

export async function integrationSource(
  db: PoolClient,
  r: FastifyRequest,
  project: string,
) {
  const {
    rows: [binding],
  } = await db.query<{ source: string }>(
    "SELECT source FROM integrations WHERE (project,digest)=($1,$2) AND NOT revoked FOR SHARE",
    [project, bearer(r)],
  );
  if (!binding) throw failure(401, "Invalid integration");
  return binding.source;
}
