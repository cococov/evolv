import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";

export function registerPanel(app: FastifyInstance) {
  app.get("/", { schema: { hide: true } }, async (_, reply) => {
    const html = await readFile("apps/admin/index.html", "utf8");
    return reply.type("text/html").send(html);
  });
  for (const [url, file, type] of [
    ["/favicon.svg", "apps/admin/favicon.svg", "image/svg+xml"],
    ["/app.js", "dist/admin.js", "application/javascript"],
    ["/app.css", "apps/admin/style.css", "text/css"],
  ]) {
    app.get(url, { schema: { hide: true } }, async (_, reply) =>
      reply.type(type).send(await readFile(file)),
    );
  }
}
