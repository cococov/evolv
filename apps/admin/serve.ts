import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";

export function registerPanel(app: FastifyInstance, localDemo = false) {
  app.get("/", { schema: { hide: true } }, async (_, reply) => {
    const html = await readFile("apps/admin/index.html", "utf8");
    return reply
      .type("text/html")
      .send(
        localDemo
          ? html.replace(
              "<head>",
              '<head><meta name="evolv-api" content="http://localhost:4099">',
            )
          : html,
      );
  });
  for (const [url, file, type] of [
    ["/app.js", "dist/admin.js", "application/javascript"],
    ["/app.css", "apps/admin/style.css", "text/css"],
  ]) {
    app.get(url, { schema: { hide: true } }, async (_, reply) =>
      reply.type(type).send(await readFile(file)),
    );
  }
}
