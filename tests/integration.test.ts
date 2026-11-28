import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { FastifyInstance, HTTPMethods } from "fastify";
process.loadEnvFile(".local/runtime.env");
const schema = "test_" + randomUUID().replaceAll("-", "");
const original = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const url = new URL(process.env.DATABASE_URL!);
url.searchParams.set("options", "-c search_path=" + schema);
process.env.DATABASE_URL = url.href;
const { pool, hash, token } = await import("../apps/api/db.ts");
const { createApi } = await import("../apps/api/app.ts");
const integration = { alpha: token(), beta: token() };
const ownerId = "100000000000000001",
  readerId = "100000000000000002";
process.env.ADMIN_ORIGIN = "https://panel.example.org";
process.env.DISCORD_CLIENT_ID = "100000000000000003";
const challenges = new Map<string, string>();
const profiles = new Map<string, string>();
async function discordFetch(
  url: Parameters<typeof fetch>[0],
  init?: RequestInit,
) {
  if (url === "https://discord.com/api/oauth2/token") {
    const body = init?.body as URLSearchParams;
    const code = body.get("code") ?? "";
    const digest = Buffer.from(
      hash(body.get("code_verifier") ?? ""),
      "hex",
    ).toString("base64url");
    assert.equal(body.get("grant_type"), "authorization_code");
    assert.equal(body.get("client_id"), process.env.DISCORD_CLIENT_ID);
    assert.equal(
      body.get("redirect_uri"),
      process.env.ADMIN_ORIGIN + "/v1/admin/auth/discord/callback",
    );
    if (!code || challenges.get(code) !== digest)
      return new Response(null, { status: 400 });
    challenges.delete(code);
    return Response.json({ access_token: code, token_type: "Bearer" });
  }
  assert.equal(url, "https://discord.com/api/v10/users/@me");
  const access =
    new Headers(init?.headers).get("authorization")?.slice(7) ?? "";
  return Response.json({ id: profiles.get(access) });
}
async function begin(id: string) {
  const start = await app.inject({
    method: "GET",
    url: "/v1/admin/auth/discord",
  });
  const login = new URL(start.headers.location!);
  assert.equal(login.origin, "https://discord.com");
  assert.equal(login.searchParams.get("scope"), "identify");
  assert.equal(login.searchParams.get("code_challenge_method"), "S256");
  const code = token();
  challenges.set(code, login.searchParams.get("code_challenge")!);
  profiles.set(code, id);
  const state = login.searchParams.get("state")!;
  const flow = start.cookies.find((c) => c.name === "__Host-evolv_discord")!;
  assert.ok(flow.httpOnly && flow.secure && flow.sameSite === "Lax");
  return {
    url:
      "/v1/admin/auth/discord/callback?" + new URLSearchParams({ state, code }),
    cookie: flow.name + "=" + flow.value,
    state,
  };
}
async function finish(flow: Awaited<ReturnType<typeof begin>>) {
  return app.inject({
    method: "GET",
    url: flow.url,
    headers: { cookie: flow.cookie },
  });
}
async function login(id: string) {
  const response = await finish(await begin(id));
  assert.equal(response.headers.location, process.env.ADMIN_ORIGIN + "/");
  const cookie = response.cookies.find((c) => c.name === "__Host-evolv_admin")!;
  assert.ok(cookie.httpOnly && cookie.secure && cookie.sameSite === "Strict");
  return cookie.value;
}
let app: FastifyInstance, owner: string, reader: string;
function req(
  method: HTTPMethods,
  url: string,
  access?: string,
  payload?: object,
) {
  return app.inject({
    method,
    url,
    headers: url.startsWith("/v1/admin/")
      ? {
          origin: process.env.ADMIN_ORIGIN,
          ...(access ? { cookie: "__Host-evolv_admin=" + access } : {}),
        }
      : access
        ? { authorization: "Bearer " + access }
        : {},
    payload,
  });
}
async function session(p: "alpha" | "beta", sub: string) {
  const r = await req(
    "POST",
    "/v1/projects/" + p + "/session",
    integration[p],
    { subject: sub },
  );
  assert.equal(r.statusCode, 200);
  return r.json().accessToken as string;
}
before(async () => {
  await original.query("CREATE SCHEMA " + schema);
  for (const file of (await readdir("db")).sort()) {
    if (file === "003.sql") {
      // Simulate an installation with a password owner and an active legacy session.
      await pool.query(
        "INSERT INTO admins(login,digest,owner) VALUES ('owner','retired',true)",
      );
      await pool.query(
        "INSERT INTO admin_sessions SELECT $1,id,now()+interval '1 hour' FROM admins WHERE owner",
        [hash("retired")],
      );
    }
    await pool.query(await readFile("db/" + file, "utf8"));
  }
  assert.equal(
    (await pool.query("SELECT count(*)::int AS total FROM admin_sessions"))
      .rows[0].total,
    0,
  );
  for (const p of ["alpha", "beta"] as const) {
    await pool.query("INSERT INTO projects(key,name,origin) VALUES($1,$1,$2)", [
      p,
      "http://localhost:4101",
    ]);
    await pool.query(
      "INSERT INTO integrations VALUES($1,$2,'accounts',false)",
      [hash(integration[p]), p],
    );
  }
  for (const [login, id] of [
    ["owner", ownerId],
    ["reader", readerId],
  ])
    await pool.query(
      "INSERT INTO admins(login,discord_id,owner) VALUES($1,$2,$3) ON CONFLICT(login) DO UPDATE SET discord_id=EXCLUDED.discord_id",
      [login, id, login === "owner"],
    );
  await pool.query(
    "INSERT INTO members SELECT 'alpha',id,'reader' FROM admins WHERE login='reader'",
  );
  app = await createApi(false, discordFetch);
  owner = await login(ownerId);
  reader = await login(readerId);
});
after(async () => {
  await app?.close();
  await pool.end();
  await original.query("DROP SCHEMA " + schema + " CASCADE");
  await original.end();
});
test("Two isolated projects: submission, private review, moderation and concurrent votes", async () => {
  const a = await session("alpha", "account-a"),
    same = await session("alpha", "account-a"),
    other = await session("alpha", "account-c"),
    b = await session("beta", "account-b");
  for (const [p, who] of [
    ["alpha", a],
    ["beta", b],
  ]) {
    const base = "/v1/projects/" + p + "/requests";
    const body = {
      title: "Exportar una vista",
      description: "Conservar los filtros.",
      clientId: randomUUID(),
    };
    const send = await req("POST", base, who, body);
    assert.equal(send.statusCode, 201);
    const { id } = send.json();
    assert.equal((await req("POST", base, who, body)).json().id, id);
    assert.equal(
      (await req("POST", base, who, { ...body, title: "Otra" })).statusCode,
      409,
    );
    assert.equal(
      (
        await req("POST", base, who, {
          ...body,
          role: "owner",
          userId: "other",
          projectId: "beta",
        })
      ).statusCode,
      400,
    );
    assert.equal(
      (await req("GET", base + "/" + id, who)).json().moderation,
      "pending",
    );
    assert.equal(
      (await req("PUT", base + "/" + id + "/vote", who)).statusCode,
      404,
    );
    if (p === "alpha") {
      assert.equal((await req("GET", base + "/" + id, other)).statusCode, 404);
      assert.equal((await req("GET", base, other)).json().length, 0);
    }
    const mod = "/v1/admin/projects/" + p + "/requests/" + id + "/moderation";
    assert.ok(
      [403, 404].includes(
        (await req("PUT", mod, reader, { moderation: "approved" })).statusCode,
      ),
    );
    assert.equal(
      (await req("PUT", mod, owner, { moderation: "approved" })).statusCode,
      204,
    );
    assert.equal(
      (await req("PUT", mod, owner, { moderation: "rejected" })).statusCode,
      409,
    );
    const votes = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        req(
          "PUT",
          base + "/" + id + "/vote",
          p === "alpha" && i % 2 ? same : who,
        ),
      ),
    );
    assert.ok(votes.every((v) => v.statusCode === 204));
    const row = (await req("GET", base + "/" + id, who)).json();
    assert.equal(row.votes, 1);
    assert.equal(row.voted, true);
    assert.ok(!("author" in row));
    assert.equal(
      (
        await req("GET", "/v1/admin/projects/" + p + "/requests", owner)
      ).json()[0].votes,
      1,
    );
    assert.equal(
      (await req("GET", base + "/" + id, p === "alpha" ? b : a)).statusCode,
      401,
    );
    const foreign = p === "alpha" ? "beta" : "alpha";
    assert.equal(
      (
        await req(
          "GET",
          "/v1/projects/" + foreign + "/requests/" + id,
          p === "alpha" ? b : a,
        )
      ).statusCode,
      404,
    );
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await req("DELETE", base + "/" + id + "/vote", who)).statusCode,
        204,
      );
    assert.equal((await req("GET", base + "/" + id, who)).json().votes, 0);
  }
  assert.deepEqual(
    (await req("GET", "/v1/admin/projects", reader))
      .json()
      .map((x: any) => x.key),
    ["alpha"],
  );
  assert.equal(
    (await req("GET", "/v1/admin/projects/beta/requests", reader)).statusCode,
    404,
  );
});
test("Session authorities, origin, module gates, expiry and revocation", async () => {
  const a = await session("alpha", "account-d");
  const base = "/v1/projects/alpha";
  assert.equal((await req("GET", "/v1/admin/projects", a)).statusCode, 401);
  assert.equal((await req("GET", base + "/requests", owner)).statusCode, 401);
  assert.equal(
    (await req("GET", base + "/requests", integration.alpha)).statusCode,
    401,
  );
  assert.equal(
    (await req("POST", base + "/session", integration.beta, { subject: "x" }))
      .statusCode,
    401,
  );
  assert.equal(
    (
      await app.inject({
        method: "GET",
        url: base + "/config",
        headers: { origin: "https://example.org" },
      })
    ).statusCode,
    403,
  );
  await pool.query(
    "UPDATE projects SET voting=false, public_read=true WHERE key='alpha'",
  );
  assert.equal((await req("GET", base + "/requests")).statusCode, 200);
  assert.equal(
    (await req("PUT", base + "/requests/" + randomUUID() + "/vote", a))
      .statusCode,
    403,
  );
  await pool.query("UPDATE projects SET requests=false WHERE key='alpha'");
  assert.equal((await req("GET", base + "/requests", a)).statusCode, 403);
  await pool.query("UPDATE projects SET requests=true WHERE key='alpha'");
  await req("DELETE", base + "/session", a);
  assert.equal((await req("GET", base + "/requests", a)).statusCode, 401);
  const expired = await session("alpha", "account-e");
  await pool.query(
    "UPDATE participant_sessions SET expires=now() WHERE digest=$1",
    [hash(expired)],
  );
  assert.equal((await req("GET", base + "/requests", expired)).statusCode, 401);
  const live = await session("alpha", "account-e");
  await pool.query("UPDATE integrations SET revoked=true WHERE digest=$1", [
    hash(integration.alpha),
  ]);
  assert.equal((await req("GET", base + "/requests", live)).statusCode, 401);
});
test("Owner provisions a project; generated credential exchanges only for that project", async () => {
  const body = {
    key: "gamma",
    name: "Demo Gamma",
    origin: "https://example.org",
  };
  assert.equal(
    (await req("POST", "/v1/admin/projects", reader, body)).statusCode,
    403,
  );
  const r = await req("POST", "/v1/admin/projects", owner, body);
  assert.equal(r.statusCode, 201);
  assert.equal(
    (
      await req("POST", "/v1/projects/gamma/session", r.json().credential, {
        subject: "member",
      })
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await req("POST", "/v1/projects/beta/session", r.json().credential, {
        subject: "member",
      })
    ).statusCode,
    401,
  );
});

