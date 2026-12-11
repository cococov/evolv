import type { FastifyInstance, FastifyRequest } from "fastify";
import type { PoolClient } from "pg";
import { Type as T, type Static } from "@sinclair/typebox";
import {
  uuid,
  params,
  item,
  tagName,
} from "../../packages/sdk/src/contracts.ts";
import { admin, projectAccess, failure } from "./access.ts";
import { transaction, token, hash } from "./db.ts";
import { audit } from "./content.ts";
import { listTags, tagCatalog, tagColor } from "./tags.ts";
const strict = { additionalProperties: false };
const role = T.Union([
  T.Literal("admin"),
  T.Literal("collaborator"),
  T.Literal("reader"),
]);
const flags = {
  requests: T.Boolean(),
  voting: T.Boolean(),
  feedback: T.Boolean(),
  comments: T.Boolean(),
  kanban: T.Boolean(),
  roadmap: T.Boolean(),
  public_read: T.Boolean(),
  board_shared: T.Boolean(),
  anonymous_feedback: T.Boolean(),
  submissions: T.Boolean(),
  review_requests: T.Boolean(),
  review_comments: T.Boolean(),
};
const version = T.Integer({ minimum: 0 });
const settings = T.Object(
  {
    name: T.String({ minLength: 1, maxLength: 80, pattern: "\\S" }),
    ...flags,
    origins: T.Array(T.String({ maxLength: 256 }), {
      minItems: 1,
      maxItems: 12,
      uniqueItems: true,
    }),
    locale: T.Union([T.Literal("es"), T.Literal("en")]),
    accent: T.String({ pattern: "^#[a-fA-F0-9]{6}$" }),
    board_column_limit: T.Optional(
      T.Integer({ minimum: 1, maximum: 2147483647 }),
    ),
    participation_limit: T.Integer({ minimum: 1, maximum: 120 }),
    version,
  },
  strict,
);
const member = T.Object({ id: uuid, name: T.String(), role });
const credential = T.Object({ id: uuid, revoked: T.Boolean() });
const result = T.Object({
  instanceId: uuid,
  settings,
  members: T.Array(member),
  credentials: T.Array(credential),
  tags: tagCatalog,
});
export type Settings = Static<typeof settings>;
export type ProjectSettings = Static<typeof result>;
async function load(db: PoolClient, p: string) {
  const {
    rows: [{ instanceId, ...settings }],
  } = await db.query(
    `SELECT instance_id AS "instanceId",name,${Object.keys(flags).join(",")},array_prepend(origin,extra_origins) AS origins,locale,accent,participation_limit,board_column_limit,settings_version AS version FROM projects WHERE key=$1`,
    [p],
  );
  const members = await db.query(
    "SELECT a.id,a.login AS name,m.role FROM members m JOIN admins a ON a.id=m.admin WHERE m.project=$1 ORDER BY a.login,a.id",
    [p],
  );
  const credentials = await db.query(
    "SELECT id,revoked FROM integrations WHERE project=$1 ORDER BY revoked,id",
    [p],
  );
  return {
    instanceId,
    settings,
    members: members.rows,
    credentials: credentials.rows,
    tags: await listTags(db, p),
  };
}
export function validOrigin(value: string) {
  try {
    const u = new URL(value);
    return (
      u.origin === value &&
      (u.protocol === "https:" ||
        (u.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(u.hostname)))
    );
  } catch {
    return false;
  }
}
export function registerSettings(app: FastifyInstance) {
  const base = "/v1/admin/projects/:project",
    security = [{ admin: [] }];
  async function manage(
    r: FastifyRequest,
    fn: (db: PoolClient, project: string, actor: string) => Promise<unknown>,
  ) {
    return transaction(async (db) => {
      const { project } = r.params as typeof params.static;
      const write = r.method !== "GET";
      const access = await projectAccess(r, project, write, db);
      if (!access.manage)
        throw failure(403, "Se requiere administración del proyecto.");
      if (write) {
        const expected = (r.body as { version: number }).version;
        if (access.scope.settings_version !== expected)
          throw failure(409, "La configuración cambió. Actualiza la vista.");
        await db.query(
          "UPDATE projects SET settings_version=settings_version+1 WHERE key=$1",
          [project],
        );
      }
      return fn(db, project, access.actor.id);
    });
  }
  app.get(
    "/v1/admin/me",
    {
      schema: { security, response: { 200: T.Object({ owner: T.Boolean() }) } },
    },
    async (r) => ({ owner: (await admin(r)).owner }),
  );
  app.get(
    base + "/settings",
    { schema: { security, params, response: { 200: result } } },
    (r) => manage(r, load),
  );
  const deletion = T.Object({ instanceId: uuid, version }, strict);
  app.delete(
    base,
    {
      schema: { security, params, body: deletion, response: { 204: T.Null() } },
    },
    async (r, reply) => {
      const { project } = r.params as typeof params.static;
      const { instanceId, version } = r.body as typeof deletion.static;
      await transaction(async (db) => {
        const { manage, scope } = await projectAccess(r, project, true, db);
        if (!manage)
          throw failure(403, "Se requiere administración del proyecto.");
        if (
          scope.instance_id !== instanceId ||
          scope.settings_version !== version
        )
          throw failure(409, "La configuración cambió. Actualiza la vista.");

        for (const table of [
          "participant_sessions",
          "participation_limits",
          "votes",
          "request_comments",
          "feedback_items",
          "roadmap_entries",
          "board_cards",
          "board_columns",
          "requests",
          "identities",
          "integrations",
          "members",
        ])
          await db.query(`DELETE FROM ${table} WHERE project=$1`, [project]);
        await db.query("DELETE FROM projects WHERE key=$1", [project]);
      });
      return reply.code(204).send();
    },
  );
  app.put(
    base + "/settings",
    { schema: { security, params, body: settings, response: { 200: result } } },
    (r) =>
      manage(r, async (db, p, actor) => {
        const b = r.body as Settings;
        if (!b.origins.every(validOrigin))
          throw failure(400, "Usa orígenes HTTPS exactos o localhost.");
        const keys = Object.keys(flags) as (keyof typeof flags)[];
        await db.query(
          `UPDATE projects SET name=$2,origin=$3,extra_origins=$4,locale=$5,accent=$6,participation_limit=$7,board_column_limit=coalesce($8,board_column_limit),${keys.map((k, i) => k + "=$" + (9 + i)).join(",")} WHERE key=$1`,
          [
            p,
            b.name.trim(),
            b.origins[0],
            b.origins.slice(1),
            b.locale,
            b.accent,
            b.participation_limit,
            b.board_column_limit,
            ...keys.map((k) => b[k]),
          ],
        );
        await audit(db, p, actor, "settings.updated");
        return load(db, p);
      }),
  );
  const memberBody = T.Object(
    {
      discordId: T.String({ pattern: "^[1-9][0-9]{16,19}$" }),
      name: T.String({ minLength: 1, maxLength: 60, pattern: "\\S" }),
      role,
      version,
    },
    strict,
  );
  app.post(
    base + "/members",
    {
      schema: { security, params, body: memberBody, response: { 200: result } },
    },
    (r) =>
      manage(r, async (db, p, actor) => {
        const b = r.body as typeof memberBody.static;
        let account = (
          await db.query("SELECT id FROM admins WHERE discord_id=$1", [
            b.discordId,
          ])
        ).rows[0];
        if (!account) {
          await db.query(
            "INSERT INTO admins(login,discord_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
            [b.name.trim(), b.discordId],
          );
          account = (
            await db.query("SELECT id FROM admins WHERE discord_id=$1", [
              b.discordId,
            ])
          ).rows[0];
          if (!account) throw failure(409, "El nombre ya está en uso.");
        }
        await db.query(
          "INSERT INTO members VALUES($1,$2,$3) ON CONFLICT(project,admin) DO UPDATE SET role=excluded.role",
          [p, account.id, b.role],
        );
        await audit(db, p, actor, "member.updated", account.id);
        return load(db, p);
      }),
  );
  app.put(
    base + "/members/:id",
    {
      schema: {
        security,
        params: item,
        body: T.Object({ role, version }, strict),
        response: { 200: result },
      },
    },
    (r) =>
      manage(r, async (db, p, actor) => {
        const { id } = r.params as typeof item.static;
        const row = await db.query(
          "UPDATE members SET role=$3 WHERE project=$1 AND admin=$2",
          [p, id, (r.body as { role: string }).role],
        );
        if (!row.rowCount) throw failure(404, "Miembro no disponible.");
        await audit(db, p, actor, "member.updated", id);
        return load(db, p);
      }),
  );
  const revision = T.Object({ version }, strict);
  const tagBody = T.Object({ name: tagName, color: tagColor, version }, strict);
  const tagColorBody = T.Object({ color: tagColor, version }, strict);
  app.post(
    base + "/tags",
    { schema: { security, params, body: tagBody, response: { 200: result } } },
    (r) =>
      manage(r, async (db, p, actor) => {
        const { name, color } = r.body as typeof tagBody.static;
        const {
          rows: [tag],
        } = await db.query<{ id: string }>(
          `INSERT INTO project_tags(project,name,color) VALUES($1,$2,$3)
           ON CONFLICT (project,lower(name)) DO NOTHING RETURNING id`,
          [p, name.trim(), color],
        );
        if (!tag) throw failure(409, "Ya existe una etiqueta con ese nombre.");
        await audit(db, p, actor, "tag.created", tag.id);
        return load(db, p);
      }),
  );
  app.put(
    base + "/tags/:id",
    {
      schema: {
        security,
        params: item,
        body: tagColorBody,
        response: { 200: result },
      },
    },
    (r) =>
      manage(r, async (db, p, actor) => {
        const { id } = r.params as typeof item.static;
        const { color } = r.body as typeof tagColorBody.static;
        const tag = await db.query(
          "UPDATE project_tags SET color=$3 WHERE project=$1 AND id=$2",
          [p, id, color],
        );
        if (!tag.rowCount) throw failure(404, "Etiqueta no disponible.");
        await audit(db, p, actor, "tag.updated", id);
        return load(db, p);
      }),
  );
  app.delete(
    base + "/tags/:id",
    {
      schema: {
        security,
        params: item,
        body: revision,
        response: { 200: result },
      },
    },
    (r) =>
      manage(r, async (db, p, actor) => {
        const { id } = r.params as typeof item.static;
        const {
          rows: [tag],
        } = await db.query<{ name: string }>(
          "DELETE FROM project_tags WHERE project=$1 AND id=$2 RETURNING name",
          [p, id],
        );
        if (!tag) throw failure(404, "Etiqueta no disponible.");
        const cards = await db.query(
          `UPDATE board_cards c SET tags=ARRAY(SELECT name FROM unnest(c.tags) AS tag(name) WHERE lower(btrim(name))<>lower($2))
           WHERE c.project=$1 AND EXISTS(SELECT FROM unnest(c.tags) AS tag(name) WHERE lower(btrim(name))=lower($2))`,
          [p, tag.name],
        );
        if (cards.rowCount)
          await db.query(
            "UPDATE projects SET board_version=board_version+1 WHERE key=$1",
            [p],
          );
        await db.query(
          `UPDATE requests r SET tags=ARRAY(SELECT name FROM unnest(r.tags) AS tag(name) WHERE lower(btrim(name))<>lower($2)),metadata_version=metadata_version+1
           WHERE r.project=$1 AND EXISTS(SELECT FROM unnest(r.tags) AS tag(name) WHERE lower(btrim(name))=lower($2))`,
          [p, tag.name],
        );
        await audit(db, p, actor, "tag.deleted", id);
        return load(db, p);
      }),
  );
  app.delete(
    base + "/members/:id",
    {
      schema: {
        security,
        params: item,
        body: revision,
        response: { 200: result },
      },
    },
    (r) =>
      manage(r, async (db, p, actor) => {
        const { id } = r.params as typeof item.static;
        const row = await db.query(
          "DELETE FROM members WHERE project=$1 AND admin=$2",
          [p, id],
        );
        if (!row.rowCount) throw failure(404, "Miembro no disponible.");
        await audit(db, p, actor, "member.removed", id);
        return load(db, p);
      }),
  );
  const credentialBody = T.Object(
    { version, replace: T.Optional(uuid) },
    strict,
  );
  app.post(
    base + "/credentials",
    {
      schema: {
        security,
        params,
        body: credentialBody,
        response: { 200: T.Object({ credential: T.String(), id: uuid }) },
      },
    },
    (r) =>
      manage(r, async (db, p, actor) => {
        const b = r.body as typeof credentialBody.static;
        let source = "accounts";
        if (b.replace) {
          const row = await db.query(
            "UPDATE integrations SET revoked=true WHERE project=$1 AND id=$2 AND NOT revoked RETURNING source",
            [p, b.replace],
          );
          if (!row.rowCount)
            throw failure(409, "La credencial ya no está activa.");
          source = row.rows[0].source;
        }
        const secret = token();
        const {
          rows: [row],
        } = await db.query(
          "INSERT INTO integrations(project,digest,source) VALUES($1,$2,$3) RETURNING id",
          [p, hash(secret), source],
        );
        await audit(db, p, actor, "credential.issued", row.id);
        return { id: row.id, credential: secret };
      }),
  );
  app.delete(
    base + "/credentials/:id",
    {
      schema: {
        security,
        params: item,
        body: revision,
        response: { 200: result },
      },
    },
    (r) =>
      manage(r, async (db, p, actor) => {
        const { id } = r.params as typeof item.static;
        const row = await db.query(
          "UPDATE integrations SET revoked=true WHERE project=$1 AND id=$2",
          [p, id],
        );
        if (!row.rowCount) throw failure(404, "Credencial no disponible.");
        await audit(db, p, actor, "credential.revoked", id);
        return load(db, p);
      }),
  );
}
