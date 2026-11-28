import Fastify from "fastify";
import { readFile, unlink } from "node:fs/promises";
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { exchangeSession } from "../../packages/server/src/index.ts";
import { demoPorts } from "./ports.ts";
const digest = (s: string) => createHash("sha256").update(s).digest();
export function demo(
  project: "alpha" | "beta",
  config: Record<string, string>,
) {
  const app = Fastify({ bodyLimit: 2048 });
  const ports = demoPorts(),
    port = ports[project],
    apiUrl = "http://localhost:" + ports.api;
  const sessions = new Map<
    string,
    {
      expires: number;
      subject: string;
      participant?: ReturnType<typeof exchangeSession>;
      validUntil: number;
    }
  >();
  const cookie = "evolv_" + project;
  const key = (header = "") =>
    header
      .split("; ")
      .find((x) => x.startsWith(cookie + "="))
      ?.slice(cookie.length + 1) ?? "";
  app.addHook("onRequest", async (r, reply) => {
    reply.header("Cache-Control", "no-store");
    if (r.method === "POST" && r.headers.origin !== "http://localhost:" + port)
      return reply.code(403).send({ message: "Origin denied" });
  });
  app.get("/", async (_, reply) =>
    reply
      .type("text/html")
      .send(
        (await readFile("apps/demo/index.html", "utf8")).replace(
          '<html lang="es">',
          '<html lang="es" data-project="' +
            project +
            '" data-api="' +
            apiUrl +
            '">',
        ),
      ),
  );
  app.get("/widget.js", async (_, reply) =>
    reply.type("application/javascript").send(await readFile("dist/widget.js")),
  );
  app.get("/demo.js", async (_, reply) =>
    reply
      .type("application/javascript")
      .send(await readFile("apps/demo/client.js")),
  );
  app.post("/login", async (r, reply) => {
    const input = (r.body as { proof?: unknown })?.proof;
    if (typeof input !== "string") return reply.code(400).send();
    const proof =
      project === "alpha"
        ? config.alphaPassword
        : await readFile(".local/beta-code", "utf8").catch(() => "");
    if (!proof || !timingSafeEqual(digest(input), digest(proof)))
      return reply.code(401).send();
    if (project === "beta") {
      try {
        await unlink(".local/beta-code");
      } catch {
        return reply.code(401).send();
      }
    }
    const id = randomBytes(32).toString("base64url");
    sessions.set(id, {
      subject: project === "alpha" ? "demo-member-1" : "demo-member-2",
      expires: Date.now() + 3600000,
      validUntil: 0,
    });
    return reply
      .header(
        "Set-Cookie",
        cookie + "=" + id + "; HttpOnly; SameSite=Strict; Path=/",
      )
      .code(204)
      .send();
  });
  app.post("/session", async (r, reply) => {
    const s = sessions.get(key(r.headers.cookie));
    if (!s || s.expires <= Date.now()) return reply.code(401).send();
    if (!s.participant || s.validUntil < Date.now()) {
      s.participant = exchangeSession(
        {
          apiUrl,
          projectKey: project,
          credential: config[project + "Credential"],
        },
        s.subject,
      ).catch((err) => {
        s.participant = undefined;
        throw err;
      });
      s.validUntil = Date.now() + 600000;
    }
    return s.participant;
  });
  app.post("/logout", async (r, reply) => {
    const id = key(r.headers.cookie);
    const s = sessions.get(id);
    sessions.delete(id);
    if (s?.participant)
      await fetch(apiUrl + "/v1/projects/" + project + "/session", {
        method: "DELETE",
        headers: {
          Authorization: "Bearer " + (await s.participant).accessToken,
        },
      });
    return reply
      .header(
        "Set-Cookie",
        cookie + "=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
      )
      .code(204)
      .send();
  });
  return app;
}
