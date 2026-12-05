import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { params } from "../../packages/sdk/src/contracts.ts";
import { transaction } from "./db.ts";
import { board, change, type Board, type Change } from "./board-contracts.ts";

import { failure as fail, projectAccess } from "./access.ts";
import { listTags, saveUsedTags } from "./tags.ts";
async function snapshot(
  db: PoolClient,
  project: string,
  version: number,
  codexRepository: string | null,
): Promise<Board> {
  const columns = await db.query(
    "SELECT id,title,color FROM board_columns WHERE project=$1 ORDER BY position",
    [project],
  );
  const cards = await db.query(
    `SELECT id,number,column_id AS "columnId",title,description,priority,assignee,tags,coalesce(public_title,'') AS "publicTitle",request_id AS "requestId"
    FROM board_cards WHERE project=$1 ORDER BY column_id,position`,
    [project],
  );
  const members = await db.query(
    `SELECT a.id,a.login AS name FROM members m JOIN admins a ON a.id=m.admin WHERE m.project=$1 ORDER BY a.login,a.id`,
    [project],
  );
  return {
    version,
    ...(codexRepository ? { codexRepository } : {}),
    columns: columns.rows,
    cards: cards.rows,
    members: members.rows,
    tags: await listTags(db, project),
  };
}
async function moveCard(
  db: PoolClient,
  project: string,
  target: Extract<Change, { type: "card.move" | "card.update" }>,
) {
  const { id, columnId, beforeId } = target;
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM board_cards WHERE project=$1 AND column_id=$2 AND id<>$3 ORDER BY position",
    [project, columnId, id],
  );
  const order = rows.map((row) => row.id);
  const index = beforeId === null ? order.length : order.indexOf(beforeId);
  if (index < 0) throw fail(400, "La posición de destino no es válida.");
  order.splice(index, 0, id);
  await db.query(
    `UPDATE board_cards c SET column_id=$2, position=o.pos::int
    FROM unnest($3::uuid[]) WITH ORDINALITY AS o(id,pos)
    WHERE c.project=$1 AND c.id=o.id AND (c.column_id,c.position) IS DISTINCT FROM ($2::uuid,o.pos::int)`,
    [project, columnId, order],
  );
}
async function applyChange(
  db: PoolClient,
  project: string,
  command: Change,
  requestsEnabled: boolean,
) {
  if ("columnId" in command) {
    const column = await db.query(
      "SELECT FROM board_columns WHERE project=$1 AND id=$2",
      [project, command.columnId],
    );
    if (!column.rowCount) throw fail(404, "No se encontró la columna.");
  }
  if ("assignee" in command && command.assignee !== null) {
    const member = await db.query(
      "SELECT FROM members WHERE project=$1 AND admin=$2 FOR KEY SHARE",
      [project, command.assignee],
    );
    if (!member.rowCount)
      throw fail(400, "El responsable debe pertenecer al proyecto.");
  }
  if (
    command.type === "card.update" ||
    command.type === "card.move" ||
    command.type === "card.delete"
  ) {
    const card = await db.query(
      "SELECT FROM board_cards WHERE project=$1 AND id=$2",
      [project, command.id],
    );
    if (!card.rowCount) throw fail(404, "No se encontró la tarjeta.");
  }
  switch (command.type) {
    case "card.create": {
      if (command.requestId) {
        if (!requestsEnabled)
          throw fail(403, "Las solicitudes están deshabilitadas.");
        const source = await db.query(
          "SELECT FROM requests WHERE project=$1 AND id=$2 AND moderation='approved' FOR SHARE",
          [project, command.requestId],
        );
        if (!source.rowCount)
          throw fail(404, "No se encontró la solicitud aprobada.");
        const linked = await db.query(
          "SELECT FROM board_cards WHERE project=$1 AND request_id=$2",
          [project, command.requestId],
        );
        if (linked.rowCount)
          throw fail(409, "La solicitud ya tiene una tarjeta.");
      }
      const {
        rows: [sequence],
      } = await db.query(
        "UPDATE projects SET next_card_number=next_card_number+1 WHERE key=$1 RETURNING next_card_number-1 AS number",
        [project],
      );
      await db.query(
        `INSERT INTO board_cards(project,id,number,column_id,position,title,description,priority,assignee,request_id,tags,public_title)
        SELECT $1,gen_random_uuid(),$3,$2,coalesce(max(position),0)+1,$4,$5,$6,$7,$8,$9,$10 FROM board_cards WHERE project=$1 AND column_id=$2`,
        [
          project,
          command.columnId,
          sequence.number,
          command.title.trim(),
          command.description.trim(),
          command.priority,
          command.assignee,
          command.requestId ?? null,
          await saveUsedTags(db, project, command.tags ?? []),
          command.publicTitle?.trim() || null,
        ],
      );
      break;
    }
    case "card.update":
      await db.query(
        "UPDATE board_cards SET title=$3,description=$4,priority=$5,assignee=$6,tags=coalesce($7,tags),public_title=CASE WHEN $8::text IS NULL THEN public_title ELSE nullif(trim($8),'') END WHERE project=$1 AND id=$2",
        [
          project,
          command.id,
          command.title.trim(),
          command.description.trim(),
          command.priority,
          command.assignee,
          command.tags ? await saveUsedTags(db, project, command.tags) : null,
          command.publicTitle ?? null,
        ],
      );
      await moveCard(db, project, command);
      break;
    case "card.move":
      await moveCard(db, project, command);
      break;
    case "card.delete":
      await db.query(
        "UPDATE roadmap_entries SET card_id=NULL,version=version+1 WHERE project=$1 AND card_id=$2",
        [project, command.id],
      );
      await db.query("DELETE FROM board_cards WHERE project=$1 AND id=$2", [
        project,
        command.id,
      ]);
      break;
    case "column.create":
      await db.query(
        "INSERT INTO board_columns(project,title,color,position) SELECT $1,$2,$3,coalesce(max(position),0)+1 FROM board_columns WHERE project=$1",
        [project, command.title.trim(), command.color],
      );
      break;
    case "column.update":
    case "column.move":
    case "column.delete": {
      const { rows } = await db.query<{ id: string; position: number }>(
        "SELECT id,position FROM board_columns WHERE project=$1 ORDER BY position",
        [project],
      );
      const index = rows.findIndex((c) => c.id === command.id);
      if (index < 0) throw fail(404, "No se encontró la columna.");
      if (command.type === "column.update") {
        await db.query(
          "UPDATE board_columns SET title=$3,color=$4 WHERE project=$1 AND id=$2",
          [project, command.id, command.title.trim(), command.color],
        );
      } else if (command.type === "column.move") {
        const neighbor = rows[index + (command.direction === "left" ? -1 : 1)];
        if (!neighbor)
          throw fail(400, "La columna ya está en el extremo del tablero.");
        await db.query(
          "UPDATE board_columns SET position=CASE WHEN id=$2 THEN $4::int ELSE $5::int END WHERE project=$1 AND id IN ($2,$3)",
          [
            project,
            command.id,
            neighbor.id,
            neighbor.position,
            rows[index].position,
          ],
        );
      } else {
        if (rows.length === 1)
          throw fail(400, "El tablero necesita al menos una columna.");
        const cards = await db.query(
          "SELECT FROM board_cards WHERE project=$1 AND column_id=$2 LIMIT 1",
          [project, command.id],
        );
        if (cards.rowCount)
          throw fail(400, "Mueve las tarjetas antes de eliminar la columna.");
        await db.query("DELETE FROM board_columns WHERE project=$1 AND id=$2", [
          project,
          command.id,
        ]);
      }
      break;
    }
  }
}

