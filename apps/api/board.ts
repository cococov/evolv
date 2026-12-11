import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { params } from "../../packages/sdk/src/contracts.ts";
import { registerBoardImages, syncBoardImages } from "./board-images.ts";
import { transaction } from "./db.ts";
import {
  board,
  boardQuery,
  change,
  moveError,
  type Board,
  type Change,
  type WorkflowStage,
} from "./board-contracts.ts";

import { failure as fail, projectAccess } from "./access.ts";
import {
  checkDeletion,
  checkRequirements,
  replaceRequirements,
} from "./requirements.ts";
import { listTags, saveUsedTags } from "./tags.ts";
async function snapshot(
  db: PoolClient,
  project: string,
  version: number,
  codexRepository: string | null,
  actor: string,
): Promise<Board> {
  const {
    rows: [settings],
  } = await db.query("SELECT board_column_limit FROM projects WHERE key=$1", [
    project,
  ]);
  const columns = await db.query(
    "SELECT id,title,color,workflow_stage AS stage FROM board_columns WHERE project=$1 ORDER BY position",
    [project],
  );
  const cards = await db.query(
    `SELECT id,number,column_id AS "columnId",title,description,priority,assignee,tags,coalesce(public_title,'') AS "publicTitle",request_id AS "requestId",
      implementation_plan AS plan,implementation_result AS result,plan_approved AS "planApproved",
      deployed_revision AS "deployedRevision",coalesce(edges.requirements,'[]') AS requirements
    FROM board_cards LEFT JOIN (
      SELECT card_id,json_agg(json_build_object('id',required_id,'kind',kind,'pending',pending)
        ORDER BY required_id,kind) AS requirements
      FROM project_requirements($1) GROUP BY card_id
    ) edges ON edges.card_id=board_cards.id
    WHERE project=$1 ORDER BY column_id,position`,
    [project],
  );
  const members = await db.query(
    `SELECT a.id,a.login AS name FROM members m JOIN admins a ON a.id=m.admin WHERE m.project=$1 ORDER BY a.login,a.id`,
    [project],
  );
  return {
    version,
    columnLimit: settings.board_column_limit,
    ...(codexRepository ? { codexRepository } : {}),
    columns: columns.rows,
    cards: cards.rows,
    currentMemberId: members.rows.some((member) => member.id === actor)
      ? actor
      : null,
    members: members.rows,
    tags: await listTags(db, project),
  };
}
function conflict(
  code: "BOARD_VERSION_CONFLICT" | "REQUEST_ALREADY_LINKED",
  message: string,
) {
  return Object.assign(fail(409, message), { boardConflict: code });
}

async function approvedSource(
  db: PoolClient,
  project: string,
  enabled: boolean,
  id: string,
) {
  if (!enabled) throw fail(403, "Las solicitudes están deshabilitadas.");
  const source = await db.query(
    "SELECT FROM requests WHERE project=$1 AND id=$2 AND moderation='approved' AND duplicate_of IS NULL FOR SHARE",
    [project, id],
  );
  if (!source.rowCount)
    throw fail(404, "No se encontró la solicitud aprobada.");
}