test("Discord requires a live browser-bound attempt and a linked admin, and revokes logged-out sessions", async () => {
  const flow = await begin(ownerId);
  const other = await begin(readerId);
  const mismatch = await finish({ ...flow, cookie: other.cookie });
  assert.equal(
    mismatch.headers.location,
    process.env.ADMIN_ORIGIN + "/?login=denied",
  );
  const allowed = await finish(flow);
  const access = allowed.cookies.find(
    (c) => c.name === "__Host-evolv_admin",
  )!.value;
  assert.equal(
    (await finish(flow)).headers.location,
    process.env.ADMIN_ORIGIN + "/?login=denied",
  );
  await pool.query(
    "UPDATE admin_oauth_states SET expires=now() WHERE state_hash=$1",
    [hash(other.state)],
  );
  assert.equal(
    (await finish(other)).headers.location,
    process.env.ADMIN_ORIGIN + "/?login=denied",
  );
  const unlinked = await finish(await begin("100000000000000099"));
  assert.equal(
    unlinked.headers.location,
    process.env.ADMIN_ORIGIN + "/?login=denied",
  );
  assert.ok(!unlinked.cookies.some((c) => c.name === "__Host-evolv_admin"));
  for (const origin of [undefined, "https://different.example.org"]) {
    const r = await app.inject({
      method: "DELETE",
      url: "/v1/admin/session",
      headers: {
        cookie: "__Host-evolv_admin=" + access,
        ...(origin ? { origin } : {}),
      },
    });
    assert.equal(r.statusCode, 403);
  }
  assert.equal((await req("GET", "/v1/admin/session", access)).statusCode, 204);
  assert.equal(
    (await req("DELETE", "/v1/admin/session", access)).statusCode,
    204,
  );
  assert.equal((await req("GET", "/v1/admin/session", access)).statusCode, 401);
  assert.equal(
    (
      await req("POST", "/v1/admin/session", undefined, {
        login: "owner",
        password: "unused",
      })
    ).statusCode,
    404,
  );
});