export async function changeBoard(
  db: PoolClient,
  project: string,
  command: Change,
  requestsEnabled: boolean,
  actor: string,
  source: "board" | "codex" = "board",
): Promise<number> {
  const version = await db.query(
    "UPDATE projects SET board_version=board_version+1 WHERE key=$1 AND board_version=$2 RETURNING board_version",
    [project, command.version],
  );
  if (!version.rowCount)
    throw fail(
      409,
      "El tablero cambió. Revisa la versión actual antes de volver a guardar.",
    );
  await applyChange(db, project, command, requestsEnabled);
  await db.query(
    "INSERT INTO audit(project,admin,action,resource) VALUES($1,$2,$3,$4)",
    [
      project,
      actor,
      source + "." + command.type,
      "id" in command ? command.id : null,
    ],
  );
  return version.rows[0].board_version;
}

export function registerBoard(app: FastifyInstance) {
  const path = "/v1/admin/projects/:project/board";
  const schema = {
    security: [{ admin: [] }],
    params,
    response: { 200: board },
  };
  app.get(path, { schema }, async (r) =>
    transaction(async (db) => {
      const { project } = r.params as typeof params.static;
      const access = await projectAccess(r, project, false, db);
      if (!access.scope.kanban) throw fail(403, "Kanban deshabilitado.");
      return snapshot(
        db,
        project,
        access.scope.board_version,
        access.scope.codex_repository,
      );
    }),
  );
  app.post(
    path + "/changes",
    { schema: { ...schema, body: change } },
    async (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof params.static;
        const access = await projectAccess(r, project, true, db);
        if (!access.scope.kanban) throw fail(403, "Kanban deshabilitado.");
        const command = r.body as Change;
        const version = await changeBoard(
          db,
          project,
          command,
          access.requests,
          access.actor.id,
        );
        return snapshot(db, project, version, access.scope.codex_repository);
      }),
  );
}
