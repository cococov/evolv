import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { Type as T } from "@sinclair/typebox";
import * as S from "../../packages/sdk/src/contracts.ts";
import {
  failure,
  integrationSource,
  participant,
  projectAccess,
} from "./access.ts";
import { transaction } from "./db.ts";
import { audit } from "./content.ts";

export async function commentBlocked(
  db: PoolClient,
  project: string,
  identity: string | null,
) {
  return !!(
    await db.query(
      "SELECT FROM request_comment_blocks WHERE (project,identity)=($1,$2)",
      [project, identity],
    )
  ).rowCount;
}

const comment = T.Object({
  id: S.uuid,
  body: T.String(),
  created: T.String(),
  staff: T.Boolean(),
  pending: T.Boolean(),
  canBlock: T.Boolean(),
  blocked: T.Boolean(),
});
const thread = T.Object({
  comments: T.Array(comment),
  canComment: T.Boolean(),
  blocked: T.Boolean(),
});

export function registerRequestDiscussions(app: FastifyInstance) {
  const consumer = "/v1/projects/:project";
  const admin = "/v1/admin/projects/:project";
  const integration = [{ integration: [] }];
  const adminSecurity = [{ admin: [] }];
  const empty = { 204: T.Null() };
  const block = T.Object(
    { blocked: T.Boolean() },
    { additionalProperties: false },
  );

  for (const moderator of [false, true]) {
    app.route({
      method: moderator ? "POST" : "GET",
      url:
        consumer +
        (moderator ? "/moderator-requests" : "/requests") +
        "/:id/discussion",
      schema: {
        security: moderator ? integration : [{ participant: [] }],
        params: S.item,
        querystring: S.page,
        ...(moderator && { body: S.exchange }),
        response: { 200: thread },
      },
      handler: (r) =>
        transaction(async (db) => {
          const { project, id } = r.params as typeof S.item.static;
          let viewer: string | null = null;
          let source: string | null = null;
          const {
            rows: [settings],
          } = await db.query(
            "SELECT requests,comments FROM projects WHERE key=$1 FOR SHARE",
            [project],
          );
          if (!settings?.requests) throw failure(404, "Request unavailable");
          if (moderator) {
            source = await integrationSource(db, r, project);
            const { subject } = r.body as typeof S.exchange.static;
            const {
              rows: [identity],
            } = await db.query(
              "SELECT id FROM identities WHERE (project,source,subject)=($1,$2,$3)",
              [project, source, subject],
            );
            viewer = identity?.id ?? null;
          } else {
            viewer = await participant(db, r, project, false);
          }
          const parent = await db.query(
            `SELECT FROM requests r WHERE (r.project,r.id)=($1,$2) AND (r.moderation='approved' OR r.author=$3
             OR EXISTS(SELECT FROM identities a WHERE (a.project,a.id)=(r.project,r.author) AND a.source=$4))`,
            [project, id, viewer, source],
          );
          if (!parent.rowCount) throw failure(404, "Request unavailable");
          const { limit = 25, offset = 0 } = r.query as typeof S.page.static;
          const { rows: comments } = await db.query(
            `SELECT id,body,created,staff,pending,"canBlock",blocked FROM (
             SELECT id,body,created,true AS staff,false AS pending,false AS "canBlock",false AS blocked
               FROM request_staff_comments WHERE (project,request_id)=($1,$2)
             UNION ALL
             SELECT c.id,c.body,c.created,false,c.moderation='pending',
               coalesce(a.source=$4,false), b.identity IS NOT NULL AND coalesce(a.source=$4,false)
               FROM request_comments c JOIN identities a ON (a.project,a.id)=(c.project,c.author)
               LEFT JOIN request_comment_blocks b ON (b.project,b.identity)=(c.project,c.author)
               WHERE (c.project,c.request_id)=($1,$2) AND $7 AND
                 (c.moderation='approved' OR c.author=$3 OR (a.source=$4 AND c.moderation='pending'))
           ) messages ORDER BY created,id LIMIT $5 OFFSET $6`,
            [project, id, viewer, source, limit, offset, settings.comments],
          );
          const blocked = moderator
            ? false
            : await commentBlocked(db, project, viewer);
          return {
            comments,
            blocked,
            canComment:
              settings.comments && !blocked && (!!viewer || moderator),
          };
        }),
    });
  }

  app.post(
    consumer + "/moderator-requests/:id/discussion/comments",
    {
      schema: {
        security: integration,
        params: S.item,
        body: S.commentSubmission,
        response: empty,
      },
    },
    async (r, reply) => {
      const { project, id } = r.params as typeof S.item.static;
      const { body, clientId } = r.body as typeof S.commentSubmission.static;
      await transaction(async (db) => {
        const policy = await db.query(
          "SELECT FROM projects WHERE key=$1 AND requests AND comments FOR SHARE",
          [project],
        );
        if (!policy.rowCount) throw failure(403, "Comments disabled");
        const source = await integrationSource(db, r, project);
        const result = await db.query(
          `INSERT INTO request_staff_comments(project,request_id,id,body)
         SELECT r.project,r.id,$3,$4 FROM requests r WHERE (r.project,r.id)=($1,$2) AND
           (r.moderation='approved' OR EXISTS (SELECT FROM identities a WHERE (a.project,a.id)=(r.project,r.author) AND a.source=$5))
         ON CONFLICT(project,request_id,id) DO UPDATE SET body=request_staff_comments.body
           WHERE request_staff_comments.body=excluded.body`,
          [project, id, clientId, body, source],
        );
        if (!result.rowCount) throw failure(404, "Request unavailable");
      });
      return reply.code(204).send();
    },
  );

  for (const fromPanel of [false, true]) {
    app.put(
      (fromPanel ? admin : consumer) + "/request-comment-blocks/:id",
      {
        schema: {
          security: fromPanel ? adminSecurity : integration,
          params: S.item,
          body: block,
          response: empty,
        },
      },
      async (r, reply) => {
        const { project, id } = r.params as typeof S.item.static;
        const { blocked } = r.body as typeof block.static;
        await transaction(async (db) => {
          let source: string | null = null;
          let actor: string | undefined;
          if (fromPanel) {
            const access = await projectAccess(r, project, true, db);
            if (!access.manage) throw failure(403, "Permission denied");
            actor = access.actor.id;
          } else {
            await db.query("SELECT FROM projects WHERE key=$1 FOR UPDATE", [
              project,
            ]);
            source = await integrationSource(db, r, project);
          }
          const {
            rows: [target],
          } = await db.query(
            `SELECT c.author FROM request_comments c JOIN identities a ON (a.project,a.id)=(c.project,c.author)
           WHERE (c.project,c.id)=($1,$2) AND ($3::text IS NULL OR a.source=$3)`,
            [project, id, source],
          );
          if (!target) throw failure(404, "Participant unavailable");
          await db.query(
            blocked
              ? "INSERT INTO request_comment_blocks VALUES($1,$2) ON CONFLICT DO NOTHING"
              : "DELETE FROM request_comment_blocks WHERE (project,identity)=($1,$2)",
            [project, target.author],
          );
          if (actor)
            await audit(
              db,
              project,
              actor,
              blocked ? "block_request_comments" : "unblock_request_comments",
              target.author,
            );
        });
        return reply.code(204).send();
      },
    );
  }
}
