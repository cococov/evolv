import type { FastifyInstance } from "fastify";
import { Type as T } from "@sinclair/typebox";
import * as S from "../../packages/sdk/src/contracts.ts";
import { participant } from "./access.ts";
import { transaction } from "./db.ts";
import { listFields } from "./request-projection.ts";

export function registerRequestKanban(app: FastifyInstance) {
  app.get(
    "/v1/projects/:project/request-kanban",
    {
      schema: {
        security: [{ participant: [] }, {}],
        params: S.params,
        querystring: S.kanbanQuery,
        response: { 200: T.Array(S.kanbanItem) },
      },
    },
    (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof S.params.static;
        const { development, q, category, sort, limit, offset } =
          r.query as S.KanbanQuery;
        const viewer = await participant(db, r, project, false);
        // Discarded cards map to backlog. Check the real stage before mapping.
        const { rows } = await db.query(
          `WITH entries AS (
            SELECT s.project,s.id,s.created,NULL::text AS public_title
            FROM requests s
            LEFT JOIN board_cards b ON (b.project,b.request_id)=(s.project,s.id)
            LEFT JOIN board_columns c ON (c.project,c.id)=(b.project,b.column_id)
            WHERE s.project=$1 AND s.moderation='approved' AND s.duplicate_of IS NULL
              AND (c.workflow_stage IS NULL OR c.workflow_stage NOT IN ('done','discarded'))
              AND CASE WHEN b.id IS NULL THEN s.development ELSE board_request_development(c.workflow_stage) END=$3
              AND ($4::text IS NULL OR strpos(lower(s.title || ' ' || s.description),lower($4))>0)
              AND ($5::text IS NULL OR s.category=$5)
            UNION ALL
            SELECT b.project,b.id,b.created,b.public_title
            FROM board_cards b
            JOIN board_columns c ON (c.project,c.id)=(b.project,b.column_id)
            JOIN projects p ON p.key=b.project
            WHERE b.project=$1 AND p.kanban AND p.board_shared
              AND b.request_id IS NULL AND b.public_title ~ '[^[:space:]]'
              AND (c.workflow_stage IS NULL OR c.workflow_stage NOT IN ('done','discarded'))
              AND board_request_development(c.workflow_stage)=$3
              AND ($4::text IS NULL OR strpos(lower(b.public_title),lower($4))>0)
              AND $5::text IS NULL
          )
          SELECT e.public_title,${listFields}
          FROM entries e LEFT JOIN requests r
            ON e.public_title IS NULL AND (r.project,r.id)=(e.project,e.id)
          ORDER BY ${sort === "votes" ? "votes DESC," : ""}e.created DESC,e.id,e.public_title IS NULL
          LIMIT $6 OFFSET $7`,
          [
            project,
            viewer,
            development,
            q ?? null,
            category ?? null,
            limit ?? 25,
            offset ?? 0,
          ],
        );
        return rows.map(({ public_title, ...request }) =>
          public_title === null
            ? { kind: "request", request: { ...request, development } }
            : { kind: "card", title: public_title },
        );
      }),
  );
}
