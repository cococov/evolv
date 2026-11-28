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
const { pool, hash, token, password } = await import("../apps/api/db.ts");
const { createApi } = await import("../apps/api/app.ts");
const integration = { alpha: token(), beta: token() };
const secret = token();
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
    headers: access ? { authorization: "Bearer " + access } : {},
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
  for (const file of (await readdir("db")).sort())
    await pool.query(await readFile("db/" + file, "utf8"));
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
  for (const login of ["owner", "reader"])
    await pool.query(
      "INSERT INTO admins(login,digest,owner) VALUES($1,$2,$3)",
      [login, password(secret), login === "owner"],
    );
  await pool.query(
    "INSERT INTO members SELECT 'alpha',id,'reader' FROM admins WHERE login='reader'",
  );
  app = await createApi();
  owner = (
    await req("POST", "/v1/admin/session", undefined, {
      login: "owner",
      password: secret,
    })
  ).json().accessToken;
  reader = (
    await req("POST", "/v1/admin/session", undefined, {
      login: "reader",
      password: secret,
    })
  ).json().accessToken;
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