async function moveCard(
  db: PoolClient,
  project: string,
  target: { id: string; columnId: string; beforeId: string | null },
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
type BoardSource = "board" | "codex";
const scopeChanged =
  "(title,description,tags) IS DISTINCT FROM ($3::text,$4::text,coalesce($7,tags))";

async function updateWorkflowOnMove(
  db: PoolClient,
  project: string,
  card: WorkflowCard | null,
  target: WorkflowStage,
  source: BoardSource,
  manual?: { actor: string; confirmed?: boolean },
) {
  const managed = await db.query(
    "SELECT FROM board_columns WHERE project=$1 AND workflow_stage='refinement'",
    [project],
  );
  if (!managed.rowCount) return;
  async function warnOrAudit(
    reason: "without_plan" | "without_review",
    message: string,
  ) {
    if (!card || !manual) throw fail(400, message);
    if (!manual.confirmed)
      throw Object.assign(fail(400, message), { workflowWarning: reason });
    await db.query(
      "INSERT INTO audit(project,admin,action,resource) VALUES($1,$2,$3,$4)",
      [project, manual.actor, "board.workflow." + reason, card.id],
    );
  }
  if (target === "in_progress") {
    if (source === "codex")
      throw fail(403, "Aprueba el plan desde el tablero antes de empezar.");
    if (!card?.plan)
      return warnOrAudit(
        "without_plan",
        "La tarjeta necesita un plan antes de pasar a En curso.",
      );
    await db.query(
      "UPDATE board_cards SET plan_approved=true,implementation_result='' WHERE project=$1 AND id=$2",
      [project, card.id],
    );
  } else if (target === "done") {
    if (source === "codex")
      throw fail(
        403,
        "Termina la tarjeta desde el tablero después de revisarla.",
      );
    if (card?.stage !== "in_review")
      return warnOrAudit(
        "without_review",
        "Revisa el resultado antes de terminar la tarjeta.",
      );
  } else if (target === "in_review") {
    if (source === "codex")
      throw fail(
        403,
        "Registra el resultado para enviar la tarjeta a revisión.",
      );
  } else if (card) {
    await db.query(
      "UPDATE board_cards SET plan_approved=false WHERE project=$1 AND id=$2",
      [project, card.id],
    );
  }
}

type WorkflowCard = {
  id: string;
  columnId: string;
  stage: WorkflowStage;
  plan: string;
  planApproved: boolean;
};

async function loadWorkflowCard(db: PoolClient, project: string, id: string) {
  const {
    rows: [card],
  } = await db.query<WorkflowCard>(
    `SELECT b.id,b.column_id AS "columnId",c.workflow_stage AS stage,
      b.implementation_plan AS plan,b.plan_approved AS "planApproved"
    FROM board_cards b JOIN board_columns c ON (b.project,b.column_id)=(c.project,c.id)
    WHERE b.project=$1 AND b.id=$2`,
    [project, id],
  );
  if (!card) throw fail(404, "No se encontró la tarjeta.");
  return card;
}

async function saveWorkflowText(
  db: PoolClient,
  project: string,
  card: WorkflowCard,
  command: { type: "card.plan" | "card.result"; text: string },
) {
  const text = command.text.trim();
  if (command.type === "card.plan") {
    if (card.stage !== "refinement")
      throw fail(
        400,
        "La tarjeta debe estar en Refinamiento para guardar el plan.",
      );
    await writePlan(db, project, card.id, text);
    return;
  }
  if (card.stage !== "in_progress" || !card.planApproved)
    throw fail(400, "La tarjeta debe estar En curso con un plan aprobado.");
  const {
    rows: [review],
  } = await db.query<{ id: string }>(
    "SELECT id FROM board_columns WHERE project=$1 AND workflow_stage='in_review'",
    [project],
  );
  if (!review) throw fail(400, "Configura una columna para revisión.");
  await db.query(
    "UPDATE board_cards SET implementation_result=$3 WHERE project=$1 AND id=$2",
    [project, card.id, text],
  );
  await moveCard(db, project, {
    id: card.id,
    columnId: review.id,
    beforeId: null,
  });
}

async function writePlan(
  db: PoolClient,
  project: string,
  id: string,
  plan: string,
) {
  await db.query(
    "UPDATE board_cards SET implementation_plan=$3,plan_approved=false,implementation_result='' WHERE project=$1 AND id=$2",
    [project, id, plan],
  );
}

async function applyChange(
  db: PoolClient,
  project: string,
  command: Change,
  requestsEnabled: boolean,
  source: BoardSource,
  actor: string,
) {
  let target: WorkflowStage = null;
  if ("columnId" in command) {
    const column = await db.query<{ workflow_stage: WorkflowStage }>(
      "SELECT workflow_stage FROM board_columns WHERE project=$1 AND id=$2",
      [project, command.columnId],
    );
    if (!column.rowCount) throw fail(404, "No se encontró la columna.");
    target = column.rows[0].workflow_stage;
  }
  if (
    "plan" in command &&
    command.plan !== undefined &&
    target !== "refinement"
  )
    throw fail(
      400,
      "La tarjeta debe estar en Refinamiento para guardar el plan.",
    );
  if ("assignee" in command && command.assignee !== null) {
    const member = await db.query(
      "SELECT FROM members WHERE project=$1 AND admin=$2 FOR KEY SHARE",
      [project, command.assignee],
    );
    if (!member.rowCount)
      throw fail(400, "El responsable debe pertenecer al proyecto.");
  }
  if (
    (command.type === "column.create" || command.type === "column.update") &&
    command.stage
  ) {
    const used = await db.query(
      "SELECT FROM board_columns WHERE project=$1 AND workflow_stage=$2 AND id IS DISTINCT FROM $3::uuid",
      [
        project,
        command.stage,
        command.type === "column.update" ? command.id : null,
      ],
    );
    if (used.rowCount) throw fail(400, "Ya hay una columna para esta etapa.");
  }
  switch (command.type) {
    case "card.create": {
      await updateWorkflowOnMove(db, project, null, target, source);
      if (command.requestId) {
        await approvedSource(db, project, requestsEnabled, command.requestId);
        const linked = await db.query(
          "SELECT FROM board_cards WHERE project=$1 AND request_id=$2",
          [project, command.requestId],
        );
        if (linked.rowCount)
          throw conflict(
            "REQUEST_ALREADY_LINKED",
            "La solicitud ya tiene una tarjeta.",
          );
      }
      const {
        rows: [sequence],
      } = await db.query(
        "UPDATE projects SET next_card_number=next_card_number+1 WHERE key=$1 RETURNING next_card_number-1 AS number",
        [project],
      );
      const {
        rows: [created],
      } = await db.query(
        `INSERT INTO board_cards(project,id,number,column_id,position,title,description,priority,assignee,request_id,tags,public_title,implementation_plan)
        SELECT $1,gen_random_uuid(),$3,$2,coalesce(max(position),0)+1,$4,$5,$6,$7,$8,$9,$10,$11 FROM board_cards WHERE project=$1 AND column_id=$2 RETURNING id`,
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
          command.plan?.trim() ?? "",
        ],
      );
      if (command.requirements?.length) {
        await replaceRequirements(
          db,
          project,
          created.id,
          command.requirements,
        );
        await checkRequirements(db, project, created.id, null);
      }
      break;
    }
    case "card.update": {
      const before = await loadWorkflowCard(db, project, command.id);
      await db.query(
        `UPDATE board_cards SET title=$3,description=$4,priority=$5,assignee=$6,
         tags=coalesce($7,tags),public_title=CASE WHEN $8::text IS NULL THEN public_title ELSE nullif(trim($8),'') END,
         implementation_plan=CASE WHEN ${scopeChanged} THEN '' ELSE implementation_plan END,
         implementation_result=CASE WHEN ${scopeChanged} THEN '' ELSE implementation_result END,
         plan_approved=plan_approved AND NOT (${scopeChanged})
         WHERE project=$1 AND id=$2`,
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
      if (command.requirements)
        await replaceRequirements(
          db,
          project,
          command.id,
          command.requirements,
        );
      if (before.columnId !== command.columnId)
        await updateWorkflowOnMove(
          db,
          project,
          await loadWorkflowCard(db, project, command.id),
          target,
          source,
          { actor, confirmed: command.confirmWorkflow },
        );
      await moveCard(db, project, command);
      if (command.plan !== undefined)
        await writePlan(db, project, command.id, command.plan.trim());
      break;
    }
    case "card.move": {
      const card = await loadWorkflowCard(db, project, command.id);
      if (card.columnId !== command.columnId)
        await updateWorkflowOnMove(db, project, card, target, source, {
          actor,
          confirmed: command.confirmWorkflow,
        });
      await moveCard(db, project, command);
      break;
    }
    case "card.plan":
    case "card.result":
      await saveWorkflowText(
        db,
        project,
        await loadWorkflowCard(db, project, command.id),
        { type: command.type, text: command.text },
      );
      break;
    case "card.close": {
      const card = await loadWorkflowCard(db, project, command.id);
      if (card.stage !== "in_review" || !card.planApproved)
        throw fail(
          400,
          "La tarjeta debe estar en revisión con el plan aprobado.",
        );
      const {
        rows: [done],
      } = await db.query<{ id: string }>(
        "SELECT id FROM board_columns WHERE project=$1 AND workflow_stage='done'",
        [project],
      );
      if (!done)
        throw fail(400, "Configura una columna para terminar la tarjeta.");
      const saved = await db.query(
        "UPDATE board_cards SET implementation_result=implementation_result || E'\\n\\n' || $3 WHERE project=$1 AND id=$2 AND implementation_result<>''",
        [project, card.id, command.text.trim()],
      );
      if (!saved.rowCount)
        throw fail(400, "Registra el resultado antes del cierre.");
      await moveCard(db, project, {
        id: card.id,
        columnId: done.id,
        beforeId: null,
      });
      break;
    }
    case "card.delete":
      await checkDeletion(db, project, command.id);
      await loadWorkflowCard(db, project, command.id);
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
        "INSERT INTO board_columns(project,title,color,position,workflow_stage) SELECT $1,$2,$3,coalesce(max(position),0)+1,$4 FROM board_columns WHERE project=$1",
        [project, command.title.trim(), command.color, command.stage ?? null],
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
          "UPDATE board_columns SET title=$3,color=$4,workflow_stage=CASE WHEN $5 THEN $6 ELSE workflow_stage END WHERE project=$1 AND id=$2",
          [
            project,
            command.id,
            command.title.trim(),
            command.color,
            command.stage !== undefined,
            command.stage ?? null,
          ],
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
  // Inspect the final state inside the transaction, even for workflow shortcuts.
  if (
    ["card.update", "card.move", "card.close", "card.result"].includes(
      command.type,
    ) &&
    "id" in command
  )
    await checkRequirements(db, project, command.id, null);
  if (command.type === "column.update" && command.stage !== undefined)
    await checkRequirements(db, project, null, command.id);
}

export async function changeBoard(
  db: PoolClient,
  project: string,
  command: Change,
  requestsEnabled: boolean,
  actor: string,
  source: BoardSource = "board",
): Promise<number> {
  if (command.type === "card.create" && command.assignee === undefined) {
    const member = await db.query(
      "SELECT FROM members WHERE project=$1 AND admin=$2 FOR KEY SHARE",
      [project, actor],
    );
    command = { ...command, assignee: member.rowCount ? actor : null };
  }
  const version = await db.query(
    "UPDATE projects SET board_version=board_version+1 WHERE key=$1 AND board_version=$2 RETURNING board_version",
    [project, command.version],
  );
  if (!version.rowCount)
    throw conflict(
      "BOARD_VERSION_CONFLICT",
      "El tablero cambió. Revisa la versión actual antes de volver a guardar.",
    );
  await applyChange(db, project, command, requestsEnabled, source, actor);
  await db.query(
    "INSERT INTO audit(project,admin,action,resource) VALUES($1,$2,$3,$4)",
    [
      project,
      actor,
      source + "." + command.type,
      "id" in command ? command.id : null,
    ],
  );
  await syncBoardImages(db, project, command, source === "board" ? actor : null);
  return version.rows[0].board_version;
}

export function registerBoard(app: FastifyInstance) {
  app.register(registerBoardImages);
  const path = "/v1/admin/projects/:project/board";
  const schema = {
    security: [{ admin: [] }],
    params,
    response: { 200: board },
  };
  const read = { ...schema, querystring: boardQuery };
  app.get(path, { schema: read }, async (r) =>
    transaction(async (db) => {
      const { project } = r.params as typeof params.static;
      const access = await projectAccess(r, project, false, db);
      if (!access.scope.kanban) throw fail(403, "Kanban deshabilitado.");
      const { requestId } = r.query as typeof boardQuery.static;
      if (requestId)
        await approvedSource(db, project, access.requests, requestId);
      return snapshot(
        db,
        project,
        access.scope.board_version,
        access.scope.codex_repository,
        access.actor.id,
      );
    }),
  );
  app.post(
    path + "/changes",
    {
      schema: {
        ...schema,
        body: change,
        response: { ...schema.response, 400: moveError },
      },
    },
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
        return snapshot(
          db,
          project,
          version,
          access.scope.codex_repository,
          access.actor.id,
        );
      }),
  );
}
