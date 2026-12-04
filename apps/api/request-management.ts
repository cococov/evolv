import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { Type as T } from "@sinclair/typebox";
import * as S from "../../packages/sdk/src/contracts.ts";
import { bearer, failure, participant, projectAccess } from "./access.ts";
import { transaction } from "./db.ts";
import { audit } from "./content.ts";

export async function submissionBlocked(
  db: PoolClient,
  project: string,
  identity: string | null,
) {
  return !!(
    await db.query(
      `SELECT FROM identities i JOIN request_submission_blocks b USING(project,source,subject)
      WHERE (i.project,i.id)=($1,$2)`,
      [project, identity],
    )
  ).rowCount;
}

export async function groupRequests(
  db: PoolClient,
  project: string,
  id: string,
  target: string,
) {
  const { rows } = await db.query<{ id: string }>(
    `WITH roots AS (SELECT coalesce(duplicate_of,id) AS id FROM requests WHERE project=$1 AND id IN ($2,$3))
     SELECT r.id FROM requests r LEFT JOIN votes v ON (v.project,v.request)=(r.project,r.id)
     WHERE r.project=$1 AND coalesce(r.duplicate_of,r.id) IN (SELECT id FROM roots)
       AND (SELECT count(DISTINCT id) FROM roots)=2
     GROUP BY r.id,r.created ORDER BY count(v.identity) DESC,r.created,r.id`,
    [project, id, target],
  );
  if (!rows.length) return;
  const [winner, ...members] = rows;
  await db.query(
    `UPDATE requests SET duplicate_of=CASE WHEN id=$2 THEN NULL ELSE $2 END,metadata_version=metadata_version+1
      WHERE project=$1 AND id=ANY($3::uuid[]) AND duplicate_of IS DISTINCT FROM CASE WHEN id=$2 THEN NULL ELSE $2 END`,
    [project, winner.id, [winner, ...members].map((row) => row.id)],
  );
}

async function setBlock(
  db: PoolClient,
  project: string,
  source: string,
  subject: string,
  blocked: boolean,
) {
  await db.query(
    blocked
      ? "INSERT INTO request_submission_blocks VALUES($1,$2,$3) ON CONFLICT DO NOTHING"
      : "DELETE FROM request_submission_blocks WHERE (project,source,subject)=($1,$2,$3)",
    [project, source, subject],
  );
}

