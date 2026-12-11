import type { FastifyInstance, FastifyRequest } from "fastify";
import type { PoolClient } from "pg";
import { Type as T } from "@sinclair/typebox";
import sharp from "sharp";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { visit } from "unist-util-visit";
import { key, uuid } from "../../packages/sdk/src/contracts.ts";
import { failure, projectAccess } from "./access.ts";
import { pool, transaction } from "./db.ts";
import type { Change } from "./board-contracts.ts";

const fields = ["description", "plan"] as const;
const markdown = unified().use(remarkParse).use(remarkGfm);
const prefix = "/evolv-image/";
const invalidReference = () =>
  failure(400, "Revisa las referencias a imágenes de la tarjeta.");

function references(text: string) {
  const ids = new Set<string>();
  if (!text.includes("![")) return [];
  let count = 0;
  const tree = markdown.parse(text);
  visit(tree, "definition", ({ url }) => {
    // Only inline image references are supported for private files.
    if (url.startsWith(prefix)) throw invalidReference();
  });
  visit(tree, "image", ({ url }) => {
    if (!url.startsWith(prefix)) return;
    const id = url.slice(prefix.length);
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))
      throw invalidReference();
    ids.add(id);
    count++;
  });
  if (text.split("](" + prefix).length - 1 !== count) throw invalidReference();
  return [...ids];
}

// The caller holds the project version lock. Use the final persisted text so a
// scope change that clears a plan also removes its images in this transaction.
export async function syncBoardImages(
  db: PoolClient,
  project: string,
  command: Change,
  author: string | null,
) {
  if ("publicTitle" in command && command.publicTitle?.includes(prefix))
    throw invalidReference();
  if (
    (command.type === "card.result" || command.type === "card.close") &&
    command.text.includes(prefix)
  )
    throw invalidReference();
  if (
    command.type !== "card.create" &&
    command.type !== "card.update" &&
    command.type !== "card.plan"
  )
    return;
  const creating = command.type === "card.create";
  const {
    rows: [card],
  } = await db.query<{ id: string; description: string; plan: string }>(
    `SELECT id,description,implementation_plan AS plan FROM board_cards
     WHERE project=$1 AND (id=$2 OR ($2 IS NULL AND number=(
       SELECT next_card_number-1 FROM projects WHERE key=$1)))`,
    [project, creating ? null : command.id],
  );
  for (const field of fields) {
    const ids = references(card[field]);
    if (ids.length) {
      const saved = await db.query(
        `UPDATE board_images SET card_id=$2, expires_at=NULL
         WHERE project=$1 AND field=$3 AND id=ANY($4::uuid[]) AND (
           (expires_at IS NULL AND card_id=$2) OR
           (expires_at>now() AND author=$5 AND card_id IS NOT DISTINCT FROM $6::uuid)
         )`,
        [project, card.id, field, ids, author, creating ? null : card.id],
      );
      if (saved.rowCount !== ids.length) throw invalidReference();
    }
    await db.query(
      `DELETE FROM board_images WHERE project=$1 AND card_id=$2 AND field=$3
       AND expires_at IS NULL AND NOT (id=ANY($4::uuid[]))`,
      [project, card.id, field, ids],
    );
  }
}

