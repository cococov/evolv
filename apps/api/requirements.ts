import type { PoolClient } from "pg";
import { failure } from "./access.ts";
import type { Requirement, WorkflowStage } from "./board-contracts.ts";

// All mutations run under the board version lock, including the cycle check.
export async function replaceRequirements(
  db: PoolClient,
  project: string,
  card: string,
  entries: Requirement[],
) {
  const ids = entries.map((r) => r.id.toLowerCase());
  const keys = entries.map((r, i) => ids[i] + ":" + r.kind);
  if (ids.includes(card.toLowerCase()) || new Set(keys).size !== keys.length)
    throw failure(
      400,
      "No repitas requisitos ni vincules la tarjeta consigo misma.",
    );
  const valid = await db.query(
    "SELECT id FROM board_cards WHERE project=$1 AND id=ANY($2::uuid[])",
    [project, ids],
  );
  if (valid.rowCount !== new Set(ids).size)
    throw failure(400, "Requisito no disponible.");
  const cycle = await db.query(
    `WITH RECURSIVE ancestors(id) AS (
      SELECT unnest($2::uuid[])
      UNION
      SELECT r.required_id FROM card_requirements r JOIN ancestors a ON a.id=r.card_id
      WHERE r.project=$1
    ) SELECT FROM ancestors WHERE id=$3`,
    [project, ids, card],
  );
  if (cycle.rowCount) throw failure(400, "Los requisitos crearían un ciclo.");
  const removed = await db.query(
    `DELETE FROM card_requirements WHERE project=$1 AND card_id=$2
       AND (required_id,kind) NOT IN (SELECT * FROM unnest($3::uuid[],$4::text[]))`,
    [project, card, ids, entries.map((r) => r.kind)],
  );
  const inserted = await db.query(
    `INSERT INTO card_requirements(project,card_id,required_id,kind)
      SELECT $1,$2,id,kind FROM unnest($3::uuid[],$4::text[]) AS input(id,kind)
      ON CONFLICT DO NOTHING`,
    [project, card, ids, entries.map((r) => r.kind)],
  );
  if (removed.rowCount || inserted.rowCount)
    await db.query(
      "UPDATE board_cards SET deployed_revision=NULL WHERE project=$1 AND id=$2",
      [project, card],
    );
}

export async function checkDeletion(
  db: PoolClient,
  project: string,
  id: string,
) {
  const found = await db.query(
    "SELECT FROM card_requirements WHERE project=$1 AND required_id=$2 LIMIT 1",
    [project, id],
  );
  if (found.rowCount)
    throw failure(
      400,
      "Quita los vínculos de las tarjetas dependientes antes de eliminar este requisito.",
    );
}

// A reopened prerequisite must block the entire chain, including through an
// already completed card. Deployment-only edges never block development.
export async function checkRequirements(
  db: PoolClient,
  project: string,
  cardId: string | null,
  columnId: string | null,
  deployment = false,
) {
  const result = await db.query<{ kind: Requirement["kind"] }>(
    `SELECT r.kind FROM project_requirements($1) r
      JOIN board_cards b ON b.project=$1 AND b.id=r.card_id
      JOIN board_columns c ON (c.project,c.id)=(b.project,b.column_id)
      WHERE (b.id=$2 OR b.column_id=$3)
        AND c.workflow_stage IN ('in_progress','in_review','done')
        AND ($4 OR r.kind='development') AND r.pending LIMIT 1`,
    [project, cardId, columnId, deployment],
  );
  if (result.rows[0]?.kind === "deployment")
    throw failure(400, "Hay requisitos de despliegue sin publicar.");
  if (result.rowCount)
    throw failure(
      400,
      "Hay requisitos de desarrollo pendientes. Revisa los vínculos de la tarjeta.",
    );
}

export async function checkDeployment(
  db: PoolClient,
  project: string,
  card: { id: string; stage: WorkflowStage },
) {
  if (card.stage !== "in_review" && card.stage !== "done")
    throw failure(
      400,
      "Para publicar, la tarjeta debe estar en revisión o terminada.",
    );
  await checkRequirements(db, project, card.id, null, true);
}