export function registerRequestManagement(app: FastifyInstance) {
  const adminPath = "/v1/admin/projects/:project";
  const projectPath = "/v1/projects/:project";
  const admin = [{ admin: [] }];
  const integration = [{ integration: [] }];
  const session = [{ participant: [] }];
  const empty = { 204: T.Null() };

  app.post(
    adminPath + "/requests/:id/staff-comments",
    {
      schema: {
        security: admin,
        params: S.item,
        body: T.Pick(S.commentSubmission, ["body"]),
        response: empty,
      },
    },
    async (r, reply) => {
      const { project, id } = r.params as typeof S.item.static;
      const { body } = r.body as Pick<
        typeof S.commentSubmission.static,
        "body"
      >;
      await transaction(async (db) => {
        const { manage, actor } = await projectAccess(r, project, true, db);
        if (!manage) throw failure(403, "Permission denied");
        const result = await db.query(
          "INSERT INTO request_staff_comments(project,request_id,body) SELECT project,id,$3 FROM requests WHERE (project,id)=($1,$2)",
          [project, id, body.trim()],
        );
        if (!result.rowCount) throw failure(404, "Request unavailable");
        await audit(db, project, actor.id, "request_staff_comment", id);
      });
      return reply.code(204).send();
    },
  );

  app.delete(
    adminPath + "/requests/:id",
    {
      schema: { security: admin, params: S.item, response: empty },
    },
    async (r, reply) => {
      const { project, id } = r.params as typeof S.item.static;
      await transaction(async (db) => {
        const { manage, actor } = await projectAccess(r, project, true, db);
        if (!manage) throw failure(403, "Permission denied");
        const { rowCount } = await db.query(
          `WITH remaining AS (
          SELECT r.id FROM requests r LEFT JOIN votes v ON (v.project,v.request)=(r.project,r.id)
          WHERE r.project=$1 AND r.duplicate_of=$2 GROUP BY r.id,r.created
          ORDER BY count(v.identity) DESC,r.created,r.id LIMIT 1
        )
        UPDATE requests SET duplicate_of=CASE WHEN id=(SELECT id FROM remaining) THEN NULL ELSE (SELECT id FROM remaining) END,
          metadata_version=metadata_version+1 WHERE project=$1 AND duplicate_of=$2`,
          [project, id],
        );
        for (const table of [
          "feedback_items",
          "roadmap_entries",
          "board_cards",
        ]) {
          const detached = await db.query(
            `UPDATE ${table} SET request_id=NULL WHERE (project,request_id)=($1,$2)`,
            [project, id],
          );
          if (table === "board_cards" && detached.rowCount)
            await db.query(
              "UPDATE projects SET board_version=board_version+1 WHERE key=$1",
              [project],
            );
        }
        await db.query(
          "DELETE FROM request_comments WHERE (project,request_id)=($1,$2)",
          [project, id],
        );
        await db.query("DELETE FROM votes WHERE (project,request)=($1,$2)", [
          project,
          id,
        ]);
        const deleted = await db.query(
          "DELETE FROM requests WHERE (project,id)=($1,$2)",
          [project, id],
        );
        if (!deleted.rowCount && !rowCount)
          throw failure(404, "Request unavailable");
        await audit(db, project, actor.id, "delete_request", id);
      });
      return reply.code(204).send();
    },
  );

  const blockBody = T.Object(
    { blocked: T.Boolean() },
    { additionalProperties: false },
  );
  app.put(
    adminPath + "/request-submission-blocks/:id",
    {
      schema: {
        security: admin,
        params: S.item,
        body: blockBody,
        response: empty,
      },
    },
    async (r, reply) => {
      const { project, id } = r.params as typeof S.item.static;
      const { blocked } = r.body as typeof blockBody.static;
      await transaction(async (db) => {
        const { manage, actor } = await projectAccess(r, project, true, db);
        if (!manage) throw failure(403, "Permission denied");
        const {
          rows: [author],
        } = await db.query(
          "SELECT source,subject FROM identities WHERE (project,id)=($1,$2)",
          [project, id],
        );
        if (!author) throw failure(404, "Participant unavailable");
        await setBlock(db, project, author.source, author.subject, blocked);
        await audit(
          db,
          project,
          actor.id,
          blocked ? "block_request_submission" : "unblock_request_submission",
          id,
        );
      });
      return reply.code(204).send();
    },
  );

  app.get(
    adminPath + "/request-submission-blocks",
    {
      schema: {
        security: admin,
        params: S.params,
        querystring: S.page,
        response: { 200: T.Array(T.Object({ id: S.uuid })) },
      },
    },
    async (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof S.params.static;
        const { limit = 25, offset = 0 } = r.query as typeof S.page.static;
        const { manage } = await projectAccess(r, project, false, db);
        if (!manage) throw failure(403, "Permission denied");
        return (
          await db.query(
            `SELECT i.id FROM identities i JOIN request_submission_blocks b USING(project,source,subject)
        WHERE i.project=$1 ORDER BY i.id LIMIT $2 OFFSET $3`,
            [project, limit, offset],
          )
        ).rows;
      }),
  );

  const blockSubject = T.Object(
    { ...S.exchange.properties, ...blockBody.properties },
    { additionalProperties: false },
  );
  app.put(
    projectPath + "/request-submission-blocks",
    {
      schema: {
        security: integration,
        params: S.params,
        body: blockSubject,
        response: empty,
      },
    },
    async (r, reply) => {
      const { project } = r.params as typeof S.params.static;
      const { subject, blocked } = r.body as typeof blockSubject.static;
      await transaction(async (db) => {
        await db.query("SELECT FROM projects WHERE key=$1 FOR UPDATE", [
          project,
        ]);
        const {
          rows: [binding],
        } = await db.query(
          "SELECT source FROM integrations WHERE (project,digest)=($1,$2) AND NOT revoked",
          [project, bearer(r)],
        );
        if (!binding) throw failure(401, "Invalid integration");
        await db.query(
          "INSERT INTO identities(project,source,subject) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
          [project, binding.source, subject],
        );
        await setBlock(db, project, binding.source, subject, blocked);
      });
      return reply.code(204).send();
    },
  );

  app.post(
    projectPath + "/request-submission-blocks",
    {
      schema: {
        security: integration,
        params: S.params,
        body: S.exchange,
        response: { 200: blockBody },
      },
    },
    async (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof S.params.static;
        const { subject } = r.body as typeof S.exchange.static;
        const {
          rows: [binding],
        } = await db.query(
          "SELECT source FROM integrations WHERE (project,digest)=($1,$2) AND NOT revoked",
          [project, bearer(r)],
        );
        if (!binding) throw failure(401, "Invalid integration");
        const block = await db.query(
          "SELECT FROM request_submission_blocks WHERE (project,source,subject)=($1,$2,$3)",
          [project, binding.source, subject],
        );
        return { blocked: !!block.rowCount };
      }),
  );

  app.get(
    projectPath + "/request-participation",
    {
      schema: {
        security: session,
        params: S.params,
        response: { 200: blockBody },
      },
    },
    async (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof S.params.static;
        return {
          blocked: await submissionBlocked(
            db,
            project,
            await participant(db, r, project, false),
          ),
        };
      }),
  );

  const notice = T.Object({
    id: S.uuid,
    requestId: S.uuid,
    title: T.String(),
    kind: T.String(),
    created: T.String(),
    unread: T.Boolean(),
  });
  const noticeQuery = T.Object({
    ...S.page.properties,
    unread: T.Optional(T.Boolean()),
  });
  app.get(
    projectPath + "/request-notifications",
    {
      schema: {
        security: session,
        params: S.params,
        querystring: noticeQuery,
        response: {
          200: T.Object({ count: T.Integer(), items: T.Array(notice) }),
        },
      },
    },
    async (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof S.params.static;
        const {
          limit = 25,
          offset = 0,
          unread = false,
        } = r.query as typeof noticeQuery.static;
        const actor = await participant(db, r, project, false);
        const {
          rows: [count],
        } = await db.query(
          "SELECT count(*)::int AS count FROM request_notifications WHERE (project,recipient)=($1,$2) AND read_at IS NULL",
          [project, actor],
        );
        const { rows } = await db.query(
          `SELECT id,request_id AS "requestId",title,kind,created,read_at IS NULL AS unread FROM request_notifications
        WHERE (project,recipient)=($1,$2) AND (NOT $5 OR read_at IS NULL) ORDER BY created DESC,id DESC LIMIT $3 OFFSET $4`,
          [project, actor, limit, offset, unread],
        );
        return { count: count.count, items: rows };
      }),
  );

  app.put(
    projectPath + "/request-notifications/read",
    {
      schema: {
        security: session,
        params: S.params,
        body: T.Object({ ids: T.Array(S.uuid, { minItems: 1, maxItems: 20 }) }),
        response: empty,
      },
    },
    async (r, reply) => {
      const { project } = r.params as typeof S.params.static;
      const { ids } = r.body as { ids: string[] };
      await transaction(async (db) => {
        const actor = await participant(db, r, project, false);
        await db.query(
          "UPDATE request_notifications SET read_at=now() WHERE (project,recipient)=($1,$2) AND id=ANY($3::uuid[]) AND read_at IS NULL",
          [project, actor, ids],
        );
      });
      return reply.code(204).send();
    },
  );
}
