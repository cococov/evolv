import type { FastifyInstance, FastifyRequest } from "fastify";
import type { PoolClient } from "pg";
import { Type as T } from "@sinclair/typebox";
import { key, uuid } from "../../packages/sdk/src/contracts.ts";
import { bearer, failure, projectAccess } from "./access.ts";
import { changeBoard } from "./board.ts";
import { checkDeployment } from "./requirements.ts";
import {
  requirementKind,
  workflowStage,
  workflowText,
} from "./board-contracts.ts";
import { hash, token, transaction } from "./db.ts";

const strict = { additionalProperties: false };
const projectParams = T.Object({ project: key }, strict);
const number = T.Integer({ minimum: 1, maximum: 2147483647 });
const cardParams = T.Object({ project: key, number }, strict);
const credentialParams = T.Object({ project: key, id: uuid }, strict);
const version = T.Integer({ minimum: 0, maximum: 2147483647 });
const priority = T.Union([
  T.Literal("low"),
  T.Literal("medium"),
  T.Literal("high"),
]);
const relation = T.Object({
  number,
  kind: requirementKind,
  pending: T.Boolean(),
});
const deployment = T.Object(
  {
    version,
    revision: T.String({ pattern: "^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$" }),
  },
  strict,
);
const cardSummary = T.Object({
  requirements: T.Array(relation),
  dependents: T.Array(relation),
  deployedRevision: T.Union([T.String(), T.Null()]),
  number,
  title: T.String(),
  columnId: uuid,
  priority,
});
const cardDetail = T.Composite([
  cardSummary,
  T.Object({
    description: T.String(),
    tags: T.Array(T.String()),
    stage: workflowStage,
    plan: T.String(),
    result: T.String(),
    planApproved: T.Boolean(),
    managed: T.Boolean(),
  }),
]);
const cardResult = T.Object({ version, card: cardDetail });
const boardResult = T.Object({
  version,
  columns: T.Array(
    T.Object({ id: uuid, title: T.String(), stage: workflowStage }),
  ),
  cards: T.Array(cardSummary),
});
const cardInput = {
  title: T.String({ minLength: 1, maxLength: 120, pattern: "\\S" }),
  description: T.String({ maxLength: 3000 }),
  priority,
};
const create = T.Object({ version, columnId: uuid, ...cardInput }, strict);
const move = T.Object(
  { version, columnId: uuid, beforeNumber: T.Optional(number) },
  strict,
);
const workflowNote = T.Object({ version, text: workflowText }, strict);
const label = T.String({ minLength: 1, maxLength: 80, pattern: "\\S" });
const issue = T.Object({ name: label, canWrite: T.Boolean() }, strict);
const credential = T.Object({
  id: uuid,
  name: label,
  canWrite: T.Boolean(),
  created: T.String(),
});
const configuration = T.Object(
  {
    repository: T.Union([T.String({ maxLength: 300 }), T.Null()]),
  },
  strict,
);
const adminSecurity = [{ admin: [] }];
const codexSecurity = [{ codex: [] }];
const summaryFields =
  'number,title,column_id AS "columnId",priority,deployed_revision AS "deployedRevision"';

export type CodexCredential = typeof credential.static;

async function manage(
  r: FastifyRequest,
  db: PoolClient,
  project: string,
  write: boolean,
) {
  const access = await projectAccess(r, project, write, db);
  if (!access.manage)
    throw failure(403, "Se requiere administración del proyecto.");
  return access.actor.id as string;
}

