import { readFile } from "node:fs/promises";
import Fastify from "fastify";
import swagger from "@fastify/swagger";
import rateLimit from "@fastify/rate-limit";
import { Type as T } from "@sinclair/typebox";

import * as S from "../../packages/sdk/src/contracts.ts";
import { pool, transaction, hash, token } from "./db.ts";
import { registerDiscord } from "./discord.ts";
import { registerBoard } from "./board.ts";
import { registerCodex } from "./codex.ts";
import {
  staff,
  admin,
  participant,
  bearer,
  failure,
  integrationSource,
} from "./access.ts";
import { registerContent } from "./content.ts";
import { registerSettings, validOrigin } from "./settings.ts";
import {
  registerRequestManagement,
  submissionBlocked,
} from "./request-management.ts";
import { registerRequestDiscussions } from "./request-discussions.ts";
import { registerTags } from "./tags.ts";
const projectPath = "/v1/projects/:project";
const adminPath = "/v1/admin/projects/:project";
const empty = T.Null();
const listFields = `r.id,r.project,r.title,r.description,r.moderation,r.development,r.tags,r.duplicate_of AS "duplicateOf",r.created,r.category,
 coalesce((SELECT json_agg(json_build_object('id',c.id,'body',c.body) ORDER BY c.created,c.id)
   FROM request_staff_comments c WHERE (c.project,c.request_id)=(r.project,r.id)), '[]') AS "staffComments",
 EXISTS(SELECT FROM roadmap_entries e JOIN projects p ON p.key=e.project WHERE p.roadmap AND e.published AND (e.project,e.request_id)=(r.project,r.id)) AS "onRoadmap",
 (SELECT count(DISTINCT v.identity)::int FROM votes v JOIN requests member ON (member.project,member.id)=(v.project,v.request)
   WHERE member.project=r.project AND coalesce(member.duplicate_of,member.id)=coalesce(r.duplicate_of,r.id)) AS votes,
 EXISTS(SELECT FROM votes v JOIN requests member ON (member.project,member.id)=(v.project,v.request)
   WHERE member.project=r.project AND coalesce(member.duplicate_of,member.id)=coalesce(r.duplicate_of,r.id) AND v.identity=$2) AS voted`;
