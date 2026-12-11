import type { FastifyInstance, FastifyRequest } from "fastify";
import { Type as T, type TSchema, type Static } from "@sinclair/typebox";
import type { PoolClient } from "pg";
import { saveUsedTags } from "./tags.ts";
import * as S from "../../packages/sdk/src/contracts.ts";
import { admin, projectAccess, participant, failure } from "./access.ts";
import { commentBlocked } from "./request-discussions.ts";
import { groupRequests } from "./request-management.ts";
import { pool, transaction } from "./db.ts";
const strict = { additionalProperties: false };
const idResult = T.Object({ id: S.uuid });
const maybeId = T.Union([S.uuid, T.Null()]);
export const feedbackState = T.Union([
  T.Literal("new"),
  T.Literal("reviewed"),
  T.Literal("archived"),
]);
const feedbackView = T.Object({
  version: T.Integer(),
  id: S.uuid,
  category: S.category,
  title: T.String(),
  description: T.String(),
  state: feedbackState,
  requestId: maybeId,
  created: T.String(),
});
const roadFields = {
  title: S.submission.properties.title,
  description: S.submission.properties.description,
  horizon: S.horizon,
  requestId: maybeId,
  cardId: maybeId,
};
const roadView = T.Object({
  ...roadFields,
  id: S.uuid,
  version: T.Integer(),
  published: T.Boolean(),
});
const roadSelect =
  'id,title,description,horizon,published,version,request_id AS "requestId",card_id AS "cardId"';
const metadata = T.Object(
  {
    version: T.Integer({ minimum: 0 }),
    tags: S.tags,
    duplicateOf: maybeId,
    development: S.requestDevelopment,
  },
  strict,
);
const base = "/v1/projects/:project",
  staffBase = "/v1/admin/projects/:project";
const participantRead: Record<string, string[]>[] = [{ participant: [] }, {}],
  staffOnly = [{ admin: [] }];
const pageArgs = (q: typeof S.page.static) => [q.limit ?? 25, q.offset ?? 0];
export type FeedbackItem = Static<typeof feedbackView>;
export type RoadItem = Static<typeof roadView>;
export const overviewRow = T.Object({
  id: S.uuid,
  project: S.key,
  name: T.String(),
  module: T.String(),
  title: T.String(),
  state: T.String(),
  created: T.String(),
});
export type OverviewRow = Static<typeof overviewRow>;
export async function audit(
  db: PoolClient,
  project: string,
  actor: string,
  action: string,
  id?: string,
) {
  await db.query(
    "INSERT INTO audit(project,admin,action,resource) VALUES($1,$2,$3,$4)",
    [project, actor, action, id ?? null],
  );
}
async function roadLinks(
  db: PoolClient,
  project: string,
  body: Static<ReturnType<typeof roadBody>>,
  scope: Record<string, unknown>,
) {
  if (
    body.requestId &&
    (!scope.requests ||
      !(
        await db.query(
          "SELECT FROM requests WHERE project=$1 AND id=$2 AND moderation='approved'",
          [project, body.requestId],
        )
      ).rowCount)
  )
    throw failure(400, "Selecciona una solicitud aprobada del proyecto.");
  if (
    body.cardId &&
    (!scope.kanban ||
      !(
        await db.query("SELECT FROM board_cards WHERE project=$1 AND id=$2", [
          project,
          body.cardId,
        ])
      ).rowCount)
  )
    throw failure(400, "Selecciona una tarjeta del proyecto.");
}
const roadBody = () =>
  T.Object({ ...roadFields, clientId: T.Optional(S.uuid) }, strict);
const preview = T.Object({
  columns: S.sharedBoard,
  ...T.Pick(S.config, ["boardShared", "publicRead", "accent", "locale"])
    .properties,
});
export type BoardPreview = Static<typeof preview>;

async function sharedColumns(db: PoolClient, project: string) {
  const result = await db.query<S.SharedBoard[number]>(
    `SELECT col.id, col.title,
       COALESCE(json_agg(json_build_object('title', c.public_title) ORDER BY c.position)
         FILTER (WHERE c.id IS NOT NULL), '[]') AS cards
     FROM board_columns col
     LEFT JOIN board_cards c ON (c.project, c.column_id) = (col.project, col.id)
       AND c.public_title ~ '[^[:space:]]'
       AND (col.workflow_stage IS NULL OR col.workflow_stage NOT IN ('done','discarded'))
     WHERE col.project = $1
     GROUP BY col.id, col.title, col.position ORDER BY col.position`,
    [project],
  );
  return result.rows;
}

