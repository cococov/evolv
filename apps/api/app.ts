import Fastify, { type FastifyRequest } from "fastify";
import swagger from "@fastify/swagger";
import rateLimit from "@fastify/rate-limit";
import { Type as T } from "@sinclair/typebox";
import type { PoolClient } from "pg";
import * as S from "../../packages/sdk/src/contracts.ts";
import { pool, transaction, hash, token, matches, password } from "./db.ts";
const failure = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });
const bearer = (r: FastifyRequest) =>
  hash(
    /^Bearer ([A-Za-z0-9_-]{43})$/.exec(r.headers.authorization ?? "")?.[1] ??
      "",
  );
const projectPath = "/v1/projects/:project";
const adminPath = "/v1/admin/projects/:project";
const empty = T.Null();
const listFields = `r.id,r.project,r.title,r.description,r.moderation,r.development,r.created,
 (SELECT count(*)::int FROM votes v WHERE (v.project,v.request)=(r.project,r.id)) AS votes,
 EXISTS(SELECT FROM votes v WHERE (v.project,v.request)=(r.project,r.id) AND v.identity=$2) AS voted`;
async function admin(r: FastifyRequest) {
  const { rows } = await pool.query(
    "SELECT a.id,a.owner FROM admin_sessions s JOIN admins a ON a.id=s.admin WHERE s.digest=$1 AND expires>now()",
    [bearer(r)],
  );
  if (!rows.length) throw failure(401, "Admin session required");
  return rows[0];
}
async function staff(r: FastifyRequest, project: string, write = false) {
  const a = await admin(r);
  const { rows } = await pool.query(
    "SELECT p.*,m.role FROM projects p LEFT JOIN members m ON m.project=p.key AND m.admin=$2 WHERE key=$1 AND ($3 OR m.admin IS NOT NULL)",
    [project, a.id, a.owner],
  );
  if (!rows.length) throw failure(404, "Project unavailable");
  if (write && !a.owner && !["admin", "collaborator"].includes(rows[0].role))
    throw failure(403, "Permission denied");
  if (!rows[0].requests) throw failure(403, "Requests disabled");
  return a;
}
async function participant(
  c: PoolClient,
  r: FastifyRequest,
  project: string,
  write: boolean,
  vote = false,
) {
  const {
    rows: [p],
  } = await c.query("SELECT * FROM projects WHERE key=$1 FOR SHARE", [project]);
  if (!p) throw failure(404, "Project unavailable");
  if (!p.requests || (vote && !p.voting)) throw failure(403, "Module disabled");
  if (!r.headers.authorization && !write && p.public_read) return null;
  const {
    rows: [s],
  } = await c.query(
    "SELECT s.identity FROM participant_sessions s JOIN integrations i ON i.digest=s.integration WHERE s.digest=$1 AND s.project=$2 AND s.expires>now() AND NOT i.revoked FOR SHARE OF i,s",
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
    if (bucket.used > 60) throw failure(429, "Participation limit reached");
  }
  return s.identity as string;
}
export async function createApi(behindProxy = false) {
  const app = Fastify({
    logger: false,
    trustProxy: behindProxy ? (_address, hop) => hop === 0 : false,
    bodyLimit: 16384,
    ajv: { customOptions: { removeAdditional: false } },
  });
  await app.register(swagger, {
    openapi: {
      info: { title: "Evolv", version: "1.0.0" },
      components: {
        securitySchemes: {
          admin: {
            type: "http",
            scheme: "bearer",
            description: "Administrative session",
          },
          integration: {
            type: "http",
            scheme: "bearer",
            description: "Project exchange credential",
          },
          participant: {
            type: "http",
            scheme: "bearer",
            description: "Short-lived project participant session",
          },
        },
      },
      security: [{ participant: [] }],
    },
  });
  await app.register(rateLimit, { max: 300, timeWindow: "1 minute" });
  app.addHook("onRequest", async (r, reply) => {
    reply
      .header("Cache-Control", "no-store")
      .header("X-Request-Id", r.id)
      .header("X-Content-Type-Options", "nosniff");
    const origin = r.headers.origin;
    if (!origin) return;
    const project = (r.params as { project?: string })?.project;
    if (project && r.url.startsWith("/v1/projects/")) {
      const { rowCount } = await pool.query(
        "SELECT FROM projects WHERE key=$1 AND origin=$2",
        [project, origin],
      );
      if (!rowCount) throw failure(403, "Origin denied");
    } else if (origin !== process.env.ADMIN_ORIGIN)
      throw failure(403, "Origin denied");
    reply
      .header("Access-Control-Allow-Origin", origin)
      .header("Vary", "Origin")
      .header("Access-Control-Allow-Headers", "Authorization, Content-Type")
      .header(
        "Access-Control-Allow-Methods",
        "GET, POST, PUT, DELETE, OPTIONS",
      );
  });
  app.setErrorHandler((err: any, r, reply) => {
    const status = err.statusCode ?? 500;
    reply.code(status).send({
      message:
        status >= 500
          ? "Internal error"
          : err.validation
            ? "Invalid input"
            : err.message,
      requestId: r.id,
    });
  });
  app.options(
    "/v1/projects/:project/*",
    { schema: { hide: true } },
    async (_, reply) => reply.code(204).send(),
  );
  app.options("/v1/admin/*", { schema: { hide: true } }, async (_, reply) =>
    reply.code(204).send(),
  );
  app.get("/openapi.json", { schema: { hide: true } }, async () =>
    app.swagger(),
  );
  const fallback = password(token());
  app.post(
    "/v1/admin/session",
    {
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: { security: [], body: S.login, response: { 200: S.session } },
    },
    async (r) => {
      const b = r.body as typeof S.login.static;
      const {
        rows: [a],
      } = await pool.query("SELECT * FROM admins WHERE login=$1", [b.login]);
      if (!matches(b.password, a?.digest ?? fallback) || !a)
        throw failure(401, "Invalid credentials");
      const t = token();
      await pool.query(
        "INSERT INTO admin_sessions VALUES($1,$2,now()+interval '1 hour')",
        [hash(t), a.id],
      );
      return { accessToken: t, expiresIn: 3600 };
    },
  );
  app.delete(
    "/v1/admin/session",
    { schema: { security: [{ admin: [] }], response: { 204: empty } } },
    async (r, reply) => {
      await pool.query("DELETE FROM admin_sessions WHERE digest=$1", [
        bearer(r),
      ]);
      return reply.code(204).send();
    },
  );
  app.get(
    "/v1/admin/projects",
    {
      schema: {
        security: [{ admin: [] }],
        querystring: S.page,
        response: {
          200: T.Array(
            T.Object({
              key: S.key,
              name: T.String(),
              requests: T.Boolean(),
              voting: T.Boolean(),
              public_read: T.Boolean(),
              canModerate: T.Boolean(),
            }),
          ),
        },
      },
    },
    async (r) => {
      const a = await admin(r);
      return (
        await pool.query(
          `SELECT p.key,p.name,p.requests,p.voting,p.public_read,($1 OR m.role IN ('admin','collaborator')) AS "canModerate" FROM projects p LEFT JOIN members m ON m.project=p.key AND m.admin=$2 WHERE $1 OR m.admin IS NOT NULL ORDER BY name,p.key LIMIT $3 OFFSET $4`,
          [
            a.owner,
            a.id,
            (r.query as typeof S.page.static).limit ?? 25,
            (r.query as typeof S.page.static).offset ?? 0,
          ],
        )
      ).rows;
    },
  );
  app.get(
    projectPath + "/config",
    {
      schema: {
        security: [],
        params: S.params,
        response: {
          200: T.Object({
            requests: T.Boolean(),
            voting: T.Boolean(),
            publicRead: T.Boolean(),
          }),
        },
      },
    },
    async (r) => {
      const {
        rows: [p],
      } = await pool.query(
        'SELECT requests,voting,public_read AS "publicRead" FROM projects WHERE key=$1',
        [(r.params as typeof S.params.static).project],
      );
      if (!p) throw failure(404, "Project unavailable");
      return p;
    },
  );
  app.post(
    "/v1/admin/projects",
    {
      schema: {
        security: [{ admin: [] }],
        body: T.Object(
          {
            key: S.key,
            name: T.String({ minLength: 1, maxLength: 80 }),
            origin: T.String({ maxLength: 256 }),
          },
          { additionalProperties: false },
        ),
        response: { 201: T.Object({ key: S.key, credential: T.String() }) },
      },
    },
    async (r, reply) => {
      const a = await admin(r);
      if (!a.owner) throw failure(403, "Owner required");
      const { key, name, origin } = r.body as {
        key: string;
        name: string;
        origin: string;
      };
      let u: URL;
      try {
        u = new URL(origin);
      } catch {
        throw failure(400, "Invalid origin");
      }
      if (
        u.origin !== origin ||
        !(
          u.protocol === "https:" ||
          (u.protocol === "http:" &&
            ["localhost", "127.0.0.1"].includes(u.hostname))
        )
      )
        throw failure(400, "Invalid origin");
      const credential = token();
      await transaction(async (c) => {
        const { rowCount } = await c.query(
          "INSERT INTO projects(key,name,origin) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
          [key, name, origin],
        );
        if (!rowCount) throw failure(409, "Project exists");
        await c.query(
          "INSERT INTO integrations(digest,project,source) VALUES($1,$2,'accounts')",
          [hash(credential), key],
        );
        await c.query(
          "INSERT INTO audit(project,admin,action) VALUES($1,$2,'project.created')",
          [key, a.id],
        );
      });
      return reply.code(201).send({ key, credential });
    },
  );
  app.post(
    projectPath + "/session",
    {
      schema: {
        params: S.params,
        security: [{ integration: [] }],
        body: S.exchange,
        response: { 200: S.session },
      },
    },
    async (r) =>
      transaction(async (c) => {
        const { project } = r.params as typeof S.params.static;
        const {
          rows: [i],
        } = await c.query(
          "SELECT source FROM integrations WHERE digest=$1 AND project=$2 AND NOT revoked FOR SHARE",
          [bearer(r), project],
        );
        if (!i) throw failure(401, "Invalid integration");
        const { subject } = r.body as typeof S.exchange.static;
        const {
          rows: [identity],
        } = await c.query(
          "INSERT INTO identities(project,source,subject) VALUES($1,$2,$3) ON CONFLICT(project,source,subject) DO UPDATE SET subject=excluded.subject RETURNING id",
          [project, i.source, subject],
        );
        const t = token();
        await c.query(
          "INSERT INTO participant_sessions VALUES($1,$2,$3,$4,now()+interval '10 minutes')",
          [hash(t), project, identity.id, bearer(r)],
        );
        return { accessToken: t, expiresIn: 600 };
      }),
  );
  app.delete(
    projectPath + "/session",
    { schema: { params: S.params } },
    async (r, reply) => {
      await pool.query(
        "DELETE FROM participant_sessions WHERE digest=$1 AND project=$2",
        [bearer(r), (r.params as typeof S.params.static).project],
      );
      return reply.code(204).send();
    },
  );
  app.post(
    projectPath + "/requests",
    {
      schema: {
        params: S.params,
        body: S.submission,
        response: { 201: T.Object({ id: S.uuid }) },
      },
    },
    async (r, reply) => {
      const { project } = r.params as typeof S.params.static;
      const b = r.body as typeof S.submission.static;
      const result = await transaction(async (c) => {
        const identity = await participant(c, r, project, true);
        const {
          rows: [row],
        } = await c.query(
          `INSERT INTO requests(project,author,client_id,title,description) VALUES($1,$2,$3,$4,$5)
 ON CONFLICT(project,author,client_id) DO UPDATE SET client_id=excluded.client_id RETURNING id,title,description`,
          [project, identity, b.clientId, b.title, b.description],
        );
        if (row.title !== b.title || row.description !== b.description)
          throw failure(409, "Submission key reused");
        return { id: row.id };
      });
      return reply.code(201).send(result);
    },
  );
  for (const detail of [false, true]) {
    app.get(
      projectPath + "/requests" + (detail ? "/:id" : ""),
      {
        schema: {
          security: [{ participant: [] }, {}],
          params: detail ? S.item : S.params,
          querystring: S.page,
          response: { 200: detail ? S.record : T.Array(S.record) },
        },
      },
      async (r) =>
        transaction(async (c) => {
          const { project, id } = r.params as typeof S.item.static;
          const q = r.query as typeof S.page.static;
          const identity = await participant(c, r, project, false);
          const { rows } = await c.query(
            `SELECT ${listFields} FROM requests r WHERE r.project=$1 AND (moderation='approved' OR author=$2) AND ($3::uuid IS NULL OR id=$3) ORDER BY created DESC,id LIMIT $4 OFFSET $5`,
            [project, identity, id ?? null, q.limit ?? 25, q.offset ?? 0],
          );
          if (detail && !rows.length) throw failure(404, "Request unavailable");
          return detail ? rows[0] : rows;
        }),
    );
  }
  for (const method of ["PUT", "DELETE"] as const)
    app.route({
      method,
      url: projectPath + "/requests/:id/vote",
      schema: { params: S.item, response: { 204: empty } },
      handler: async (r, reply) => {
        if (r.body !== undefined) throw failure(400, "Unexpected body");
        const { project, id } = r.params as typeof S.item.static;
        await transaction(async (c) => {
          const identity = await participant(c, r, project, true, true);
          const { rowCount } = await c.query(
            "SELECT FROM requests WHERE project=$1 AND id=$2 AND moderation='approved' FOR SHARE",
            [project, id],
          );
          if (!rowCount) throw failure(404, "Request unavailable");
          await c.query(
            method === "PUT"
              ? "INSERT INTO votes VALUES($1,$2,$3) ON CONFLICT DO NOTHING"
              : "DELETE FROM votes WHERE project=$1 AND request=$2 AND identity=$3",
            [project, id, identity],
          );
        });
        return reply.code(204).send();
      },
    });
  app.get(
    adminPath + "/requests",
    {
      schema: {
        security: [{ admin: [] }],
        params: S.params,
        querystring: S.page,
        response: { 200: T.Array(S.record) },
      },
    },
    async (r) => {
      const { project } = r.params as typeof S.params.static;
      await staff(r, project);
      const q = r.query as typeof S.page.static;
      return (
        await pool.query(
          `SELECT ${listFields} FROM requests r WHERE project=$1 ORDER BY created DESC,id LIMIT $3 OFFSET $4`,
          [project, null, q.limit ?? 25, q.offset ?? 0],
        )
      ).rows;
    },
  );
  app.put(
    adminPath + "/requests/:id/moderation",
    {
      schema: {
        security: [{ admin: [] }],
        params: S.item,
        body: S.decision,
        response: { 204: empty },
      },
    },
    async (r, reply) => {
      const { project, id } = r.params as typeof S.item.static;
      const a = await staff(r, project, true);
      const { moderation } = r.body as typeof S.decision.static;
      await transaction(async (c) => {
        const {
          rows: [row],
        } = await c.query(
          "SELECT moderation FROM requests WHERE project=$1 AND id=$2 FOR UPDATE",
          [project, id],
        );
        if (!row) throw failure(404, "Request unavailable");
        if (row.moderation === moderation) return;
        if (row.moderation !== "pending")
          throw failure(409, "Already moderated");
        await c.query(
          "UPDATE requests SET moderation=$3 WHERE project=$1 AND id=$2",
          [project, id, moderation],
        );
        await c.query(
          "INSERT INTO audit(project,admin,action,resource) VALUES($1,$2,$3,$4)",
          [project, a.id, moderation, id],
        );
      });
      return reply.code(204).send();
    },
  );
  return app;
}