const media = ["image/png", "image/jpeg", "image/webp"];
async function decode(body: Buffer, type: string) {
  const invalid = () =>
    failure(
      400,
      "Usa una imagen PNG, JPEG o WebP válida de hasta 16 megapíxeles.",
    );
  // Only send raster input to the decoder. Re-encode to remove metadata and
  // trailing data before storing or serving anything from the admin origin.
  if (
    !Buffer.isBuffer(body) ||
    !(
      (type === "image/png" &&
        body.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") ||
      (type === "image/jpeg" &&
        body.subarray(0, 3).toString("hex") === "ffd8ff") ||
      (type === "image/webp" &&
        body.toString("latin1", 0, 4) === "RIFF" &&
        body.toString("latin1", 8, 12) === "WEBP")
    )
  )
    throw invalid();
  try {
    const image = sharp(body, {
      limitInputPixels: 16_000_000,
      failOn: "warning",
    });
    const metadata = await image.metadata();
    if (
      type !== "image/" + metadata.format ||
      metadata.width > 8192 ||
      metadata.height > 8192 ||
      (metadata.pages ?? 1) > 1
    )
      throw invalid();
    return await image
      .autoOrient()
      .webp({ quality: 90 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw invalid();
  }
}

const field = T.Union([T.Literal("description"), T.Literal("plan")]);
const uploadParams = T.Object({ project: key, field });
const readParams = T.Object({ project: key, field, id: uuid });
const card = { cardId: T.Optional(uuid) };
const uploadQuery = T.Object(
  { ...card, columnId: uuid },
  { additionalProperties: false },
);
const readQuery = T.Object(card, { additionalProperties: false });
const security = [{ admin: [] }];
async function authorizeUpload(r: FastifyRequest, db: PoolClient) {
  const { project, field } = r.params as typeof uploadParams.static;
  const { columnId, cardId } = r.query as typeof uploadQuery.static;
  const { actor, scope } = await projectAccess(r, project, true, db);
  if (!scope.kanban) throw failure(403, "Kanban deshabilitado.");
  const target = await db.query(
    `SELECT workflow_stage FROM board_columns WHERE project=$1 AND id=$2
      AND ($3::uuid IS NULL OR EXISTS(SELECT FROM board_cards WHERE project=$1 AND id=$3))`,
    [project, columnId, cardId ?? null],
  );
  if (!target.rowCount)
    throw failure(404, "No se encontró la tarjeta o columna.");
  if (field === "plan" && target.rows[0].workflow_stage !== "refinement")
    throw failure(
      400,
      "La tarjeta debe estar en Refinamiento para guardar el plan.",
    );
  return actor.id as string;
}

export async function purgeExpiredImages() {
  await pool.query(`DELETE FROM board_images i USING projects p
    WHERE i.project=p.key AND i.expires_at<=now()`);
}

export async function registerBoardImages(app: FastifyInstance) {
  const path = "/v1/admin/projects/:project/board/images/:field";
  app.addContentTypeParser(media, { parseAs: "buffer" }, (_r, body, done) =>
    done(null, body),
  );
  app.post(
    path,
    {
      onRequest: async (r) => {
        if (!media.includes(r.headers["content-type"] ?? ""))
          throw failure(415, "Unsupported image format");
      },
      bodyLimit: 5 * 1024 * 1024,
      schema: {
        security,
        params: uploadParams,
        querystring: uploadQuery,
        consumes: media,
        response: { 201: T.Object({ id: uuid }) },
      },
    },
    async (r, reply) => {
      const { project, field } = r.params as typeof uploadParams.static;
      const { cardId } = r.query as typeof uploadQuery.static;
      await transaction((db) => authorizeUpload(r, db));
      const { data, info } = await decode(
        r.body as Buffer,
        r.headers["content-type"] ?? "",
      );
      const image = await transaction(async (db) => {
        const author = await authorizeUpload(r, db);
        const {
          rows: [saved],
        } = await db.query(
          `INSERT INTO board_images(project,field,card_id,author,width,height,content)
         VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [
            project,
            field,
            cardId ?? null,
            author,
            info.width,
            info.height,
            data,
          ],
        );
        return saved;
      });
      return reply.code(201).send(image);
    },
  );
  app.get(
    path + "/:id",
    {
      schema: {
        security,
        params: readParams,
        querystring: readQuery,
        response: {
          200: {
            content: {
              "image/webp": { schema: T.String({ format: "binary" }) },
            },
          },
        },
      },
    },
    async (r, reply) => {
      const { project, field, id } = r.params as typeof readParams.static;
      const { cardId } = r.query as typeof readQuery.static;
      const content = await transaction(async (db) => {
        const { actor, scope } = await projectAccess(r, project, false, db);
        if (!scope.kanban) throw failure(403, "Kanban deshabilitado.");
        const {
          rows: [image],
        } = await db.query(
          `SELECT content FROM board_images WHERE project=$1 AND field=$2 AND id=$3
         AND card_id IS NOT DISTINCT FROM $4::uuid
         AND (expires_at IS NULL OR (expires_at>now() AND author=$5 AND $6))`,
          [
            project,
            field,
            id,
            cardId ?? null,
            actor.id,
            actor.owner || ["admin", "collaborator"].includes(scope.role),
          ],
        );
        if (!image) throw failure(404, "No se encontró la imagen.");
        return image.content as Buffer;
      });
      return reply
        .header("Cross-Origin-Resource-Policy", "same-origin")
        .type("image/webp")
        .send(content);
    },
  );

  const sweep = setInterval(
    async () => {
      try {
        await purgeExpiredImages();
      } catch {
        app.log.error("Unable to remove expired board images");
      }
    },
    60 * 60 * 1000,
  ).unref();
  app.addHook("onClose", async () => {
    clearInterval(sweep);
  });
}