export function registerContent(app: FastifyInstance) {
  function route<B extends TSchema>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    suffix: string,
    module: "feedback" | "comments" | "requests" | "roadmap",
    body: B | undefined,
    response: TSchema,
    fn: (
      db: PoolClient,
      p: string,
      id: string,
      b: Static<B>,
      q: typeof S.page.static,
      scope: Record<string, unknown>,
    ) => Promise<unknown>,
  ) {
    app.route({
      method,
      url: staffBase + suffix,
      schema: {
        security: staffOnly,
        params: suffix.includes(":id") ? S.item : S.params,
        ...(body ? { body } : {}),
        ...(method === "GET" ? { querystring: S.page } : {}),
        response: { 200: response },
      },
      handler: async (r) =>
        transaction(async (db) => {
          const { project, id } = r.params as typeof S.item.static;
          const { actor, scope } = await projectAccess(
            r,
            project,
            method !== "GET",
            db,
          );
          if (!scope[module] || (module === "comments" && !scope.requests))
            throw failure(403, "Módulo deshabilitado.");
          const result = await fn(
            db,
            project,
            id,
            r.body as Static<B>,
            r.query as typeof S.page.static,
            scope,
          );
          if (method !== "GET")
            await audit(
              db,
              project,
              actor.id,
              module + "." + suffix.split("/").at(-1) + "." + method,
              id,
            );
          return result;
        }),
    });
  }
  app.post(
    base + "/feedback",
    {
      schema: {
        params: S.params,
        body: S.feedbackSubmission,
        security: participantRead,
        response: { 201: idResult },
      },
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    },
    async (r, reply) => {
      const { project } = r.params as typeof S.params.static,
        b = r.body as S.FeedbackSubmission;
      const result = await transaction(async (db) => {
        const identity = await participant(db, r, project, true, "feedback");
        const {
          rows: [row],
        } = await db.query(
          `INSERT INTO feedback_items(project,author,client_id,category,title,description) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(project,client_id) DO UPDATE SET client_id=excluded.client_id WHERE (feedback_items.author,feedback_items.category,feedback_items.title,feedback_items.description) IS NOT DISTINCT FROM (excluded.author,excluded.category,excluded.title,excluded.description) RETURNING id`,
          [project, identity, b.clientId, b.category, b.title, b.description],
        );
        if (!row) throw failure(409, "El envío ya existe.");
        return row;
      });
      return reply.code(201).send(result);
    },
  );
  route(
    "GET",
    "/feedback",
    "feedback",
    undefined,
    T.Array(feedbackView),
    async (db, p, _id, _b, q) =>
      (
        await db.query(
          'SELECT id,category,title,description,state,version,request_id AS "requestId",created FROM feedback_items WHERE project=$1 ORDER BY created DESC,id LIMIT $2 OFFSET $3',
          [p, ...pageArgs(q)],
        )
      ).rows,
  );
  route(
    "PUT",
    "/feedback/:id/state",
    "feedback",
    T.Object(
      { state: feedbackState, version: T.Integer({ minimum: 0 }) },
      strict,
    ),
    idResult,
    async (db, p, id, b) => {
      const {
        rows: [row],
      } = await db.query(
        "UPDATE feedback_items SET state=$3,version=version+1 WHERE project=$1 AND id=$2 AND version=$4 RETURNING id",
        [p, id, b.state, b.version],
      );
      if (!row) throw failure(409, "El feedback cambió. Actualiza la vista.");
      return row;
    },
  );
  route(
    "POST",
    "/feedback/:id/convert",
    "feedback",
    T.Object(
      {
        title: S.submission.properties.title,
        description: S.submission.properties.description,
      },
      strict,
    ),
    idResult,
    async (db, p, id, b, _q, scope) => {
      if (!scope.requests) throw failure(403, "Solicitudes deshabilitadas.");
      const {
        rows: [source],
      } = await db.query(
        "SELECT request_id FROM feedback_items WHERE project=$1 AND id=$2 FOR UPDATE",
        [p, id],
      );
      if (!source) throw failure(404, "Feedback no disponible.");
      if (source.request_id) {
        const existing = await db.query(
          "SELECT id FROM requests WHERE project=$1 AND id=$2 AND title=$3 AND description=$4",
          [p, source.request_id, b.title, b.description],
        );
        if (!existing.rowCount)
          throw failure(409, "El feedback ya se convirtió en solicitud.");
        return existing.rows[0];
      }
      const {
        rows: [row],
      } = await db.query(
        "INSERT INTO requests(project,client_id,title,description,moderation) VALUES($1,gen_random_uuid(),$2,$3,'approved') RETURNING id",
        [p, b.title, b.description],
      );
      await db.query(
        "UPDATE feedback_items SET request_id=$3,state='reviewed',version=version+1 WHERE project=$1 AND id=$2",
        [p, id, row.id],
      );
      return row;
    },
  );
  for (const method of ["GET", "POST"] as const) {
    app.route({
      method,
      url: base + "/requests/:id/comments",
      schema: {
        params: S.item,
        security: method === "GET" ? participantRead : [{ participant: [] }],
        ...(method === "GET"
          ? { querystring: S.page }
          : { body: S.commentSubmission }),
        response: {
          200: method === "GET" ? T.Array(S.commentRecord) : idResult,
        },
      },
      handler: async (r) =>
        transaction(async (db) => {
          const { project, id } = r.params as typeof S.item.static;
          const who = await participant(
            db,
            r,
            project,
            method === "POST",
            "comments",
          );
          const parent = await db.query(
            "SELECT FROM requests WHERE project=$1 AND id=$2 AND (moderation='approved' OR author=$3) FOR SHARE",
            [project, id, who],
          );
          if (!parent.rowCount) throw failure(404, "Solicitud no disponible.");
          if (method === "GET")
            return (
              await db.query(
                "SELECT id,body,moderation,created FROM request_comments WHERE project=$1 AND request_id=$2 AND (moderation='approved' OR author=$3) ORDER BY created,id LIMIT $4 OFFSET $5",
                [
                  project,
                  id,
                  who,
                  ...pageArgs(r.query as typeof S.page.static),
                ],
              )
            ).rows;
          if (await commentBlocked(db, project, who))
            throw failure(403, "Suggestion comments blocked");
          const b = r.body as typeof S.commentSubmission.static;
          const {
            rows: [row],
          } = await db.query(
            `INSERT INTO request_comments(project,request_id,author,client_id,body,moderation) SELECT key,$2,$3,$4,$5,CASE WHEN review_comments THEN 'pending' ELSE 'approved' END FROM projects WHERE key=$1
      ON CONFLICT(project,author,client_id) DO UPDATE SET client_id=excluded.client_id WHERE (request_comments.request_id,request_comments.body)=(excluded.request_id,excluded.body) RETURNING id`,
            [project, id, who, b.clientId, b.body],
          );
          if (!row) throw failure(409, "El comentario ya existe.");
          return row;
        }),
    });
  }
  route(
    "GET",
    "/requests/:id/comments",
    "comments",
    undefined,
    T.Array(T.Object({ ...S.commentRecord.properties, blocked: T.Boolean() })),
    async (db, p, id, _b, q) =>
      (
        await db.query(
          `SELECT c.id,c.body,c.moderation,c.created,b.identity IS NOT NULL AS blocked
             FROM request_comments c LEFT JOIN request_comment_blocks b ON (b.project,b.identity)=(c.project,c.author)
             WHERE (c.project,c.request_id)=($1,$2) ORDER BY c.created,c.id LIMIT $3 OFFSET $4`,
          [p, id, ...pageArgs(q)],
        )
      ).rows,
  );
  route(
    "PUT",
    "/comments/:id/moderation",
    "comments",
    S.decision,
    idResult,
    async (db, p, id, b) => {
      const row = await db.query(
        "UPDATE request_comments SET moderation=$3 WHERE project=$1 AND id=$2 AND moderation IN ('pending',$3) RETURNING id",
        [p, id, b.moderation],
      );
      if (!row.rowCount)
        throw failure(409, "El comentario ya no está pendiente.");
      return row.rows[0];
    },
  );
  route(
    "PUT",
    "/requests/:id/details",
    "requests",
    metadata,
    idResult,
    async (db, p, id, b) => {
      if (
        b.duplicateOf &&
        !(
          await db.query(
            "SELECT FROM requests WHERE project=$1 AND id=$2 AND id<>$3",
            [p, b.duplicateOf, id],
          )
        ).rowCount
      )
        throw failure(400, "Selecciona otra solicitud del proyecto.");
      const row = await db.query(
        `UPDATE requests SET tags=$3,development=$4,
          duplicate_of=CASE WHEN $5::uuid IS NULL THEN NULL ELSE duplicate_of END,metadata_version=metadata_version+1
          WHERE project=$1 AND id=$2 AND metadata_version=$6 RETURNING id`,
        [
          p,
          id,
          await saveUsedTags(db, p, b.tags),
          b.development,
          b.duplicateOf,
          b.version,
        ],
      );
      if (!row.rowCount)
        throw failure(409, "La solicitud cambió. Actualiza la vista.");
      if (b.duplicateOf) await groupRequests(db, p, id, b.duplicateOf);
      return row.rows[0];
    },
  );
  route(
    "GET",
    "/roadmap",
    "roadmap",
    undefined,
    T.Array(roadView),
    async (db, p, _id, _b, q) =>
      (
        await db.query(
          `SELECT ${roadSelect} FROM roadmap_entries WHERE project=$1 ORDER BY created DESC,id LIMIT $2 OFFSET $3`,
          [p, ...pageArgs(q)],
        )
      ).rows,
  );
  route(
    "POST",
    "/roadmap",
    "roadmap",
    roadBody(),
    roadView,
    async (db, p, _id, b, _q, scope) => {
      await roadLinks(db, p, b, scope);
      const {
        rows: [row],
      } = await db.query(
        `INSERT INTO roadmap_entries(project,title,description,horizon,request_id,card_id,client_id) VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(project,client_id) DO UPDATE SET client_id=excluded.client_id WHERE (roadmap_entries.title,roadmap_entries.description,roadmap_entries.horizon,roadmap_entries.request_id,roadmap_entries.card_id) IS NOT DISTINCT FROM (excluded.title,excluded.description,excluded.horizon,excluded.request_id,excluded.card_id) RETURNING ${roadSelect}`,
        [
          p,
          b.title,
          b.description,
          b.horizon,
          b.requestId,
          b.cardId,
          b.clientId ?? null,
        ],
      );
      if (!row) throw failure(409, "El borrador ya existe.");
      return row;
    },
  );
  route(
    "PUT",
    "/roadmap/:id",
    "roadmap",
    T.Object({ ...roadFields, version: T.Integer({ minimum: 0 }) }, strict),
    roadView,
    async (db, p, id, b, _q, scope) => {
      const current = await db.query(
        "SELECT request_id,card_id FROM roadmap_entries WHERE project=$1 AND id=$2 AND version=$3 AND NOT published",
        [p, id, b.version],
      );
      if (!current.rowCount)
        throw failure(409, "Actualiza el roadmap y edita un borrador.");
      await roadLinks(
        db,
        p,
        {
          ...b,
          requestId:
            current.rows[0].request_id === b.requestId ? null : b.requestId,
          cardId: current.rows[0].card_id === b.cardId ? null : b.cardId,
        },
        scope,
      );
      const {
        rows: [row],
      } = await db.query(
        `UPDATE roadmap_entries SET title=$3,description=$4,horizon=$5,request_id=$6,card_id=$7,version=version+1 WHERE project=$1 AND id=$2 AND version=$8 AND NOT published RETURNING ${roadSelect}`,
        [
          p,
          id,
          b.title,
          b.description,
          b.horizon,
          b.requestId,
          b.cardId,
          b.version,
        ],
      );
      if (!row) throw failure(409, "Actualiza el roadmap y edita un borrador.");
      return row;
    },
  );
  route(
    "PUT",
    "/roadmap/:id/publication",
    "roadmap",
    T.Object(
      { published: T.Boolean(), version: T.Integer({ minimum: 0 }) },
      strict,
    ),
    roadView,
    async (db, p, id, b) => {
      const {
        rows: [row],
      } = await db.query(
        `UPDATE roadmap_entries SET published=$3,version=version+1 WHERE project=$1 AND id=$2 AND version=$4 RETURNING ${roadSelect}`,
        [p, id, b.published, b.version],
      );
      if (!row) throw failure(409, "El roadmap cambió. Actualiza la vista.");
      return row;
    },
  );
  app.get(
    base + "/roadmap",
    {
      schema: {
        params: S.params,
        security: participantRead,
        querystring: S.page,
        response: { 200: T.Array(S.publicRoadmap) },
      },
    },
    async (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof S.params.static;
        await participant(db, r, project, false, "roadmap");
        return (
          await db.query(
            "SELECT id,title,description,horizon FROM roadmap_entries WHERE project=$1 AND published ORDER BY created DESC,id LIMIT $2 OFFSET $3",
            [project, ...pageArgs(r.query as typeof S.page.static)],
          )
        ).rows;
      }),
  );
  app.get(
    base + "/board",
    {
      schema: {
        params: S.params,
        security: participantRead,
        response: { 200: S.sharedBoard },
      },
    },
    async (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof S.params.static;
        await participant(db, r, project, false, "kanban");
        return sharedColumns(db, project);
      }),
  );
  app.get(
    staffBase + "/board/preview",
    {
      schema: {
        params: S.params,
        security: staffOnly,
        response: { 200: preview },
      },
    },
    (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof S.params.static;
        const { scope } = await projectAccess(r, project, false, db);
        if (!scope.kanban) throw failure(403, "Kanban deshabilitado.");
        return {
          columns: await sharedColumns(db, project),
          boardShared: scope.board_shared,
          publicRead: scope.public_read,
          accent: scope.accent,
          locale: scope.locale,
        };
      }),
  );
  const filters = T.Object(
    {
      ...S.page.properties,
      project: T.Optional(S.key),
      module: T.Optional(
        T.Union(
          ["feedback", "requests", "kanban", "roadmap"].map((v) =>
            T.Literal(v),
          ),
        ),
      ),
      state: T.Optional(T.String({ maxLength: 60 })),
      q: T.Optional(T.String({ maxLength: 120 })),
    },
    strict,
  );
  app.get(
    "/v1/admin/overview",
    {
      schema: {
        security: staffOnly,
        querystring: filters,
        response: { 200: T.Array(overviewRow) },
      },
    },
    async (r: FastifyRequest) => {
      const actor = await admin(r);
      const q = r.query as typeof filters.static;
      return (
        await pool.query(
          `WITH allowed AS (SELECT p.* FROM projects p WHERE ($1 OR EXISTS(SELECT FROM members m WHERE m.project=p.key AND m.admin=$2)) AND ($3::text IS NULL OR p.key=$3)), items AS (
      SELECT f.id,p.key AS project,p.name,'feedback' AS module,f.title,f.state,f.created FROM allowed p JOIN feedback_items f ON f.project=p.key WHERE p.feedback
      UNION ALL SELECT r.id,p.key,p.name,'requests',r.title,r.moderation,r.created FROM allowed p JOIN requests r ON r.project=p.key WHERE p.requests
      UNION ALL SELECT c.id,p.key,p.name,'kanban',c.title,
        CASE WHEN col.workflow_stage IN ('done','discarded') THEN 'archived' ELSE col.title END,c.created FROM allowed p JOIN board_cards c ON c.project=p.key JOIN board_columns col ON (col.project,col.id)=(c.project,c.column_id) WHERE p.kanban
      UNION ALL SELECT e.id,p.key,p.name,'roadmap',e.title,CASE WHEN e.published THEN 'published' ELSE 'draft' END,e.created FROM allowed p JOIN roadmap_entries e ON e.project=p.key WHERE p.roadmap)
      SELECT id,project,name,module,title,state,created FROM items WHERE ($4::text IS NULL OR module=$4) AND ($5::text IS NULL OR lower(state)=lower($5)) AND ($6::text IS NULL OR strpos(lower(title),lower($6))>0) ORDER BY created DESC,project,module,id LIMIT $7 OFFSET $8`,
          [
            actor.owner,
            actor.id,
            q.project ?? null,
            q.module ?? null,
            q.state ?? null,
            q.q ?? null,
            ...pageArgs(q),
          ],
        )
      ).rows;
    },
  );
}
