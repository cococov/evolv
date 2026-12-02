import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { pool, token, hash } from "./db.ts";

const authPath = "/v1/admin/auth/discord";
export const discordId = /^[1-9][0-9]{16,19}$/;
const adminSessionSeconds = 7 * 24 * 60 * 60;
const opaque = /^[A-Za-z0-9_-]{43}$/;

function cookieName(kind: string) {
  return (
    (process.env.ADMIN_ORIGIN?.startsWith("https://") ? "__Host-" : "") +
    "evolv_" +
    kind
  );
}

function cookie(kind: string, value: string, age: number) {
  const secure = process.env.ADMIN_ORIGIN?.startsWith("https://")
    ? "; Secure"
    : "";
  return (
    cookieName(kind) +
    "=" +
    value +
    "; Path=/; HttpOnly; SameSite=" +
    (kind === "discord" ? "Lax" : "Strict") +
    "; Max-Age=" +
    age +
    secure
  );
}

function readCookie(r: FastifyRequest, kind: string) {
  const prefix = cookieName(kind) + "=";
  const values = (r.headers.cookie ?? "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.startsWith(prefix));
  const value = values.length === 1 ? values[0].slice(prefix.length) : "";
  return opaque.test(value) ? value : "";
}

export const adminSessionDigest = (r: FastifyRequest) =>
  hash(readCookie(r, "admin"));

export function registerDiscord(
  app: FastifyInstance,
  discordFetch: typeof fetch,
) {
  const origin = process.env.ADMIN_ORIGIN!;
  const callback = origin + authPath + "/callback";
  const clientId = process.env.DISCORD_CLIENT_ID ?? "";
  const options = {
    schema: { hide: true },
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
  };
  app.get(authPath, options, async (_, reply) => {
    if (!discordId.test(clientId))
      return reply.redirect(origin + "/?login=unavailable");
    const state = token(),
      verifier = token();
    await pool.query("DELETE FROM admin_oauth_states WHERE expires <= now()");
    await pool.query(
      "INSERT INTO admin_oauth_states VALUES ($1,$2,now()+interval '10 minutes')",
      [hash(state), hash(verifier)],
    );
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callback,
      scope: "identify",
      response_type: "code",
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    return reply
      .header("Set-Cookie", cookie("discord", verifier, 600))
      .redirect("https://discord.com/oauth2/authorize?" + params);
  });
  app.get(authPath + "/callback", options, async (r, reply) => {
    reply.header("Referrer-Policy", "no-referrer");
    const { state, code } = r.query as Record<string, unknown>;
    const verifier = readCookie(r, "discord");
    const denied = origin + "/?login=denied";
    if (!verifier || typeof state !== "string" || !opaque.test(state))
      return reply.redirect(denied);
    const attempt = await pool.query(
      "DELETE FROM admin_oauth_states WHERE state_hash=$1 AND verifier_hash=$2 AND expires>now()",
      [hash(state), hash(verifier)],
    );
    if (!attempt.rowCount) return reply.redirect(denied);
    const clearState = cookie("discord", "", 0);
    reply.header("Set-Cookie", clearState);
    if (
      !discordId.test(clientId) ||
      typeof code !== "string" ||
      !code ||
      code.length > 2048
    )
      return reply.redirect(denied);
    let id: unknown;
    try {
      const res = await discordFetch("https://discord.com/api/oauth2/token", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        body: new URLSearchParams({
          client_id: clientId,
          grant_type: "authorization_code",
          code,
          redirect_uri: callback,
          code_verifier: verifier,
        }),
      });
      if (!res.ok)
        return reply.redirect(
          res.status === 400 ? denied : origin + "/?login=unavailable",
        );
      const auth = await res.json();
      if (
        typeof auth.access_token !== "string" ||
        !auth.access_token ||
        auth.token_type?.toLowerCase() !== "bearer"
      )
        return reply.redirect(denied);
      const profile = await discordFetch(
        "https://discord.com/api/v10/users/@me",
        {
          headers: { Authorization: "Bearer " + auth.access_token },
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!profile.ok) return reply.redirect(origin + "/?login=unavailable");
      id = (await profile.json()).id;
    } catch {
      return reply.redirect(origin + "/?login=unavailable");
    }
    if (typeof id !== "string" || !discordId.test(id))
      return reply.redirect(denied);
    const session = token();
    const inserted = await pool.query(
      "INSERT INTO admin_sessions (digest,admin,expires,discord_id) SELECT $1,id,now()+$3 * interval '1 second',discord_id FROM admins WHERE discord_id=$2",
      [hash(session), id, adminSessionSeconds],
    );
    if (!inserted.rowCount) return reply.redirect(denied);
    return reply
      .header("Set-Cookie", cookie("admin", session, adminSessionSeconds))
      .redirect(origin + "/");
  });
  app.delete(
    "/v1/admin/session",
    {
      schema: {
        security: [{ admin: [] }],
        response: { 204: { type: "null" } },
      },
    },
    async (r, reply) => {
      await pool.query("DELETE FROM admin_sessions WHERE digest=$1", [
        adminSessionDigest(r),
      ]);
      return reply
        .header("Set-Cookie", cookie("admin", "", 0))
        .code(204)
        .send();
    },
  );
}