async function authorize(
  r: FastifyRequest,
  db: PoolClient,
  project: string,
  write: boolean,
) {
  // Authenticate again after locking so a concurrent revocation takes effect.
  const digest = bearer(r);
  const result = await db.query<{
    board_version: number;
    next_card_number: number;
    kanban: boolean;
    requests: boolean;
  }>(
    `SELECT board_version,next_card_number,kanban,requests
     FROM projects WHERE key=$1 AND EXISTS (
       SELECT FROM codex_credentials WHERE project=$1 AND digest=$2
     ) FOR ${write ? "UPDATE" : "SHARE"}`,
    [project, digest],
  );
  const scope = result.rows[0];
  if (!scope) throw failure(401, "Se requiere una credencial de Codex válida.");
  const credential = await db.query<{ issuer: string; can_write: boolean }>(
    `SELECT c.issuer,c.can_write
     FROM codex_credentials c JOIN admins a ON a.id=c.issuer
     WHERE c.project=$1 AND c.digest=$2 AND (
       a.owner OR EXISTS (
         SELECT FROM members m WHERE m.project=c.project AND m.admin=c.issuer AND m.role='admin'
       )
     )`,
    [project, digest],
  );
  const access = credential.rows[0];
  if (!access)
    throw failure(401, "Se requiere una credencial de Codex válida.");
  if (!scope.kanban) throw failure(403, "Kanban deshabilitado.");
  if (write && !access.can_write)
    throw failure(403, "La credencial es de solo lectura.");
  return { ...scope, issuer: access.issuer };
}

async function codexRelations(
  db: PoolClient,
  project: string,
  number?: number,
) {
  type Edge = typeof relation.static;
  type Links = { requirements: Edge[]; dependents: Edge[] };
  const byNumber = new Map<number, Links>();
  function links(n: number): Links {
    const found = byNumber.get(n);
    if (found) return found;
    const entry: Links = { requirements: [], dependents: [] };
    byNumber.set(n, entry);
    return entry;
  }
  const { rows } = await db.query<Edge & { dependent: number }>(
    `SELECT b.number AS dependent,p.number,r.kind,r.pending FROM project_requirements($1) r
      JOIN board_cards b ON b.project=$1 AND b.id=r.card_id
      JOIN board_cards p ON p.project=$1 AND p.id=r.required_id
      WHERE $2::integer IS NULL OR b.number=$2 OR p.number=$2
      ORDER BY b.number,p.number,r.kind`,
    [project, number ?? null],
  );
  for (const { number, dependent, kind, pending } of rows) {
    links(dependent).requirements.push({ number, kind, pending });
    links(number).dependents.push({ number: dependent, kind, pending });
  }
  return links;
}

async function loadCard(db: PoolClient, project: string, number: number) {
  const {
    rows: [card],
  } = await db.query<typeof cardDetail.static & { id: string }>(
    `SELECT id,${summaryFields},description,tags,implementation_plan AS plan,
      implementation_result AS result,plan_approved AS "planApproved",
      (SELECT c.workflow_stage FROM board_columns c WHERE (c.project,c.id)=(b.project,b.column_id)) AS stage,
      EXISTS (SELECT FROM board_columns c WHERE c.project=b.project AND c.workflow_stage='refinement') AS managed
      FROM board_cards b WHERE project=$1 AND number=$2`,
    [project, number],
  );
  if (!card) throw failure(404, "No se encontró la tarjeta.");
  return { ...card, ...(await codexRelations(db, project, number))(number) };
}

