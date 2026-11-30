import { Type as T, type Static } from "@sinclair/typebox";
import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { params, tagName, uuid } from "../../packages/sdk/src/contracts.ts";
import { projectAccess } from "./access.ts";
import { transaction } from "./db.ts";

export const tagColor = T.Union([
  T.Literal("slate"),
  T.Literal("amber"),
  T.Literal("violet"),
  T.Literal("green"),
  T.Literal("blue"),
  T.Literal("red"),
]);
const projectTag = T.Object({ id: uuid, name: tagName, color: tagColor });
export const tagCatalog = T.Array(projectTag);
export type ProjectTag = Static<typeof projectTag>;

export async function listTags(db: PoolClient, project: string) {
  const { rows } = await db.query<ProjectTag>(
    "SELECT id,name,color FROM project_tags WHERE project=$1 ORDER BY lower(name),id",
    [project],
  );
  return rows;
}

export async function saveUsedTags(
  db: PoolClient,
  project: string,
  names: string[],
) {
  if (!names.length) return [];
  const values = names.map((name) => name.trim());
  await db.query(
    `INSERT INTO project_tags(project,name)
     SELECT $1,name FROM unnest($2::text[]) AS input(name)
     ON CONFLICT (project,lower(name)) DO NOTHING`,
    [project, values],
  );
  const { rows } = await db.query<{ name: string }>(
    `SELECT t.name FROM unnest($2::text[]) WITH ORDINALITY AS input(name,position)
     JOIN project_tags t ON t.project=$1 AND lower(t.name)=lower(input.name)
     GROUP BY t.name ORDER BY min(input.position)`,
    [project, values],
  );
  return rows.map((row) => row.name);
}

export function registerTags(app: FastifyInstance) {
  app.get(
    "/v1/admin/projects/:project/tags",
    {
      schema: {
        security: [{ admin: [] }],
        params,
        response: { 200: tagCatalog },
      },
    },
    (r) =>
      transaction(async (db) => {
        const { project } = r.params as typeof params.static;
        await projectAccess(r, project, false, db);
        return listTags(db, project);
      }),
  );
}