export async function createApi(
  behindProxy = false,
  discordFetch: typeof fetch = fetch,
) {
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
            type: "apiKey",
            in: "cookie",
            name: process.env.ADMIN_ORIGIN?.startsWith("https://")
              ? "__Host-evolv_admin"
              : "evolv_admin",
            description: "Administrative session",
          },
          codex: {
            type: "http",
            scheme: "bearer",
            description: "Project Codex credential",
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
  app.addHook("onRoute", (route) => {
    if (route.url.startsWith("/v1/") && route.schema && !route.schema.hide) {
      const err = T.Object({ message: T.String(), requestId: T.String() });
      route.schema.response = {
        400: err,
        401: err,
        403: err,
        404: err,
        409: T.Object({
          ...err.properties,
          code: T.Optional(
            T.Union([
              T.Literal("BOARD_VERSION_CONFLICT"),
              T.Literal("REQUEST_ALREADY_LINKED"),
            ]),
          ),
        }),
        429: err,
        500: err,
        ...(route.schema.response as Record<string, unknown> | undefined),
      };
    }
  });
  await app.register(rateLimit, { max: 300, timeWindow: "1 minute" });
  app.addHook("onRequest", async (r, reply) => {
    reply
      .header("Cache-Control", "no-store")
      .header("X-Request-Id", r.id)
      .header("X-Content-Type-Options", "nosniff");
    const origin = r.headers.origin;
    if (
      r.routeOptions.url?.startsWith("/v1/admin/") &&
      ["POST", "PUT", "PATCH", "DELETE"].includes(r.method) &&
      (!origin || origin !== process.env.ADMIN_ORIGIN)
    )
      throw failure(403, "Origin denied");
    if (!origin) return;
    const project = (r.params as { project?: string })?.project;
    if (project && r.url.startsWith("/v1/projects/")) {
      const { rowCount } = await pool.query(
        "SELECT FROM projects WHERE key=$1 AND (origin=$2 OR $2=ANY(extra_origins))",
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
    if (status >= 500)
      console.error(
        JSON.stringify({
          event: "api.error",
          requestId: r.id,
          method: r.method,
          route: r.routeOptions.url,
          status,
        }),
      );
    reply.code(status).send({
      ...(err.workflowWarning ? { workflowWarning: err.workflowWarning } : {}),
      message:
        status >= 500
          ? "Internal error"
          : err.validation
            ? "Invalid input"
            : err.message,
      ...(status === 409 && err.boardConflict
        ? { code: err.boardConflict }
        : {}),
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
  for (const view of [
    "portal",
    "requests",
    "feedback",
    "kanban",
    "roadmap",
    "vote",
  ]) {
    app.get(
      projectPath + "/embed/v1/" + view + ".js",
      {
        schema: {
          params: S.params,
          security: [],
          response: {
            200: {
              content: { "application/javascript": { schema: T.String() } },
            },
          },
        },
      },
      async (r, reply) => {
        const { project } = r.params as typeof S.params.static;
        const { rowCount } = await pool.query(
          "SELECT FROM projects WHERE key=$1",
          [project],
        );
        if (!rowCount) throw failure(404, "Project unavailable");
        return reply
          .type("application/javascript")
          .send(await readFile("dist/embed/v1/" + view + ".js"));
      },
    );
  }
  registerDiscord(app, discordFetch);
  registerBoard(app);
  registerCodex(app);
  registerContent(app);
  registerSettings(app);
  registerTags(app);
  registerRequestManagement(app);
  registerRequestDiscussions(app);
  app.get(
    "/v1/admin/session",
    { schema: { security: [{ admin: [] }], response: { 204: empty } } },
    async (r, reply) => {
      await admin(r);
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
              canManage: T.Boolean(),
              feedback: T.Boolean(),
              kanban: T.Boolean(),
              roadmap: T.Boolean(),
              comments: T.Boolean(),
            }),
          ),
        },
      },
    },
    async (r) => {
      const a = await admin(r);
      return (
        await pool.query(
          `SELECT p.key,p.name,p.requests,p.voting,p.public_read,p.feedback,p.kanban,p.roadmap,p.comments,($1 OR m.role='admin') AS "canManage",($1 OR m.role IN ('admin','collaborator')) AS "canModerate" FROM projects p LEFT JOIN members m ON m.project=p.key AND m.admin=$2 WHERE $1 OR m.admin IS NOT NULL ORDER BY name,p.key LIMIT $3 OFFSET $4`,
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
          200: S.config,
        },
      },
    },
    async (r) => {
      const {
        rows: [p],
      } = await pool.query(
        'SELECT true AS "requestFeatures",true AS "requestBoardV2",requests,voting,public_read AS "publicRead",feedback,comments,kanban,roadmap,board_shared AS "boardShared",anonymous_feedback AS "anonymousFeedback",submissions,locale,accent FROM projects WHERE key=$1',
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
      if (!validOrigin(origin)) throw failure(400, "Invalid origin");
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
        const scope = await c.query(
          "SELECT FROM projects WHERE key=$1 FOR SHARE",
          [project],
        );
        if (!scope.rowCount) throw failure(401, "Invalid integration");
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
        if (await submissionBlocked(c, project, identity))
          throw failure(403, "Suggestion submissions blocked");
        const {
          rows: [row],
        } = await c.query(
          `INSERT INTO requests(project,author,client_id,title,description,moderation,category) SELECT key,$2,$3,$4,$5,CASE WHEN review_requests THEN 'pending' ELSE 'approved' END,$6 FROM projects WHERE key=$1
 ON CONFLICT(project,author,client_id) DO UPDATE SET client_id=excluded.client_id RETURNING id,title,description,category`,
          [
            project,
            identity,
            b.clientId,
            b.title,
            b.description,
            b.category ?? null,
          ],
        );
        if (
          row.title !== b.title ||
          row.description !== b.description ||
          row.category !== (b.category ?? null)
        )
          throw failure(409, "Submission key reused");
        return { id: row.id };
      });
      return reply.code(201).send(result);
    },
  );
  for (const detail of [false, true]) {
    for (const moderator of [false, true]) {
      app.route({
        method: moderator ? "POST" : "GET",
        url:
          projectPath +
          (moderator ? "/moderator-requests" : "/requests") +
          (detail ? "/:id" : ""),
        schema: {
          security: moderator
            ? [{ integration: [] }]
            : [{ participant: [] }, {}],
          params: detail ? S.item : S.params,
          querystring: S.searchPage,
          ...(moderator && { body: S.exchange }),
          response: { 200: detail ? S.record : T.Array(S.record) },
        },
        handler: async (r) =>
          transaction(async (c) => {
            const { project, id } = r.params as typeof S.item.static;
            const q = r.query as typeof S.searchPage.static;
            let source: string | null = null;
            let identity: string | null;
            if (moderator) {
              const policy = await c.query(
                "SELECT FROM projects WHERE key=$1 AND requests FOR SHARE",
                [project],
              );
              if (!policy.rowCount) throw failure(403, "Requests disabled");
              source = await integrationSource(c, r, project);
              const { subject } = r.body as typeof S.exchange.static;
              const {
                rows: [viewer],
              } = await c.query(
                "SELECT id FROM identities WHERE (project,source,subject)=($1,$2,$3)",
                [project, source, subject],
              );
              identity = viewer?.id ?? null;
            } else {
              identity = await participant(c, r, project, false);
            }
            const { rows } = await c.query(
              `SELECT ${listFields} FROM requests r WHERE r.project=$1
              AND (moderation='approved' OR author=$2 OR EXISTS(
                SELECT FROM identities a WHERE (a.project,a.id)=(r.project,r.author) AND a.source=$11))
              AND ($3::uuid IS NULL OR id=$3)
              AND ($6::text IS NULL OR strpos(lower(title || ' ' || description),lower($6))>0)
              AND ($7::text IS NULL OR EXISTS(SELECT FROM unnest(r.tags) tag WHERE lower(btrim(tag))=lower(btrim($7))))
              AND ($8::text IS NULL OR moderation=$8) AND (NOT $9::boolean OR author=$2)
              AND ($10::boolean OR moderation<>'rejected')
              AND ($3::uuid IS NOT NULL OR $9::boolean OR duplicate_of IS NULL)
              AND ($12::text IS NULL OR category=$12) AND ($13::text IS NULL OR development=$13)
              ORDER BY ${q.sort === "votes" ? "votes DESC," : ""}created DESC,id LIMIT $4 OFFSET $5`,
              [
                project,
                identity,
                id ?? null,
                q.limit ?? 25,
                q.offset ?? 0,
                q.q ?? null,
                q.tag ?? null,
                q.moderation ?? null,
                q.mine ?? false,
                q.includeRejected ?? true,
                source,
                q.category ?? null,
                q.development ?? null,
              ],
            );
            if (detail && !rows.length)
              throw failure(404, "Request unavailable");
            return detail ? rows[0] : rows;
          }),
      });
    }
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
          const identity = await participant(c, r, project, true, "voting");
          const {
            rows: [root],
          } = await c.query(
            `SELECT root.id FROM requests r JOIN requests root ON (root.project,root.id)=(r.project,coalesce(r.duplicate_of,r.id))
              WHERE r.project=$1 AND r.id=$2 AND r.moderation='approved'
                AND root.moderation='approved' FOR SHARE OF r,root`,
            [project, id],
          );
          if (!root) throw failure(404, "Request unavailable");
          await c.query(
            method === "PUT"
              ? "INSERT INTO votes VALUES($1,$2,$3) ON CONFLICT DO NOTHING"
              : `DELETE FROM votes v USING requests r WHERE (r.project,r.id)=(v.project,v.request)
                AND v.project=$1 AND coalesce(r.duplicate_of,r.id)=$2 AND v.identity=$3`,
            [project, root.id, identity],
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
        querystring: S.searchPage,
        response: {
          200: T.Array(
            T.Object({
              ...S.record.properties,
              version: T.Integer(),
              author: T.Union([S.uuid, T.Null()]),
              authorBlocked: T.Boolean(),
            }),
          ),
        },
      },
    },
    async (r) => {
      const { project } = r.params as typeof S.params.static;
      await staff(r, project);
      const q = r.query as typeof S.searchPage.static;
      return (
        await pool.query(
          `SELECT ${listFields},r.metadata_version AS version,r.author,
            EXISTS(SELECT FROM identities i JOIN request_submission_blocks b USING(project,source,subject)
              WHERE (i.project,i.id)=(r.project,r.author)) AS "authorBlocked" FROM requests r WHERE project=$1 AND ($5::text IS NULL OR strpos(lower(title||' '||description),lower($5))>0) AND ($6::text IS NULL OR EXISTS(SELECT FROM unnest(r.tags) AS tag WHERE lower(btrim(tag))=lower(btrim($6)))) AND ($7::text IS NULL OR moderation=$7) ORDER BY ${q.sort === "votes" ? "votes DESC," : ""}created DESC,id LIMIT $3 OFFSET $4`,
          [
            project,
            null,
            q.limit ?? 25,
            q.offset ?? 0,
            q.q ?? null,
            q.tag ?? null,
            q.moderation ?? null,
          ],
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
        body: T.Object(
          { moderation: S.record.properties.moderation },
          { additionalProperties: false },
        ),
        response: { 204: empty },
      },
    },
    async (r, reply) => {
      const { project, id } = r.params as typeof S.item.static;
      const { moderation } = r.body as Pick<S.Suggestion, "moderation">;
      await transaction(async (c) => {
        const a = await staff(r, project, c);
        const {
          rows: [row],
        } = await c.query(
          "SELECT moderation FROM requests WHERE project=$1 AND id=$2 FOR UPDATE",
          [project, id],
        );
        if (!row) throw failure(404, "Request unavailable");
        if (row.moderation === moderation) return;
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