function gitRemote(value: string) {
  if (/\s|[?#%\\]/.test(value)) return false;
  if (/^git@[a-z0-9.-]+:[a-z0-9_./-]+$/i.test(value)) return true;
  if (!/^(https|ssh):\/\//.test(value)) return false;
  const url = URL.parse(value);
  return (
    url &&
    url.pathname.length > 1 &&
    !url.password &&
    (url.protocol === "https:" ? !url.username : url.username === "git")
  );
}

export function registerCodex(app: FastifyInstance) {
  const adminPath = "/v1/admin/projects/:project/codex-credentials";
  const repositoryPath = "/v1/admin/projects/:project/codex-repository";
  const base = "/v1/codex/projects/:project";
  app.get(
    repositoryPath,
    {
      schema: {
        security: adminSecurity,
        params: projectParams,
        response: { 200: configuration },
      },
    },
    (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof projectParams.static;
        const access = await projectAccess(r, project, false, db);
        if (!access.manage)
          throw failure(403, "Se requiere administración del proyecto.");
        return { repository: access.scope.codex_repository };
      }),
  );
  app.put(
    repositoryPath,
    {
      schema: {
        security: adminSecurity,
        params: projectParams,
        body: configuration,
        response: { 200: configuration },
      },
    },
    (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof projectParams.static;
        const { repository } = r.body as typeof configuration.static;
        if (repository !== null && !gitRemote(repository))
          throw failure(400, "Usa una URL Git HTTPS o SSH sin credenciales.");
        const actor = await manage(r, db, project, true);
        const updated = await db.query(
          "UPDATE projects SET codex_repository=$2 WHERE key=$1 AND codex_repository IS DISTINCT FROM $2",
          [project, repository],
        );
        if (updated.rowCount)
          await db.query(
            "INSERT INTO audit(project,admin,action) VALUES($1,$2,'codex.repository.update')",
            [project, actor],
          );
        return { repository };
      }),
  );
  app.get(
    adminPath,
    {
      schema: {
        security: adminSecurity,
        params: projectParams,
        response: { 200: T.Array(credential) },
      },
    },
    (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof projectParams.static;
        await manage(r, db, project, false);
        return (
          await db.query(
            'SELECT id,name,can_write AS "canWrite",created::text FROM codex_credentials WHERE project=$1 ORDER BY created,id',
            [project],
          )
        ).rows;
      }),
  );
  app.post(
    adminPath,
    {
      schema: {
        security: adminSecurity,
        params: projectParams,
        body: issue,
        response: {
          201: T.Composite([credential, T.Object({ credential: T.String() })]),
        },
      },
    },
    async (r, reply) => {
      const { project } = r.params as typeof projectParams.static;
      const { name, canWrite } = r.body as typeof issue.static;
      const created = await transaction(async (db) => {
        const actor = await manage(r, db, project, true);
        const secret = token();
        const {
          rows: [entry],
        } = await db.query(
          `INSERT INTO codex_credentials(project,issuer,digest,name,can_write) VALUES($1,$2,$3,$4,$5)
         RETURNING id,name,can_write AS "canWrite",created::text`,
          [project, actor, hash(secret), name.trim(), canWrite],
        );
        await db.query(
          "INSERT INTO audit(project,admin,action,resource) VALUES($1,$2,'codex.credential.issue',$3)",
          [project, actor, entry.id],
        );
        return { ...entry, credential: secret };
      });
      return reply.code(201).send(created);
    },
  );
  app.delete(
    adminPath + "/:id",
    {
      schema: {
        security: adminSecurity,
        params: credentialParams,
        response: { 204: T.Null() },
      },
    },
    async (r, reply) => {
      const { project, id } = r.params as typeof credentialParams.static;
      await transaction(async (db) => {
        const actor = await manage(r, db, project, true);
        const deleted = await db.query(
          "DELETE FROM codex_credentials WHERE project=$1 AND id=$2",
          [project, id],
        );
        if (deleted.rowCount)
          await db.query(
            "INSERT INTO audit(project,admin,action,resource) VALUES($1,$2,'codex.credential.revoke',$3)",
            [project, actor, id],
          );
      });
      return reply.code(204).send();
    },
  );

  app.get(
    base + "/board",
    {
      schema: {
        security: codexSecurity,
        params: projectParams,
        response: { 200: boardResult },
      },
    },
    (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof projectParams.static;
        const scope = await authorize(r, db, project, false);
        const columns = await db.query(
          "SELECT id,title,workflow_stage AS stage FROM board_columns WHERE project=$1 ORDER BY position",
          [project],
        );
        const cards = await db.query(
          `SELECT ${summaryFields} FROM board_cards WHERE project=$1 ORDER BY column_id,position`,
          [project],
        );
        const links = await codexRelations(db, project);
        return {
          version: scope.board_version,
          columns: columns.rows,
          cards: cards.rows.map((card) => ({ ...card, ...links(card.number) })),
        };
      }),
  );
  app.get(
    base + "/cards/:number",
    {
      schema: {
        security: codexSecurity,
        params: cardParams,
        response: { 200: cardResult },
      },
    },
    (r) =>
      transaction(async (db) => {
        const { project, number } = r.params as typeof cardParams.static;
        const scope = await authorize(r, db, project, false);
        return {
          version: scope.board_version,
          card: await loadCard(db, project, number),
        };
      }),
  );
  app.post(
    base + "/cards",
    {
      schema: {
        security: codexSecurity,
        params: projectParams,
        body: create,
        response: { 201: cardResult },
      },
    },
    async (r, reply) => {
      const { project } = r.params as typeof projectParams.static;
      const input = r.body as typeof create.static;
      const result = await transaction(async (db) => {
        const scope = await authorize(r, db, project, true);
        const version = await changeBoard(
          db,
          project,
          { ...input, type: "card.create", assignee: null },
          scope.requests,
          scope.issuer,
          "codex",
        );
        return {
          version,
          card: await loadCard(db, project, scope.next_card_number),
        };
      });
      return reply.code(201).send(result);
    },
  );
  app.post(
    base + "/cards/:number/move",
    {
      schema: {
        security: codexSecurity,
        params: cardParams,
        body: move,
        response: { 200: cardResult },
      },
    },
    (r) =>
      transaction(async (db) => {
        const { project, number } = r.params as typeof cardParams.static;
        const { version, columnId, beforeNumber } =
          r.body as typeof move.static;
        const scope = await authorize(r, db, project, true);
        const { id } = await loadCard(db, project, number);
        const beforeId =
          beforeNumber === undefined
            ? null
            : (await loadCard(db, project, beforeNumber)).id;
        const updated = await changeBoard(
          db,
          project,
          { type: "card.move", version, id, columnId, beforeId },
          scope.requests,
          scope.issuer,
          "codex",
        );
        return { version: updated, card: await loadCard(db, project, number) };
      }),
  );
  app.get(
    base + "/cards/:number/deploy-check",
    {
      schema: {
        security: codexSecurity,
        params: cardParams,
        response: { 200: T.Object({ version }) },
      },
    },
    (r) =>
      transaction(async (db) => {
        const { project, number } = r.params as typeof cardParams.static;
        const scope = await authorize(r, db, project, false);
        await checkDeployment(db, project, await loadCard(db, project, number));
        return { version: scope.board_version };
      }),
  );
  app.post(
    base + "/cards/:number/deployed",
    {
      schema: {
        security: codexSecurity,
        params: cardParams,
        body: deployment,
        response: { 200: deployment },
      },
    },
    (r) =>
      transaction(async (db) => {
        const { project, number } = r.params as typeof cardParams.static;
        const { version, revision } = r.body as typeof deployment.static;
        const scope = await authorize(r, db, project, true);
        if (version !== scope.board_version)
          throw failure(
            409,
            "El tablero cambió. Comprueba el despliegue antes de confirmar.",
          );
        const card = await loadCard(db, project, number);
        await checkDeployment(db, project, card);
        await db.query(
          "UPDATE board_cards SET deployed_revision=$3 WHERE project=$1 AND id=$2",
          [project, card.id, revision],
        );
        await db.query(
          "UPDATE projects SET board_version=board_version+1 WHERE key=$1",
          [project],
        );
        await db.query(
          "INSERT INTO audit(project,admin,action,resource) VALUES($1,$2,'codex.card.deployed',$3)",
          [project, scope.issuer, card.id],
        );
        return { version: version + 1, revision };
      }),
  );
  for (const note of ["plan", "result", "close"] as const) {
    app.post(
      base + "/cards/:number/" + note,
      {
        schema: {
          security: codexSecurity,
          params: cardParams,
          body: workflowNote,
          response: { 200: cardResult },
        },
      },
      (r) =>
        transaction(async (db) => {
          const { project, number } = r.params as typeof cardParams.static;
          const { version, text } = r.body as typeof workflowNote.static;
          const scope = await authorize(r, db, project, true);
          const { id } = await loadCard(db, project, number);
          const newVersion = await changeBoard(
            db,
            project,
            {
              type: `card.${note}`,
              id,
              version,
              text,
            },
            scope.requests,
            scope.issuer,
            "codex",
          );
          return {
            version: newVersion,
            card: await loadCard(db, project, number),
          };
        }),
    );
  }
}
