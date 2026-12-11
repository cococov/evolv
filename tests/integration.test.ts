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
  remoteAddress?: string,
) {
  return app.inject({
    method,
    remoteAddress,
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
    if (file === "008.sql") {
      await pool.query(`
        INSERT INTO projects(key,name,origin) VALUES ('legacy','Demo Legacy','https://legacy.example.org');
        INSERT INTO board_cards(project,number,column_id,position,title,priority,tags)
          SELECT project,1,id,1,'Tarjeta previa','low',ARRAY['Historial','Feature']
          FROM board_columns WHERE project='legacy' AND position=0;
        INSERT INTO requests(project,client_id,title,description,tags)
          VALUES ('legacy',gen_random_uuid(),'Solicitud previa','Etiquetas anteriores',ARRAY['Solicitud']);
      `);
    }
    if (file === "009.sql") {
      await pool.query(`
        INSERT INTO identities(project,source,subject) VALUES ('legacy','demo','legacy-voter');
        INSERT INTO requests(project,client_id,title,description,moderation,duplicate_of)
          SELECT project,gen_random_uuid(),'Duplicado previo','Ya tiene un voto','approved',id FROM requests
          WHERE project='legacy' AND title='Solicitud previa';
        INSERT INTO votes(project,request,identity)
          SELECT r.project,r.id,i.id FROM requests r JOIN identities i USING(project)
          WHERE r.project='legacy' AND r.title='Duplicado previo';
      `);
    }
    if (file === "012.sql") {
      await pool.query(`
        UPDATE board_columns SET
          title=CASE title WHEN 'Pendiente' THEN 'Backlog' WHEN 'Hecho' THEN 'Terminado' ELSE title END,
          position=position+CASE WHEN position=0 THEN 0 ELSE 1 END
        WHERE project='legacy';
        INSERT INTO board_columns(project,position,title,color) VALUES
          ('legacy',1,'Refinamiento','blue'), ('legacy',5,'Descartado','rose');
        WITH request AS (
          INSERT INTO requests(project,client_id,title,description,moderation)
            VALUES ('legacy',gen_random_uuid(),'Descartada antes de migrar','Idea anterior','approved')
            RETURNING id
        )
        UPDATE board_cards b SET request_id=request.id,column_id=c.id
          FROM request,board_columns c WHERE b.project='legacy' AND b.number=1
            AND c.project=b.project AND c.title='Descartado';
        UPDATE projects SET next_card_number=2 WHERE key='legacy';
      `);
    }
    await pool.query(await readFile("db/" + file, "utf8"));
  }
  const migratedRequests = await pool.query(
    "SELECT title,r.duplicate_of FROM requests r WHERE project='legacy' AND title IN ('Solicitud previa','Duplicado previo') ORDER BY title",
  );
  assert.equal(migratedRequests.rows[0].title, "Duplicado previo");
  assert.equal(migratedRequests.rows[0].duplicate_of, null);
  assert.ok(migratedRequests.rows[1].duplicate_of);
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
      204,
    );
    assert.equal(
      (await req("GET", base + "/" + id, who)).json().moderation,
      "rejected",
    );
    assert.equal(
      (await req("PUT", mod, owner, { moderation: "pending" })).statusCode,
      204,
    );
    assert.equal(
      (await req("PUT", mod, owner, { moderation: "approved" })).statusCode,
      204,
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
test("Concurrent drafts distinguish a stale version from an existing request link", async () => {
  const project = "drafts";
  const path = "/v1/admin/projects/" + project + "/board";
  const read = (url: string, access = owner) =>
    req("GET", url, access, undefined, "192.0.2.106");
  await pool.query(
    "INSERT INTO projects(key,name,origin) VALUES ($1,'Demo Drafts','https://drafts.example.org')",
    [project],
  );
  const {
    rows: [source],
  } = await pool.query(
    "INSERT INTO requests(project,client_id,title,description,moderation) VALUES ($1,gen_random_uuid(),'Vista','Nueva vista','approved') RETURNING id",
    [project],
  );
  const query = "?requestId=" + source.id;
  const board = (await read(path + query)).json();
  assert.equal((await read(path + query, reader)).statusCode, 404);
  assert.equal(
    (await read("/v1/admin/projects/alpha/board" + query)).statusCode,
    404,
  );
  const create = (version: number) =>
    req(
      "POST",
      path + "/changes",
      owner,
      {
        version,
        type: "card.create",
        title: "Nueva vista",
        description: "Detalle",
        priority: "medium",
        columnId: board.columns[0].id,
        assignee: null,
        requestId: source.id,
      },
      "192.0.2.106",
    );
  const pair = await Promise.all([
    create(board.version),
    create(board.version),
  ]);
  assert.deepEqual(pair.map((r) => r.statusCode).sort(), [200, 409]);
  assert.equal(
    pair.find((r) => r.statusCode === 409)!.json().code,
    "BOARD_VERSION_CONFLICT",
  );
  const latest = (await read(path + query)).json();
  assert.equal(latest.version, board.version + 1);
  assert.equal(latest.cards.length, 1);
  assert.equal(latest.cards[0].requestId, source.id);
  // Reopening an indirect dependency changes the pending flag but leaves
  // the immediate prerequisite in the same column. Never retry automatically.
  const { createCard } = await import("../apps/admin/create-card.ts");
  const snapshot = (pending: boolean) => ({
    ...latest,
    version: pending ? latest.version + 1 : latest.version,
    cards: [
      {
        ...latest.cards[0],
        requirements: [{ id: source.id, kind: "development", pending }],
      },
    ],
  });
  const attempts: string[] = [];
  await assert.rejects(
    createCard(
      {
        type: "card.create",
        columnId: board.columns[0].id,
        title: "Vista dependiente",
        description: "",
        priority: "medium",
        assignee: null,
        requirements: [{ id: latest.cards[0].id, kind: "development" }],
      },
      snapshot(false),
      path,
      async (_path, method = "GET") => {
        attempts.push(method);
        if (method === "GET") return snapshot(true);
        throw Object.assign(Error("conflict"), {
          status: 409,
          code: "BOARD_VERSION_CONFLICT",
        });
      },
      () => {},
    ),
    /Cambiaron los requisitos/,
  );
  assert.deepEqual(attempts, ["POST", "GET"]);
  const duplicate = await create(latest.version);
  assert.equal(duplicate.statusCode, 409);
  assert.equal(duplicate.json().code, "REQUEST_ALREADY_LINKED");
  assert.deepEqual((await read(path)).json(), latest);
  await pool.query(
    "UPDATE requests SET moderation='rejected' WHERE project=$1 AND id=$2",
    [project, source.id],
  );
  assert.equal((await read(path + query)).statusCode, 404);
  assert.equal((await create(latest.version)).statusCode, 404);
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

test("Card creation uses the project member acting directly or through Codex", async () => {
  type Board = import("../apps/api/board-contracts.ts").Board;
  const project = "demo-assignment";
  const path = "/v1/admin/projects/" + project;
  const request = (
    method: HTTPMethods,
    url: string,
    actor: string,
    body?: object,
  ) => req(method, url, actor, body, "192.0.2.44");
  await pool.query(
    "INSERT INTO projects(key,name,origin) VALUES($1,'Demo Atlas','https://atlas.example.org')",
    [project],
  );
  const read = async (): Promise<Board> =>
    (await request("GET", path + "/board", owner)).json();
  let board = await read();
  const fields = {
    columnId: board.columns[0].id,
    description: "Revisar el catálogo",
    priority: "medium",
  };
  const create = (title: string, extras: object = {}, actor = owner) =>
    request("POST", path + "/board/changes", actor, {
      type: "card.create",
      ...fields,
      title,
      version: board.version,
      ...extras,
    });
  const saved = async (title: string, extras?: object, actor?: string) => {
    const response = await create(title, extras, actor);
    assert.equal(response.statusCode, 200, response.body);
    board = response.json();
    return board.cards.find((c) => c.title === title)!.assignee;
  };
  assert.equal(board.currentMemberId, null);
  assert.equal(await saved("Sin membresía"), null);
  const alpha = (
    await request("GET", "/v1/admin/projects/alpha/board", reader)
  ).json() as Board;
  const other = alpha.currentMemberId!;
  assert.ok(other);
  assert.equal(
    (await create("Miembro de otro proyecto", { assignee: other })).statusCode,
    400,
  );

  await pool.query(
    "INSERT INTO members SELECT $1,id,CASE WHEN owner THEN 'admin' ELSE 'collaborator' END FROM admins WHERE discord_id IN ($2,$3)",
    [project, ownerId, readerId],
  );
  board = await read();
  const creator = board.currentMemberId;
  assert.ok(creator);
  assert.notEqual(creator, other);
  assert.equal(await saved("Directa"), creator);
  assert.equal(await saved("Elección manual", { assignee: other }), other);
  assert.equal(await saved("Sin asignar", { assignee: null }), null);
  const {
    rows: [source],
  } = await pool.query(
    "INSERT INTO requests(project,client_id,title,description,moderation) VALUES($1,gen_random_uuid(),'Idea','Aprobada','approved') RETURNING id",
    [project],
  );
  assert.equal(
    await saved("Conversión", { requestId: source.id }, reader),
    other,
  );
  assert.equal(board.currentMemberId, other);

  const issued = await request("POST", path + "/codex-credentials", owner, {
    name: "Demo Atlas",
    canWrite: true,
  });
  assert.equal(issued.statusCode, 201, issued.body);
  const codex = await request(
    "POST",
    "/v1/codex/projects/" + project + "/cards",
    issued.json().credential,
    {
      ...fields,
      title: "Desde Codex",
      version: board.version,
    },
  );
  assert.equal(codex.statusCode, 201, codex.body);
  assert.doesNotMatch(codex.body, /assignee|currentMemberId/);
  board = await read();
  assert.equal(
    board.cards.find((c) => c.title === "Desde Codex")!.assignee,
    creator,
  );
  assert.equal(
    board.cards.find((c) => c.title === "Sin membresía")!.assignee,
    null,
  );
  await pool.query("DELETE FROM members WHERE project=$1 AND admin=$2", [
    project,
    other,
  ]);
  assert.equal(
    (await create("Versión obsoleta", { assignee: other })).statusCode,
    409,
  );
  board = await read();
  assert.equal(
    (await create("Miembro retirado", { assignee: other })).statusCode,
    400,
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
  const {
    rows: [clock],
  } = await pool.query("SELECT clock_timestamp() AS start");
  const allowed = await finish(flow);
  const cookie = allowed.cookies.find((c) => c.name === "__Host-evolv_admin")!;
  const access = cookie.value;
  assert.equal(cookie.maxAge, 7 * 24 * 60 * 60);
  const {
    rows: [session],
  } = await pool.query(
    "SELECT expires BETWEEN $2::timestamptz + interval '168 hours' AND clock_timestamp() + interval '168 hours' AS full_week FROM admin_sessions WHERE digest=$1",
    [hash(access), clock.start],
  );
  assert.equal(session.full_week, true);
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

test("Project Kanban persists ordered cards, validates membership and rejects stale changes", async () => {
  const path = "/v1/admin/projects/alpha/board";
  const otherPath = "/v1/admin/projects/beta/board";
  const read = async () =>
    (
      await req("GET", path, reader)
    ).json() as import("../apps/api/board-contracts.ts").Board;
  let board = await read();
  const post = (command: object, access = owner) =>
    req("POST", path + "/changes", access, {
      version: board.version,
      ...command,
    });
  const save = async (command: object) => {
    const res = await post(command);
    assert.equal(res.statusCode, 200, res.body);
    board = res.json();
  };
  assert.deepEqual(
    board.columns.map((c) => c.title),
    ["Pendiente", "En curso", "En revisión", "Hecho"],
  );
  assert.equal((await req("GET", otherPath, reader)).statusCode, 404);
  assert.equal((await req("GET", path, integration.alpha)).statusCode, 401);
  assert.equal((await req("GET", "/v1/projects/alpha/board")).statusCode, 403);
  assert.deepEqual(Object.keys(board.members[0]).sort(), ["id", "name"]);
  const [pending, active] = board.columns;
  const foreign = (await req("GET", otherPath, owner)).json().columns[0].id;
  const card = {
    type: "card.create",
    columnId: pending.id,
    title: "Una vista nueva",
    description: "Reunir las colecciones.",
    priority: "high",
    assignee: board.members[0].id,
  };
  assert.equal((await post(card, reader)).statusCode, 403);
  assert.equal((await post({ ...card, columnId: foreign })).statusCode, 404);
  assert.equal(
    (await post({ ...card, assignee: randomUUID() })).statusCode,
    400,
  );
  assert.equal((await post({ ...card, title: "  " })).statusCode, 400);
  assert.equal(
    (await post({ ...card, requestId: randomUUID() })).statusCode,
    404,
  );
  assert.equal((await read()).version, board.version);
  const concurrent = await Promise.all([post(card), post(card)]);
  assert.deepEqual(concurrent.map((r) => r.statusCode).sort(), [200, 409]);
  board = await read();
  const first = board.cards[0];
  assert.equal(first.number, 1);
  assert.equal(first.assignee, board.members[0].id);
  const approved = (
    await pool.query(
      "INSERT INTO requests(project,client_id,title,description,moderation) VALUES('alpha',gen_random_uuid(),'Solicitud del tablero','Conservar su vínculo.','approved') RETURNING id",
    )
  ).rows[0];
  await save({ ...card, title: "Segunda", requestId: approved.id });
  assert.equal(
    (await post({ ...card, requestId: approved.id })).statusCode,
    409,
  );
  const second = board.cards[1];
  await save({
    type: "card.move",
    id: second.id,
    columnId: pending.id,
    beforeId: first.id,
  });
  assert.deepEqual(
    board.cards.map((c) => c.id),
    [second.id, first.id],
  );
  await save({
    ...card,
    type: "card.update",
    id: second.id,
    title: "Editada",
    columnId: active.id,
    beforeId: null,
  });
  assert.equal(
    board.cards.find((c) => c.id === second.id)?.columnId,
    active.id,
  );
  assert.equal(
    (
      await post({
        type: "card.move",
        id: second.id,
        columnId: active.id,
        beforeId: first.id,
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (await post({ type: "column.delete", id: pending.id })).statusCode,
    400,
  );
  await save({ type: "column.create", title: "Pruebas", color: "blue" });
  const added = board.columns.at(-1)!;
  await save({
    type: "column.update",
    id: added.id,
    title: "Validación",
    color: "rose",
  });
  await save({ type: "column.move", id: added.id, direction: "left" });
  assert.equal(board.columns.at(-2)?.title, "Validación");
  assert.equal(board.currentMemberId, null);
  assert.deepEqual(await read(), {
    ...board,
    currentMemberId: board.members[0].id,
  });
  assert.deepEqual((await req("GET", otherPath, owner)).json().cards, []);
  await save({ type: "card.delete", id: second.id });
  await save({ type: "column.delete", id: added.id });
  assert.equal((await read()).cards.length, 1);
  assert.equal(
    (await req("GET", "/v1/admin/projects/alpha/requests", reader))
      .json()
      .find((r: { id: string }) => r.id === approved.id).moderation,
    "approved",
  );
});

test("Private feedback becomes selected public copy, votes, a private task and an explicitly published milestone", async (t) => {
  const project = "delta",
    staff = "/v1/admin/projects/" + project,
    publicPath = "/v1/projects/" + project;
  const created = await req("POST", "/v1/admin/projects", owner, {
    key: project,
    name: "Demo Delta",
    origin: "https://delta.example.org",
  });
  assert.equal(created.statusCode, 201);
  const credential = created.json().credential;
  const access = (
    await req("POST", publicPath + "/session", credential, {
      subject: "account-one",
    })
  ).json().accessToken;
  const second = (
    await req("POST", publicPath + "/session", credential, {
      subject: "account-two",
    })
  ).json().accessToken;
  const checked = async (
    method: HTTPMethods,
    path: string,
    session?: string,
    body?: object,
    status = 200,
  ) => {
    const r = await req(method, path, session, body);
    assert.equal(
      r.statusCode,
      status,
      method + " " + path + " " + r.statusCode,
    );
    return r.statusCode === 204 ? undefined : r.json();
  };
  const feedback = {
    category: "problem",
    title: "Diagnóstico privado",
    description: "Contexto del informe reservado.",
    clientId: randomUUID(),
  };
  await checked("POST", publicPath + "/feedback", undefined, feedback, 401);
  const f = await checked(
    "POST",
    publicPath + "/feedback",
    access,
    feedback,
    201,
  );
  assert.equal(
    (await checked("POST", publicPath + "/feedback", access, feedback, 201)).id,
    f.id,
  );
  await checked("GET", staff + "/feedback", reader, undefined, 404);
  const source = {
    title: "Guardar una vista",
    description: "Conservar la selección de columnas.",
  };
  const converted = await checked(
    "POST",
    staff + "/feedback/" + f.id + "/convert",
    owner,
    source,
  );
  assert.equal(
    (
      await checked(
        "POST",
        staff + "/feedback/" + f.id + "/convert",
        owner,
        source,
      )
    ).id,
    converted.id,
  );
  const request = publicPath + "/requests/" + converted.id;
  await checked("PUT", request + "/vote", access, undefined, 204);
  assert.equal((await checked("GET", request, second)).votes, 1);
  const comment = await checked("POST", request + "/comments", access, {
    body: "También para vistas compartidas.",
    clientId: randomUUID(),
  });
  assert.deepEqual(await checked("GET", request + "/comments", second), []);
  await checked(
    "PUT",
    staff + "/comments/" + comment.id + "/moderation",
    owner,
    { moderation: "approved" },
  );
  assert.equal(
    (await checked("GET", request + "/comments", second))[0].body,
    "También para vistas compartidas.",
  );
  await checked(
    "PUT",
    staff + "/requests/" + converted.id + "/details",
    owner,
    { tags: ["vistas"], duplicateOf: null, development: "planned", version: 0 },
  );
  assert.equal(
    (
      await checked(
        "GET",
        publicPath + "/requests?q=Guardar&tag=vistas&sort=votes",
        second,
      )
    ).length,
    1,
  );
  const initial = await checked("GET", staff + "/board", owner);
  const b = await checked("POST", staff + "/board/changes", owner, {
    version: initial.version,
    type: "card.create",
    title: "Tarea confidencial",
    description: "Notas privadas de implementación.",
    priority: "high",
    assignee: null,
    columnId: initial.columns[0].id,
    requestId: converted.id,
    tags: ["interna"],
    publicTitle: "Vistas guardadas",
  });
  const card = b.cards[0];
  await t.test(
    "Catalog persists tags, colors and deletion within one project",
    async () => {
      const catalog = await checked("GET", staff + "/tags", owner);
      assert.deepEqual(
        catalog.map(({ name, color }: { name: string; color: string }) => [
          name,
          color,
        ]),
        [
          ["chore", "violet"],
          ["doc", "blue"],
          ["feature", "green"],
          ["fix", "red"],
          ["interna", "slate"],
          ["spike", "amber"],
          ["vistas", "slate"],
        ],
      );
      const legacy = await checked(
        "GET",
        "/v1/admin/projects/legacy/tags",
        owner,
      );
      assert.equal(
        legacy.find((tag: { name: string }) => tag.name === "feature").color,
        "green",
      );
      assert.ok(
        legacy.some((tag: { name: string }) => tag.name === "Historial"),
      );
      assert.ok(
        legacy.some((tag: { name: string }) => tag.name === "Solicitud"),
      );
      await checked("GET", staff + "/tags", reader, undefined, 404);
      await checked("GET", publicPath + "/tags", access, undefined, 404);
      const settings = await checked("GET", staff + "/settings", owner);
      const create = {
        version: settings.settings.version,
        name: " Interfaz ",
        color: "blue",
      };
      const added = await checked("POST", staff + "/tags", owner, create);
      const label = added.tags.find(
        (tag: { name: string }) => tag.name === "Interfaz",
      );
      assert.equal(label.color, "blue");
      await checked(
        "POST",
        staff + "/tags",
        owner,
        { ...create, name: "interfaz", version: added.settings.version },
        409,
      );
      const updated = await checked("PUT", staff + "/tags/" + label.id, owner, {
        color: "red",
        version: added.settings.version,
      });
      assert.equal(
        updated.tags.find((tag: { id: string }) => tag.id === label.id).color,
        "red",
      );
      const otherPath = "/v1/admin/projects/alpha";
      const other = await checked("GET", otherPath + "/settings", owner);
      await checked(
        "DELETE",
        otherPath + "/tags/" + label.id,
        owner,
        { version: other.settings.version },
        404,
      );
      await checked(
        "POST",
        otherPath + "/tags",
        reader,
        { ...create, version: other.settings.version },
        403,
      );
      const tag = catalog.find(
        (tag: { name: string }) => tag.name === "vistas",
      );
      const changes = {
        version: b.version,
        type: "card.update",
        id: card.id,
        columnId: card.columnId,
        beforeId: null,
        title: card.title,
        description: card.description,
        priority: card.priority,
        assignee: card.assignee,
        tags: [" VISTAS ", "vistas", "interna"],
      };
      const assigned = await checked(
        "POST",
        staff + "/board/changes",
        owner,
        changes,
      );
      assert.deepEqual(assigned.cards[0].tags, ["vistas", "interna"]);
      assert.equal(
        assigned.tags.find((item: { name: string }) => item.name === "vistas")
          .id,
        tag.id,
      );
      const removed = await checked(
        "DELETE",
        staff + "/tags/" + tag.id,
        owner,
        { version: updated.settings.version },
      );
      assert.ok(
        removed.tags.every((item: { id: string }) => item.id !== tag.id),
      );
      const board = await checked("GET", staff + "/board", owner);
      assert.deepEqual(board.cards[0].tags, ["interna"]);
      await checked(
        "POST",
        staff + "/board/changes",
        owner,
        { ...changes, version: assigned.version },
        409,
      );
      const details = {
        tags: ["vistas"],
        duplicateOf: null,
        development: "planned",
        version: 1,
      };
      await checked(
        "PUT",
        staff + "/requests/" + converted.id + "/details",
        owner,
        details,
        409,
      );
      assert.deepEqual((await checked("GET", request, second)).tags, []);
      assert.deepEqual(
        await checked("GET", otherPath + "/tags", owner),
        other.tags,
      );
    },
  );
  const road = await checked("POST", staff + "/roadmap", owner, {
    title: "Vistas de equipo",
    description: "Guarda y comparte la selección.",
    horizon: "next",
    requestId: converted.id,
    cardId: card.id,
  });
  assert.deepEqual(await checked("GET", publicPath + "/roadmap", second), []);
  await checked("PUT", staff + "/roadmap/" + road.id + "/publication", owner, {
    version: road.version,
    published: true,
  });
  const published = await checked("GET", publicPath + "/roadmap", second);
  assert.deepEqual(Object.keys(published[0]).sort(), [
    "description",
    "horizon",
    "id",
    "title",
  ]);
  await checked("GET", publicPath + "/board", second, undefined, 403);
  const previewPath = staff + "/board/preview";
  await checked("GET", previewPath, undefined, undefined, 401);
  await checked("GET", previewPath, reader, undefined, 404);
  const privatePreview = await checked("GET", previewPath, owner);
  assert.equal(privatePreview.boardShared, false);
  assert.deepEqual(privatePreview.columns[0].cards, [
    { title: "Vistas guardadas" },
  ]);
  const config = (await checked("GET", staff + "/settings", owner)).settings;
  let updated = await checked("PUT", staff + "/settings", owner, {
    ...config,
    board_shared: true,
    public_read: true,
    origins: ["https://delta.example.org", "https://portal.example.org"],
  });
  const shared = await checked("GET", publicPath + "/board");
  assert.deepEqual(privatePreview.columns, shared);
  const publicPreview = await checked("GET", previewPath, owner);
  assert.equal(publicPreview.publicRead, true);
  assert.equal(publicPreview.boardShared, true);
  assert.deepEqual(publicPreview.columns, shared);
  assert.deepEqual(shared[0].cards, [{ title: "Vistas guardadas" }]);
  assert.doesNotMatch(
    JSON.stringify([...published, ...shared]),
    /confidencial|privad|interna|priorit|assignee|requestId/,
  );
  const cross = await session("beta", "visitor-delta");
  await checked("GET", publicPath + "/roadmap", cross, undefined, 401);
  await checked("GET", publicPath + "/board", cross, undefined, 401);
  await checked("GET", "/v1/admin/overview?project=delta", reader).then((v) =>
    assert.deepEqual(v, []),
  );
  assert.equal(
    (
      await checked(
        "GET",
        "/v1/admin/overview?module=roadmap&project=delta&state=published",
        owner,
      )
    ).length,
    1,
  );
  const cors = await app.inject({
    url: publicPath + "/config",
    headers: { origin: "https://portal.example.org" },
  });
  assert.equal(cors.statusCode, 200);
  updated = await checked("PUT", staff + "/settings", owner, {
    ...updated.settings,
    feedback: false,
    kanban: false,
    roadmap: false,
    comments: false,
  });
  for (const path of [
    publicPath + "/board",
    publicPath + "/roadmap",
    request + "/comments",
    staff + "/feedback",
  ])
    await checked(
      "GET",
      path,
      path === staff + "/feedback" ? owner : second,
      undefined,
      403,
    );
  await checked(
    "POST",
    publicPath + "/feedback",
    access,
    { ...feedback, clientId: randomUUID() },
    403,
  );
  await checked("GET", staff + "/board", owner, undefined, 403);
  await checked("GET", previewPath, owner, undefined, 403);
  const cred = updated.credentials.find(
    (c: { revoked: boolean }) => !c.revoked,
  );
  const rotated = await checked("POST", staff + "/credentials", owner, {
    version: updated.settings.version,
    replace: cred.id,
  });
  await checked("GET", request, access, undefined, 401);
  await checked(
    "POST",
    publicPath + "/session",
    credential,
    { subject: "account-one" },
    401,
  );
  const renewed = await checked(
    "POST",
    publicPath + "/session",
    rotated.credential,
    { subject: "account-one" },
  );
  assert.equal(
    (await checked("GET", request, renewed.accessToken)).voted,
    true,
  );
  const current = await checked("GET", staff + "/settings", owner);
  const member = await checked("POST", staff + "/members", owner, {
    discordId: readerId,
    name: "Lector demo",
    role: "collaborator",
    version: current.settings.version,
  });
  await checked("GET", staff + "/requests", reader);
  await checked("GET", staff + "/settings", reader, undefined, 403);
  const m = member.members.find(
    (m: { role: string }) => m.role === "collaborator",
  );
  await checked("DELETE", staff + "/members/" + m.id, owner, {
    version: member.settings.version,
  });
  await checked("GET", staff + "/requests", reader, undefined, 404);

  await t.test(
    "Project deletion is authorized, scoped, and safe to retry after key reuse",
    async () => {
      const path = "/v1/admin/projects/delta";
      const publicPath = "/v1/projects/delta";
      const settings = (await req("GET", path + "/settings", owner)).json();
      const credential = (
        await req("POST", path + "/credentials", owner, {
          version: settings.settings.version,
        })
      ).json().credential;
      const access = (
        await req("POST", publicPath + "/session", credential, {
          subject: "account-deletion",
        })
      ).json().accessToken;

      const unassigned = {
        instanceId: settings.instanceId,
        version: settings.settings.version + 1,
      };
      assert.equal(
        (await req("DELETE", path, undefined, unassigned)).statusCode,
        401,
      );
      assert.equal(
        (await req("DELETE", path, reader, unassigned)).statusCode,
        404,
      );
      for (const role of ["reader", "collaborator", "admin"]) {
        const { version } = (await req("GET", path + "/settings", owner)).json()
          .settings;
        const member = await req("POST", path + "/members", owner, {
          discordId: readerId,
          name: "Lector demo",
          role,
          version,
        });
        assert.equal(member.statusCode, 200);
        if (role !== "admin")
          assert.equal(
            (
              await req("DELETE", path, reader, {
                instanceId: settings.instanceId,
                version: member.json().settings.version,
              })
            ).statusCode,
            403,
          );
      }
      const {
        rows: [existing],
      } = await pool.query(
        "SELECT id,author FROM requests WHERE project='delta' LIMIT 1",
      );
      await pool.query(
        "INSERT INTO requests(project,author,client_id,title,description,duplicate_of) VALUES('delta',$1,gen_random_uuid(),'Duplicada','Solicitud duplicada',$2)",
        [existing.author, existing.id],
      );
      await pool.query(
        "UPDATE board_cards SET assignee=(SELECT admin FROM members WHERE project='delta') WHERE project='delta'",
      );
      const current = (await req("GET", path + "/settings", reader)).json();
      const confirmed = {
        instanceId: current.instanceId,
        version: current.settings.version,
      };
      assert.equal(
        (await req("DELETE", path, reader, unassigned)).statusCode,
        409,
      );

      const tables = [
        "members",
        "integrations",
        "identities",
        "participant_sessions",
        "requests",
        "votes",
        "audit",
        "participation_limits",
        "board_columns",
        "board_cards",
        "project_tags",
        "feedback_items",
        "request_comments",
        "roadmap_entries",
      ];
      const counts = () =>
        Promise.all(
          tables.map(
            async (table) =>
              (
                await pool.query(
                  `SELECT count(*) FILTER (WHERE project='delta')::int AS target, count(*) FILTER (WHERE project<>'delta')::int AS others FROM ${table}`,
                )
              ).rows[0],
          ),
        );
      const before = await counts();
      assert.ok(before.every((row) => row.target > 0));
      const concurrent = await Promise.all([
        req("DELETE", path, reader, confirmed),
        req("DELETE", path, owner, confirmed),
        req("POST", publicPath + "/session", credential, {
          subject: "account-concurrent",
        }),
      ]);
      assert.deepEqual(
        concurrent
          .slice(0, 2)
          .map((r) => r.statusCode)
          .sort(),
        [204, 404],
      );
      assert.ok([200, 401].includes(concurrent[2].statusCode));
      assert.deepEqual(
        await counts(),
        before.map(({ others }) => ({ target: 0, others })),
      );
      assert.equal((await req("GET", publicPath + "/config")).statusCode, 404);
      assert.equal(
        (await req("GET", publicPath + "/requests", access)).statusCode,
        404,
      );
      assert.equal(
        (
          await req("POST", publicPath + "/session", credential, {
            subject: "account-deletion",
          })
        ).statusCode,
        401,
      );
      assert.equal(
        (await req("GET", "/v1/admin/projects/alpha/requests", reader))
          .statusCode,
        200,
      );

      assert.equal(
        (
          await req("POST", "/v1/admin/projects", owner, {
            key: "delta",
            name: "Otra demo Delta",
            origin: "https://delta.example.org",
          })
        ).statusCode,
        201,
      );
      const reused = (await req("GET", path + "/settings", owner)).json();
      assert.notEqual(reused.instanceId, confirmed.instanceId);
      assert.equal(
        (
          await req("DELETE", path, owner, {
            ...confirmed,
            version: reused.settings.version,
          })
        ).statusCode,
        409,
      );
      assert.equal((await req("GET", publicPath + "/config")).statusCode, 200);
    },
  );
});

test("Participation policies, duplicate links and retry keys stay scoped to the project", async () => {
  const p = "epsilon",
    a = "/v1/admin/projects/" + p,
    b = "/v1/projects/" + p;
  const added = await req("POST", "/v1/admin/projects", owner, {
    key: p,
    name: "Demo Epsilon",
    origin: "https://epsilon.example.org",
  });
  assert.equal(added.statusCode, 201);
  const who = (
    await req("POST", b + "/session", added.json().credential, {
      subject: "account",
    })
  ).json().accessToken;
  const settings = (await req("GET", a + "/settings", owner)).json().settings;
  const update = await req("PUT", a + "/settings", owner, {
    ...settings,
    anonymous_feedback: true,
    review_requests: false,
    public_read: true,
    participation_limit: 2,
  });
  assert.equal(update.statusCode, 200);
  const feedback = {
    title: "Orden de capítulos",
    description: "Recordar la selección.",
    category: "idea",
    clientId: randomUUID(),
  };
  assert.equal(
    (await req("POST", b + "/feedback", undefined, feedback)).statusCode,
    201,
  );
  const f = (await req("GET", a + "/feedback", owner)).json()[0];
  assert.equal(
    (
      await req("PUT", a + "/feedback/" + f.id + "/state", owner, {
        version: f.version,
        state: "reviewed",
      })
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await req("PUT", a + "/feedback/" + f.id + "/state", owner, {
        version: f.version,
        state: "archived",
      })
    ).statusCode,
    409,
  );
  const request = {
    title: "Orden de lectura",
    description: "Guardar capítulos favoritos.",
    clientId: randomUUID(),
  };
  const primary = (await req("POST", b + "/requests", who, request)).json().id;
  const dupe = (
    await req("POST", b + "/requests", who, {
      ...request,
      clientId: randomUUID(),
    })
  ).json().id;
  assert.equal(
    (await req("PUT", b + "/requests/" + primary + "/vote", who)).statusCode,
    429,
  );
  const details = {
    tags: ["capítulos"],
    development: "planned",
    duplicateOf: primary,
    version: 0,
  };
  assert.equal(
    (await req("PUT", a + "/requests/" + dupe + "/details", owner, details))
      .statusCode,
    200,
  );
  assert.equal(
    (
      await req("PUT", a + "/requests/" + dupe + "/details", owner, {
        ...details,
        duplicateOf: null,
      })
    ).statusCode,
    409,
  );
  assert.equal((await req("GET", b + "/requests")).json().length, 1);
  assert.equal(
    (await req("GET", b + "/requests/" + dupe)).json().duplicateOf,
    primary,
  );
  const road = {
    title: "Capítulos",
    description: "Organiza tus lecturas.",
    horizon: "later",
    cardId: null,
    requestId: primary,
    clientId: randomUUID(),
  };
  const one = await req("POST", a + "/roadmap", owner, road);
  assert.equal(one.statusCode, 200);
  assert.equal(
    (await req("POST", a + "/roadmap", owner, road)).json().id,
    one.json().id,
  );
  assert.equal(
    (await req("POST", a + "/roadmap", owner, { ...road, title: "Otro" }))
      .statusCode,
    409,
  );
  const schema = (await app.inject({ url: "/openapi.json" })).json();
  assert.ok(
    schema.paths["/v1/admin/projects/{project}/board/changes"].post.responses[
      "409"
    ],
  );
});

test("Kanban limits and terminal stages keep private history scoped to each project", async () => {
  const project = "demo-archive";
  const base = "/v1/admin/projects/" + project;
  const global = "/v1/admin/overview?module=kanban&state=archived&project=";
  const request = async (
    method: HTTPMethods,
    path: string,
    auth?: string,
    body?: object,
    status = 200,
  ) => {
    const r = await req(method, path, auth, body, "192.0.2.101");
    assert.equal(r.statusCode, status, r.body);
    return r.json();
  };
  await pool.query(
    "INSERT INTO projects(key,name,origin,public_read,board_shared) VALUES($1,'Demo Archivo','https://archive.example.org',true,true)",
    [project],
  );
  await pool.query(
    "INSERT INTO members SELECT $1,id,'reader' FROM admins WHERE discord_id=$2",
    [project, readerId],
  );
  await pool.query(
    "INSERT INTO board_columns(project,position,title,color,workflow_stage) VALUES ($1,5,'Fuera','rose','discarded')",
    [project],
  );
  const settings = (await request("GET", base + "/settings", owner)).settings;
  assert.equal(settings.board_column_limit, 10);
  for (const limit of [0, -1, 1.5, 2147483648])
    await request(
      "PUT",
      base + "/settings",
      owner,
      { ...settings, board_column_limit: limit },
      400,
    );
  await request(
    "PUT",
    base + "/settings",
    reader,
    { ...settings, board_column_limit: 1 },
    403,
  );
  await request("PUT", base + "/settings", owner, {
    ...settings,
    board_column_limit: 1,
  });
  type Board = import("../apps/api/board-contracts.ts").Board;
  const read = async () =>
    (await request("GET", base + "/board", reader)) as Board;
  let board = await read();
  assert.equal(board.columnLimit, 1);
  assert.equal(
    (await request("GET", "/v1/admin/projects/alpha/board", reader))
      .columnLimit,
    10,
  );
  const lane = (stage: string) =>
    board.columns.find((c) => c.stage === stage)!.id;
  const change = async (fields: object) => {
    board = await request("POST", base + "/board/changes", owner, {
      ...fields,
      version: board.version,
    });
  };
  for (const title of ["Uno", "Dos", "Tres"])
    await change({
      type: "card.create",
      title,
      description: "Privado",
      publicTitle: "Público " + title,
      assignee: null,
      columnId: lane("backlog"),
      priority: "medium",
    });
  const [first, second] = board.cards;
  const shared = async () =>
    (await request("GET", "/v1/projects/" + project + "/board")).flatMap(
      (column: { cards: object[] }) => column.cards,
    );
  assert.equal((await shared()).length, 3);
  const move = (id: string, stage: string) =>
    change({ type: "card.move", id, columnId: lane(stage), beforeId: null });
  await move(first.id, "done");
  await move(second.id, "discarded");
  assert.equal((await read()).cards.length, 3);
  assert.deepEqual(await shared(), [{ title: "Público Tres" }]);
  assert.deepEqual(
    (await request("GET", global + project, reader))
      .map((row: { title: string }) => row.title)
      .sort(),
    ["Dos", "Uno"],
  );
  assert.deepEqual(await request("GET", global + "legacy", reader), []);
  assert.equal(
    (await request("GET", global + "legacy", owner)).some(
      (row: { title: string }) => row.title === "Tarjeta previa",
    ),
    true,
  );
  await move(first.id, "backlog");
  assert.equal((await request("GET", global + project, reader)).length, 1);
  assert.equal((await shared()).length, 2);
});

test("Hosted modules follow the project origin policy and ship without a session", async () => {
  const base = "/v1/projects/alpha/embed/v1/";
  for (const view of [
    "portal",
    "requests",
    "feedback",
    "vote",
    "kanban",
    "roadmap",
  ]) {
    const response = await app.inject({
      url: base + view + ".js",
      headers: { origin: "http://localhost:4101" },
    });
    assert.equal(response.statusCode, 200);
    assert.match(
      String(response.headers["content-type"]),
      /application\/javascript/,
    );
    assert.equal(
      response.headers["access-control-allow-origin"],
      "http://localhost:4101",
    );
    assert.match(response.body, /mountEvolv/);
    assert.ok(!response.body.includes(integration.alpha));
  }
  assert.equal(
    (
      await app.inject({
        url: base + "portal.js",
        headers: { origin: "https://elsewhere.example.org" },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (await app.inject({ url: "/v1/projects/missing/embed/v1/roadmap.js" }))
      .statusCode,
    404,
  );
  assert.equal(
    (await app.inject({ url: base + "settings.js" })).statusCode,
    404,
  );
});

test("request Kanban projects only active public cards and approved requests", async () => {
  const { checkRequestKanban } = await import("./request-kanban.ts");
  await checkRequestKanban(app, pool, owner, integration.beta);
});

test("suggestions consolidate voters, deliver private progress and use project-scoped submission blocks", async () => {
  const project = "suggestion-demo";
  const base = "/v1/projects/" + project;
  const admin = "/v1/admin/projects/" + project;
  const projectResponse = await req("POST", "/v1/admin/projects", owner, {
    key: project,
    name: "Demo suggestions",
    origin: "https://suggestions.example.org",
  });
  assert.equal(projectResponse.statusCode, 201);
  const { credential } = projectResponse.json();
  const signIn = async (subject: string) =>
    (await req("POST", base + "/session", credential, { subject })).json()
      .accessToken;
  const [author, second, voter] = await Promise.all([
    signIn("author"),
    signIn("second"),
    signIn("voter"),
  ]);
  const payload = (title: string, category = "bug") => ({
    title,
    category,
    description: "Fictional request",
    clientId: randomUUID(),
  });
  const add = async (actor: string, title: string) => {
    const response = await req(
      "POST",
      base + "/requests",
      actor,
      payload(title),
    );
    assert.equal(response.statusCode, 201, response.body);
    return response.json().id as string;
  };
  const old = await add(author, "Older");
  const winner = await add(second, "Most votes");
  const moderate = (id: string, moderation: string) =>
    req("PUT", admin + "/requests/" + id + "/moderation", owner, {
      moderation,
    });
  assert.equal((await moderate(old, "rejected")).statusCode, 204);
  assert.deepEqual(
    (
      await req(
        "GET",
        base + "/requests?mine=true&includeRejected=false",
        author,
      )
    ).json(),
    [],
  );
  assert.equal(
    (
      await req(
        "GET",
        base + "/requests?mine=true&includeRejected=true",
        author,
      )
    ).json()[0].category,
    "bug",
  );
  assert.equal((await moderate(old, "approved")).statusCode, 204);
  assert.equal((await moderate(winner, "approved")).statusCode, 204);
  for (const [id, actor] of [
    [old, author],
    [winner, author],
    [winner, voter],
  ]) {
    assert.equal(
      (await req("PUT", base + "/requests/" + id + "/vote", actor)).statusCode,
      204,
    );
  }
  const merged = await req(
    "PUT",
    admin + "/requests/" + winner + "/details",
    owner,
    {
      tags: [],
      development: "planned",
      duplicateOf: old,
      version: 0,
    },
  );
  assert.equal(merged.statusCode, 200, merged.body);
  const list = (
    await req("GET", base + "/requests?includeRejected=false", author)
  ).json();
  assert.deepEqual(
    list.map((item: { id: string; votes: number; voted: boolean }) => [
      item.id,
      item.votes,
      item.voted,
    ]),
    [[winner, 2, true]],
  );
  assert.equal(
    (await req("GET", base + "/requests?mine=true", author)).json()[0]
      .duplicateOf,
    winner,
  );
  assert.equal(
    (await req("DELETE", base + "/requests/" + old + "/vote", author))
      .statusCode,
    204,
  );
  assert.equal(
    (await req("GET", base + "/requests/" + winner, author)).json().votes,
    1,
  );

  const note = { body: "A fictional staff reply." };
  assert.equal(
    (
      await req(
        "POST",
        admin + "/requests/" + winner + "/staff-comments",
        author,
        note,
      )
    ).statusCode,
    401,
  );
  assert.equal(
    (
      await req(
        "POST",
        admin + "/requests/" + winner + "/staff-comments",
        owner,
        note,
      )
    ).statusCode,
    204,
  );
  assert.equal(
    (await req("GET", base + "/requests/" + winner, author)).json()
      .staffComments[0].body,
    note.body,
  );

  let board = (await req("GET", admin + "/board", owner)).json();
  const change = async (command: object) => {
    const response = await req("POST", admin + "/board/changes", owner, {
      ...command,
      version: board.version,
    });
    assert.equal(response.statusCode, 200, response.body);
    board = response.json();
  };
  await change({
    type: "card.create",
    columnId: board.columns[0].id,
    title: "Linked card",
    description: "",
    priority: "low",
    assignee: null,
    requestId: winner,
  });
  for (const column of [
    board.columns[1],
    board.columns[2],
    board.columns.at(-1),
  ]) {
    await change({
      type: "card.move",
      id: board.cards[0].id,
      columnId: column.id,
      beforeId: null,
    });
    if (column.title === "En revisión") {
      const validation = await req(
        "GET",
        base + "/requests?development=in_review",
        second,
      );
      assert.equal(validation.json()[0].id, winner);
    }
  }
  const updates = (
    await req("GET", base + "/request-notifications", second)
  ).json();
  assert.deepEqual(
    updates.items.map((item: { kind: string }) => item.kind),
    ["done", "in_progress", "approved"],
  );
  assert.equal(updates.count, 3);
  const notice = updates.items[0].id;
  assert.equal(
    (
      await req("PUT", base + "/request-notifications/read", author, {
        ids: [notice],
      })
    ).statusCode,
    204,
  );
  assert.equal(
    (await req("GET", base + "/request-notifications", second)).json().count,
    3,
  );
  assert.equal(
    (
      await req("PUT", base + "/request-notifications/read", second, {
        ids: [notice],
      })
    ).statusCode,
    204,
  );
  assert.equal(
    (await req("GET", base + "/request-notifications", second)).json().count,
    2,
  );

  const blocks = base + "/request-submission-blocks";
  assert.equal(
    (await req("PUT", blocks, author, { subject: "author", blocked: true }))
      .statusCode,
    401,
  );
  assert.equal(
    (
      await req("PUT", blocks, integration.beta, {
        subject: "author",
        blocked: true,
      })
    ).statusCode,
    401,
  );
  assert.equal(
    (await req("PUT", blocks, credential, { subject: "author", blocked: true }))
      .statusCode,
    204,
  );
  assert.equal(
    (await req("POST", base + "/requests", author, payload("Blocked")))
      .statusCode,
    403,
  );
  assert.equal(
    (await req("GET", base + "/request-participation", author)).json().blocked,
    true,
  );
  const authorId = (
    await req("GET", admin + "/request-submission-blocks", owner)
  ).json()[0].id;
  assert.equal(
    (
      await req(
        "PUT",
        admin + "/request-submission-blocks/" + authorId,
        owner,
        { blocked: false },
      )
    ).statusCode,
    204,
  );
  assert.equal(
    (await req("GET", base + "/request-participation", author)).json().blocked,
    false,
  );
  const pending = await add(author, "Pending");
  assert.equal(
    (await req("DELETE", admin + "/requests/" + pending, owner)).statusCode,
    204,
  );
  assert.equal(
    (await req("DELETE", admin + "/requests/" + winner, owner)).statusCode,
    204,
  );
  assert.equal(
    (await req("GET", base + "/requests/" + winner, second)).statusCode,
    404,
  );
  assert.equal(
    (await req("GET", base + "/requests/" + old, author)).json().duplicateOf,
    null,
  );
  assert.equal(
    (await req("GET", admin + "/board", owner)).json().cards[0].requestId,
    null,
  );
});

test("Only manual moves can skip plan or review and commit a scoped audit record", async () => {
  const project = "manual-demo";
  const path = "/v1/admin/projects/" + project;
  const boardPath = path + "/board";
  const send = (
    method: HTTPMethods,
    url: string,
    access: string,
    data?: object,
  ) => req(method, url, access, data, "192.0.2.103");
  await pool.query(
    "INSERT INTO projects(key,name,origin) VALUES ($1,'Demo manual','https://manual.example.org')",
    [project],
  );
  await pool.query(
    "INSERT INTO members SELECT $1,id,'reader' FROM admins WHERE discord_id=$2",
    [project, readerId],
  );
  const {
    rows: [suggestion],
  } = await pool.query(
    "INSERT INTO requests(project,client_id,title,description,moderation) VALUES ($1,gen_random_uuid(),'Sugerencia','Detalle','approved') RETURNING id",
    [project],
  );
  const read = async () =>
    (
      await send("GET", boardPath, owner)
    ).json() as import("../apps/api/board-contracts.ts").Board;
  let board = await read();
  const change = async (command: object, status = 200, actor = owner) => {
    const result = await send("POST", boardPath + "/changes", actor, {
      version: board.version,
      ...command,
    });
    assert.equal(result.statusCode, status, result.body);
    if (status === 200) board = result.json();
    else assert.deepEqual(await read(), board);
    return result.json();
  };
  const [backlog, active, , done] = board.columns;
  await change({
    type: "column.create",
    title: "Plan",
    color: "blue",
    stage: "refinement",
  });
  const fields = {
    title: "Ejemplo",
    description: "Texto",
    priority: "low",
    assignee: null,
  };
  const create = { type: "card.create", ...fields, columnId: backlog.id };
  assert.equal(
    (await change({ ...create, columnId: active.id }, 400)).workflowWarning,
    undefined,
  );
  await change({ ...create, requestId: suggestion.id });
  const card = board.cards[0];
  const progress = async () =>
    (
      await pool.query(
        "SELECT development FROM requests WHERE project=$1 AND id=$2",
        [project, suggestion.id],
      )
    ).rows[0].development;
  const audit = async () =>
    (
      await pool.query(
        "SELECT action FROM audit WHERE project=$1 AND resource=$2 AND admin=(SELECT id FROM admins WHERE discord_id=$3) AND action LIKE 'board.workflow.%' ORDER BY id",
        [project, card.id, ownerId],
      )
    ).rows.map((row) => row.action);
  const move = {
    type: "card.move",
    id: card.id,
    columnId: active.id,
    beforeId: null,
  };
  assert.equal((await change(move, 400)).workflowWarning, "without_plan");
  const stale = board.version;
  const confirmed = { ...move, confirmWorkflow: true };
  await change(confirmed, 403, reader);
  const foreign = (
    await send("GET", "/v1/admin/projects/beta/board", owner)
  ).json();
  await change({ ...confirmed, columnId: foreign.columns[0].id }, 404);
  await change({ ...create, title: "Otro ejemplo" });
  await change({ ...confirmed, version: stale }, 409);
  await change({ ...confirmed, beforeId: randomUUID() }, 400);
  assert.equal(await progress(), "planned");
  assert.deepEqual(await audit(), []);
  const { credential } = (
    await send("POST", path + "/codex-credentials", owner, {
      name: "Demo",
      canWrite: true,
    })
  ).json();
  const codex = "/v1/codex/projects/" + project + "/cards/" + card.number;
  const destination = { version: board.version, columnId: active.id };
  assert.equal(
    (
      await send("POST", codex + "/move", credential, {
        ...destination,
        confirmWorkflow: true,
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (await send("POST", codex + "/move", credential, destination)).statusCode,
    403,
  );
  await change(confirmed);
  assert.equal(await progress(), "in_progress");
  const current = () => board.cards.find((c) => c.id === card.id)!;
  assert.equal(current().planApproved, false);
  assert.equal(
    (
      await send("POST", codex + "/result", credential, {
        version: board.version,
        text: "Ejemplo",
      })
    ).statusCode,
    400,
  );
  await change(move);
  assert.deepEqual(await audit(), ["board.workflow.without_plan"]);
  const update = {
    ...fields,
    id: card.id,
    type: "card.update",
    columnId: done.id,
    description: "Nuevo texto",
    beforeId: null,
  };
  assert.equal((await change(update, 400)).workflowWarning, "without_review");
  assert.equal(current().description, fields.description);
  await change({ ...update, confirmWorkflow: true });
  assert.equal(current().description, update.description);
  assert.equal(current().result, "");
  assert.equal(current().planApproved, false);
  assert.equal(await progress(), "done");
  assert.deepEqual(await audit(), [
    "board.workflow.without_plan",
    "board.workflow.without_review",
  ]);
});

test("discussion access, staff replies and comment blocks follow the project's integration source", async () => {
  const request = (
    method: HTTPMethods,
    url: string,
    access?: string,
    payload?: object,
  ) => req(method, url, access, payload, "192.0.2.42");
  const project = "discussion-demo";
  const base = "/v1/projects/" + project;
  const admin = "/v1/admin/projects/" + project;
  const created = await request("POST", "/v1/admin/projects", owner, {
    key: project,
    name: "Discussion demo",
    origin: "https://discussion.example.org",
  });
  assert.equal(created.statusCode, 201);
  const { credential } = created.json();
  const foreignSource = token();
  await pool.query(
    "INSERT INTO integrations(digest,project,source) VALUES($1,$2,'other-source')",
    [hash(foreignSource), project],
  );
  const signIn = async (subject: string, integrationKey = credential) =>
    (
      await request("POST", base + "/session", integrationKey, { subject })
    ).json().accessToken;
  const [author, readerToken] = await Promise.all([
    signIn("author"),
    signIn("reader", foreignSource),
  ]);
  const { id } = (
    await request("POST", base + "/requests", author, {
      title: "Match these words",
      description: "Discussion example",
      category: "bug",
      clientId: randomUUID(),
    })
  ).json();
  const query = "?q=match&category=bug&development=backlog";
  assert.equal(
    (await request("GET", base + "/requests" + query, readerToken)).json()
      .length,
    0,
  );
  assert.equal(
    (
      await request(
        "GET",
        base + "/requests/" + id + "/discussion",
        readerToken,
      )
    ).statusCode,
    404,
  );
  const moderator = { subject: "moderator" };
  assert.equal(
    (
      await request(
        "POST",
        base + "/moderator-requests" + query,
        credential,
        moderator,
      )
    ).json()[0].id,
    id,
  );
  assert.equal(
    (
      await request(
        "POST",
        base + "/moderator-requests" + query,
        foreignSource,
        moderator,
      )
    ).json().length,
    0,
  );
  assert.equal(
    (
      await request(
        "POST",
        base + "/moderator-requests" + query,
        readerToken,
        moderator,
      )
    ).statusCode,
    401,
  );

  const staffReply = { body: "Reply from the team", clientId: randomUUID() };
  const staff = base + "/moderator-requests/" + id + "/discussion/comments";
  assert.equal(
    (await request("POST", staff, foreignSource, staffReply)).statusCode,
    404,
  );
  assert.equal(
    (await request("POST", staff, credential, staffReply)).statusCode,
    204,
  );
  assert.equal(
    (await request("POST", staff, credential, staffReply)).statusCode,
    204,
  );
  const comments = base + "/requests/" + id + "/comments";
  const note = { body: "Private participant comment", clientId: randomUUID() };
  const added = await request("POST", comments, author, note);
  assert.equal(added.statusCode, 200, added.body);
  const privateThread = (
    await request("GET", base + "/requests/" + id + "/discussion", author)
  ).json();
  assert.deepEqual(
    privateThread.comments.map((message: { staff: boolean }) => message.staff),
    [true, false],
  );
  const block = "/request-comment-blocks/" + added.json().id;
  assert.equal(
    (await request("PUT", base + block, author, { blocked: true })).statusCode,
    401,
  );
  assert.equal(
    (await request("PUT", base + block, foreignSource, { blocked: true }))
      .statusCode,
    404,
  );
  assert.equal(
    (await request("PUT", base + block, credential, { blocked: true }))
      .statusCode,
    204,
  );
  assert.equal(
    (
      await request("POST", comments, author, {
        ...note,
        clientId: randomUUID(),
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await request("GET", base + "/requests/" + id + "/discussion", author)
    ).json().blocked,
    true,
  );
  assert.equal(
    (await request("GET", base + "/request-participation", author)).json()
      .blocked,
    false,
  );
  assert.equal(
    (await request("PUT", admin + block, owner, { blocked: false })).statusCode,
    204,
  );
  assert.equal(
    (
      await request("GET", base + "/requests/" + id + "/discussion", author)
    ).json().canComment,
    true,
  );
  assert.equal(
    (
      await request("PUT", admin + "/requests/" + id + "/moderation", owner, {
        moderation: "approved",
      })
    ).statusCode,
    204,
  );
  const publicThread = await request(
    "GET",
    base + "/requests/" + id + "/discussion",
    readerToken,
  );
  assert.equal(publicThread.statusCode, 200, publicThread.body);
  assert.deepEqual(
    publicThread
      .json()
      .comments.map((message: { body: string }) => message.body),
    [staffReply.body],
  );
});

test("Private Markdown images follow the project, card, field, author and board version", async () => {
  const sharp = (await import("sharp")).default;
  const pixel = sharp({
    create: { width: 3, height: 2, channels: 3, background: "blue" },
  });
  const png = await pixel.clone().png().toBuffer();
  const project = "demo-images";
  const other = "demo-elsewhere";
  for (const key of [project, other])
    await pool.query(
      "INSERT INTO projects(key,name,origin,public_read,board_shared) VALUES($1,$1,$2,true,true)",
      [key, "https://" + key + ".example.org"],
    );
  await pool.query(
    "INSERT INTO members(project,admin,role) SELECT $1,id,'reader' FROM admins WHERE discord_id=$2",
    [project, readerId],
  );
  const admin = "/v1/admin/projects/" + project;
  const path = admin + "/board";
  const images = path + "/images/";
  const request = (
    method: HTTPMethods,
    url: string,
    access?: string,
    data?: object,
  ) => req(method, url, access, data, "192.0.2.57");
  let board: import("../apps/api/board-contracts.ts").Board = (
    await request("GET", path, owner)
  ).json();
  const change = async (command: object, status = 200) => {
    const response = await request("POST", path + "/changes", owner, {
      version: board.version,
      ...command,
    });
    assert.equal(response.statusCode, status, response.body);
    if (status === 200) board = response.json();
  };
  await change({
    type: "column.create",
    stage: "refinement",
    title: "Refinar",
    color: "blue",
  });
  const columnId = board.columns.find((c) => c.stage === "refinement")!.id;
  const upload = async (
    field: string,
    options: {
      type?: string;
      data?: Buffer;
      actor?: string;
      cardId?: string;
      column?: string;
      status?: number;
    } = {},
  ) => {
    const response = await app.inject({
      method: "POST",
      url:
        images +
        field +
        "?columnId=" +
        (options.column ?? columnId) +
        (options.cardId ? "&cardId=" + options.cardId : ""),
      headers: {
        origin: process.env.ADMIN_ORIGIN,
        cookie: "__Host-evolv_admin=" + (options.actor ?? owner),
        "content-type": options.type ?? "image/png",
      },
      payload: options.data ?? png,
      remoteAddress: "192.0.2.57",
    });
    assert.equal(response.statusCode, options.status ?? 201, response.body);
    return response.json().id as string;
  };
  await upload("description", { actor: reader, status: 403 });
  await upload("plan", { column: board.columns[0].id, status: 400 });
  await upload("description", { cardId: randomUUID(), status: 404 });
  await upload("description", { data: Buffer.from("<svg/>"), status: 400 });
  await upload("description", { data: png.subarray(0, 36), status: 400 });
  await upload("description", { type: "image/jpeg", status: 400 });
  await upload("description", { type: "image/svg+xml", status: 415 });
  await upload("description", {
    data: Buffer.alloc(5 * 1024 * 1024 + 1),
    status: 413,
  });
  await upload("description", {
    data: await pixel.clone().resize(8193, 1, { fit: "fill" }).png().toBuffer(),
    status: 400,
  });
  const photo = await upload("description");
  const mockup = await upload("plan", {
    data: await pixel.clone().webp().toBuffer(),
    type: "image/webp",
  });
  const read = (url: string, actor = owner) => request("GET", url, actor);
  const src = images + "description/" + photo;
  const preview = await read(src);
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.headers["content-type"], "image/webp");
  assert.equal(preview.headers["cache-control"], "no-store");
  assert.equal((await sharp(preview.rawPayload).metadata()).width, 3);
  assert.equal((await read(src, reader)).statusCode, 404);
  assert.equal((await read(src.replace(project, other))).statusCode, 404);
  assert.equal((await read(images + "plan/" + photo)).statusCode, 404);
  const reference = (id: string) => "![Captura](/evolv-image/" + id + ")";
  const fields = {
    columnId,
    title: "Prueba privada",
    publicTitle: "Vista pública",
    priority: "medium",
    assignee: null,
    description: reference(photo),
    plan: reference(mockup),
  };
  const create = { type: "card.create", ...fields };
  await change({ ...create, description: reference(mockup) }, 400);
  await change({ ...create, description: reference(photo).slice(0, -1) }, 400);
  await change({ ...create, publicTitle: reference(photo) }, 400);
  await pool.query("UPDATE members SET role='collaborator' WHERE project=$1", [
    project,
  ]);
  assert.equal((await read(src, reader)).statusCode, 404);
  const claimed = await request("POST", path + "/changes", reader, {
    ...create,
    version: board.version,
  });
  assert.equal(claimed.statusCode, 400, claimed.body);
  await pool.query("UPDATE members SET role='reader' WHERE project=$1", [
    project,
  ]);
  const { credential } = (
    await request("POST", admin + "/codex-credentials", owner, {
      name: "Demo",
      canWrite: true,
    })
  ).json();
  const codex = "/v1/codex/projects/" + project + "/cards";
  const byCodex = await request("POST", codex, credential, {
    version: board.version,
    columnId,
    title: fields.title,
    description: fields.description,
    priority: "medium",
  });
  assert.equal(byCodex.statusCode, 400, byCodex.body);
  await change(create);
  const card = board.cards[0];
  const url = src + "?cardId=" + card.id;
  const planUrl = images + "plan/" + mockup + "?cardId=" + card.id;
  assert.equal((await read(url, reader)).statusCode, 200);
  assert.equal(
    (await read(url.replace(project, other), reader)).statusCode,
    404,
  );
  assert.equal((await read(src)).statusCode, 404);
  assert.equal((await request("GET", url)).statusCode, 401);
  const publicBoard = await request(
    "GET",
    "/v1/projects/" + project + "/board",
  );
  assert.equal(publicBoard.statusCode, 200);
  assert.match(publicBoard.body, /Vista pública/);
  assert.doesNotMatch(publicBoard.body, /Captura|evolv-image|image\/webp/);
  await change({
    ...create,
    description: "Sin adjunto",
    plan: "",
    title: "Otra",
  });
  const second = board.cards.find((c) => c.id !== card.id)!;
  assert.equal((await read(src + "?cardId=" + second.id)).statusCode, 404);
  await change(
    { ...fields, type: "card.update", beforeId: null, id: second.id },
    400,
  );
  const cross = await request(
    "POST",
    codex + "/" + second.number + "/plan",
    credential,
    { version: board.version, text: fields.plan },
  );
  assert.equal(cross.statusCode, 400, cross.body);
  const update = {
    ...fields,
    type: "card.update",
    beforeId: null,
    id: card.id,
  };
  await change({ ...update, version: board.version - 1, plan: "" }, 409);
  assert.equal((await read(planUrl)).statusCode, 200);
  const extra = await upload("description", {
    cardId: card.id,
    type: "image/jpeg",
    data: await pixel.clone().jpeg().toBuffer(),
  });
  await change({
    ...update,
    description: reference(extra) + fields.description,
  });
  await change({ ...update, description: reference(extra), plan: undefined });
  assert.equal((await read(planUrl)).statusCode, 404);
  assert.equal((await read(url)).statusCode, 404);
  const extraUrl = images + "description/" + extra + "?cardId=" + card.id;
  assert.equal((await read(extraUrl)).statusCode, 200);
  await change({ type: "card.delete", id: card.id });
  assert.equal((await read(extraUrl)).statusCode, 404);
  const abandoned = await upload("description");
  await pool.query(
    "UPDATE board_images SET expires_at=now()-interval '1 hour' WHERE project=$1 AND id=$2",
    [project, abandoned],
  );
  assert.equal(
    (await read(images + "description/" + abandoned)).statusCode,
    404,
  );
  await change({ ...create, description: reference(abandoned), plan: "" }, 400);
  const { purgeExpiredImages } = await import("../apps/api/board-images.ts");
  await purgeExpiredImages();
  assert.equal(
    (await pool.query("SELECT FROM board_images WHERE project=$1", [project]))
      .rowCount,
    0,
  );
});

test("Codex scopes board operations to the project, credential and board version", async () => {
  const request = (
    method: HTTPMethods,
    path: string,
    access?: string,
    payload?: object,
  ) => req(method, path, access, payload, "192.0.2.11");
  const project = "codex-alpha",
    other = "codex-beta";
  for (const key of [project, other])
    await pool.query("INSERT INTO projects(key,name,origin) VALUES($1,$1,$2)", [
      key,
      "https://" + key + ".example.org",
    ]);
  await pool.query(
    "INSERT INTO members(project,admin,role) SELECT $1,id,'reader' FROM admins WHERE discord_id=$2",
    [project, readerId],
  );

  const adminPath = "/v1/admin/projects/" + project;
  const credentialPath = adminPath + "/codex-credentials";
  const repositoryPath = adminPath + "/codex-repository";
  const base = "/v1/codex/projects/" + project;
  const otherBase = "/v1/codex/projects/" + other;
  const repository = "git@git.example.org:demo/alpha.git";
  const invalidRemote = new URL("https://git.example.org/repo.git");
  invalidRemote.username = "demo";
  invalidRemote.password = "private";
  assert.equal(
    (
      await request("PUT", repositoryPath, owner, {
        repository: invalidRemote.href,
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (await request("PUT", repositoryPath, reader, { repository })).statusCode,
    403,
  );
  assert.equal(
    (await request("PUT", repositoryPath, owner, { repository })).statusCode,
    200,
  );
  assert.equal(
    (await request("GET", adminPath + "/board", reader)).json().codexRepository,
    repository,
  );
  assert.equal(
    (
      await request("POST", credentialPath, reader, {
        name: "Demo",
        canWrite: true,
      })
    ).statusCode,
    403,
  );

  async function issue(canWrite: boolean) {
    const result = await request("POST", credentialPath, owner, {
      name: "Demo",
      canWrite,
    });
    assert.equal(result.statusCode, 201, result.body);
    assert.equal(result.headers["cache-control"], "no-store");
    return result.json() as { id: string; credential: string };
  }
  const writer = await issue(true);
  const readonly = await issue(false);
  const listed = (await request("GET", credentialPath, owner)).json();
  assert.equal(listed.length, 2);
  assert.ok(
    listed.every(
      (entry: object) => !("credential" in entry) && !("digest" in entry),
    ),
  );

  const board = (
    await request("GET", base + "/board", readonly.credential)
  ).json();
  assert.equal(board.cards.length, 0);
  assert.equal(
    (await request("GET", otherBase + "/board", writer.credential)).statusCode,
    401,
  );
  assert.equal(
    (await request("GET", base + "/board", integration.beta)).statusCode,
    401,
  );
  assert.equal((await request("GET", base + "/board", owner)).statusCode, 401);
  assert.equal(
    (await request("GET", credentialPath, writer.credential)).statusCode,
    401,
  );

  const initial = {
    version: board.version,
    columnId: board.columns[0].id,
    title: "Probar el filtro",
    description: "Filtrar por prioridad.",
    priority: "high",
  };
  assert.equal(
    (await request("POST", base + "/cards", readonly.credential, initial))
      .statusCode,
    403,
  );
  const create = await request(
    "POST",
    base + "/cards",
    writer.credential,
    initial,
  );
  assert.equal(create.statusCode, 201, create.body);
  const { card, version } = create.json();
  assert.equal(card.description, initial.description);
  assert.equal(card.number, 1);
  assert.ok(!("id" in card));
  assert.deepEqual(
    (await request("GET", base + "/cards/1", readonly.credential)).json(),
    { card, version },
  );
  const overview = (
    await request("GET", base + "/board", readonly.credential)
  ).json();
  assert.ok(!("description" in overview.cards[0]));
  assert.ok(!("members" in overview));

  const otherBoard = (
    await request("GET", "/v1/admin/projects/" + other + "/board", owner)
  ).json();
  const move = base + "/cards/1/move";
  assert.equal(
    (
      await request("POST", move, writer.credential, {
        version,
        columnId: otherBoard.columns[0].id,
      })
    ).statusCode,
    404,
  );
  const changes = await Promise.all(
    board.columns.slice(1, 3).map((column: { id: string }) =>
      request("POST", move, writer.credential, {
        version,
        columnId: column.id,
      }),
    ),
  );
  assert.deepEqual(
    changes.map((change) => change.statusCode).sort(),
    [200, 409],
  );
  const panelBoard = (await request("GET", adminPath + "/board", owner)).json();
  assert.equal(
    panelBoard.cards[0].columnId,
    changes.find((change) => change.statusCode === 200)?.json().card.columnId,
  );
  assert.equal(
    (
      await pool.query(
        "SELECT FROM audit WHERE project=$1 AND action='codex.card.move'",
        [project],
      )
    ).rowCount,
    1,
  );

  assert.equal(
    (
      await request(
        "DELETE",
        "/v1/admin/projects/" + other + "/codex-credentials/" + writer.id,
        owner,
      )
    ).statusCode,
    204,
  );
  assert.equal(
    (await request("GET", base + "/cards/1", writer.credential)).statusCode,
    200,
  );
  assert.equal(
    (await request("DELETE", credentialPath + "/" + writer.id, owner))
      .statusCode,
    204,
  );
  assert.equal(
    (await request("GET", base + "/board", writer.credential)).statusCode,
    401,
  );
  assert.equal(
    (await request("GET", base + "/board", readonly.credential)).statusCode,
    200,
  );
  await pool.query("UPDATE projects SET kanban=false WHERE key=$1", [project]);
  assert.equal(
    (await request("GET", base + "/board", readonly.credential)).statusCode,
    403,
  );
});

test("Private development and deployment dependencies follow the live project graph", async () => {
  type Board = import("../apps/api/board-contracts.ts").Board;
  const project = "demo-links";
  const panel = "/v1/admin/projects/" + project;
  const api = "/v1/codex/projects/" + project;
  const path = panel + "/board";
  const request = (
    method: HTTPMethods,
    url: string,
    auth: string,
    data?: object,
  ) => req(method, url, auth, data, "192.0.2.27");
  await pool.query(
    "INSERT INTO projects(key,name,origin,board_shared,public_read) VALUES ($1,'Demo Links','https://links.example.org',true,true)",
    [project],
  );
  await pool.query(
    "INSERT INTO members(project,admin,role) SELECT $1,id,'reader' FROM admins WHERE discord_id=$2",
    [project, readerId],
  );
  const issue = async (canWrite: boolean) =>
    (
      await request("POST", panel + "/codex-credentials", owner, {
        name: "Release demo",
        canWrite,
      })
    ).json().credential as string;
  const writer = await issue(true),
    readonly = await issue(false);
  const load = async () => (await request("GET", path, owner)).json() as Board;
  let board = await load();
  const lane = (stage: string) =>
    board.columns.find((c) => c.stage === stage)!.id;
  const find = (number: number) =>
    board.cards.find((c) => c.number === number)!;
  const change = async (command: object, expected = 200, auth = owner) => {
    const result = await request("POST", path + "/changes", auth, {
      version: board.version,
      ...command,
    });
    assert.equal(result.statusCode, expected, result.body);
    if (expected === 200) board = result.json();
    else assert.deepEqual(await load(), board);
  };
  const move = (number: number, stage: string, expected = 200) =>
    change(
      {
        type: "card.move",
        id: find(number).id,
        columnId: lane(stage),
        beforeId: null,
      },
      expected,
    );
  const development = (number: number) => ({
    id: find(number).id,
    kind: "development",
  });
  const deployment = (number: number) => ({
    id: find(number).id,
    kind: "deployment",
  });
  const fields = {
    description: "",
    assignee: null,
    priority: "medium",
    columnId: lane("backlog"),
  };
  const edit = (number: number, requirements: object[]) => ({
    type: "card.update",
    ...fields,
    id: find(number).id,
    title: find(number).title,
    beforeId: null,
    requirements,
  });
  const create = { type: "card.create", ...fields, title: "Base privada" };
  await change(create);
  await change(
    { ...create, columnId: lane("in_review"), requirements: [development(1)] },
    400,
  );
  await change({
    ...create,
    title: "Intermedia",
    requirements: [development(1)],
  });
  await change({
    ...create,
    title: "Final",
    publicTitle: "Vista rápida",
    requirements: [development(2), deployment(1)],
  });
  const foreign = (
    await pool.query(
      "SELECT id FROM board_cards WHERE project='legacy' LIMIT 1",
    )
  ).rows[0];
  await change(edit(1, [{ id: foreign.id, kind: "development" }]), 400);
  await change(edit(1, [development(1)]), 400);
  await change(edit(2, [development(1), development(1)]), 400);
  await change(edit(1, [deployment(3)]), 400);
  await change(edit(2, []), 403, reader);
  await change({ type: "card.delete", id: find(1).id }, 400);
  await change(
    { ...edit(2, [development(1)]), columnId: lane("in_review") },
    400,
  );
  await move(2, "done", 400);
  const publicBoard = await request(
    "GET",
    "/v1/projects/" + project + "/board",
    "",
  );
  assert.equal(publicBoard.statusCode, 200, publicBoard.body);
  assert.match(publicBoard.body, /Vista rápida/);
  assert.doesNotMatch(
    publicBoard.body,
    /requirements|dependents|deployedRevision|Base privada/,
  );
  const summary = (await request("GET", api + "/board", readonly)).json() as {
    cards: Array<{ number: number; dependents: object[] }>;
  };
  assert.deepEqual(summary.cards.find((c) => c.number === 1)?.dependents, [
    { number: 2, kind: "development", pending: true },
    { number: 3, kind: "deployment", pending: true },
  ]);
  const path3 = api + "/cards/3";
  const codexMove = await request("POST", path3 + "/move", writer, {
    version: board.version,
    columnId: lane("in_progress"),
  });
  assert.equal(codexMove.statusCode, 400, codexMove.body);
  await change({
    type: "column.create",
    title: "Descarte",
    color: "slate",
    stage: "discarded",
  });
  await move(1, "discarded");
  await move(2, "in_progress", 400);
  await move(1, "done");
  await move(2, "done");
  // A deployment-only requirement must not block development or review.
  assert.deepEqual(
    find(3).requirements.filter((r) => r.pending),
    [{ ...deployment(1), pending: true }],
  );
  await change({
    type: "column.create",
    title: "Preparación",
    color: "blue",
    stage: "refinement",
  });
  await move(3, "refinement");
  const note = async (action: string, expected = 200) => {
    const response = await request("POST", path3 + "/" + action, writer, {
      version: board.version,
      text: "Entrega verificada",
    });
    assert.equal(response.statusCode, expected, response.body);
    if (expected === 200) board = await load();
    else assert.deepEqual(await load(), board);
  };
  await note("plan");
  await move(3, "in_progress");
  await move(1, "backlog");
  assert.ok(find(3).requirements.every((r) => r.pending));
  await note("result", 400);
  await move(1, "in_review");
  await move(1, "done");
  await note("result");
  await move(1, "backlog");
  await note("close", 400);
  await move(1, "in_review");
  await move(1, "done");
  await note("close");
  const preflight = async (expected: number) => {
    const result = await request("GET", path3 + "/deploy-check", readonly);
    assert.equal(result.statusCode, expected, result.body);
    if (expected === 200) assert.equal(result.json().version, board.version);
  };
  const confirm = async (
    number: number,
    expected: number,
    access = writer,
    version = board.version,
  ) => {
    const result = await request(
      "POST",
      api + "/cards/" + number + "/deployed",
      access,
      { version, revision: "build-72" },
    );
    assert.equal(result.statusCode, expected, result.body);
    if (expected === 200) {
      assert.equal(result.json().version, version + 1);
      board = await load();
      assert.equal(find(number).deployedRevision, "build-72");
    } else assert.deepEqual(await load(), board);
  };
  await preflight(400);
  await confirm(3, 400);
  await confirm(1, 403, readonly);
  await confirm(1, 401, integration.beta);
  await confirm(1, 409, writer, board.version - 1);
  await confirm(1, 200);
  await preflight(200);
  await confirm(3, 200);
  await move(1, "in_review");
  assert.equal(find(1).deployedRevision, null);
  await move(1, "done");
  await preflight(400);
  assert.equal(
    (await request("GET", path3, readonly))
      .json()
      .card.requirements.find(
        (edge: { kind: string }) => edge.kind === "deployment",
      ).pending,
    true,
  );
  const race = await Promise.all(
    [[], [development(1)]].map((requirements) =>
      request("POST", path + "/changes", owner, {
        version: board.version,
        ...edit(2, requirements),
      }),
    ),
  );
  assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 409]);
  board = await load();
  await change(edit(3, []));
  assert.equal(find(3).deployedRevision, null);
  await change(edit(2, []));
  await change({ type: "card.delete", id: find(1).id });
});

test("Codex records an approved result and closes the reviewed card with evidence", async () => {
  const project = "legacy";
  const panel = "/v1/admin/projects/" + project;
  const path = panel + "/board";
  const codex = "/v1/codex/projects/" + project;
  const request = (
    method: HTTPMethods,
    url: string,
    access: string,
    payload?: object,
  ) => req(method, url, access, payload, "192.0.2.12");
  type Board = import("../apps/api/board-contracts.ts").Board;
  async function checked(
    method: HTTPMethods,
    url: string,
    access: string,
    status: number,
    payload?: object,
  ) {
    const response = await request(method, url, access, payload);
    assert.equal(response.statusCode, status, response.body);
    return response.json();
  }
  let board: Board = await checked("GET", path, owner, 200);
  assert.deepEqual(
    board.columns.map((column) => [column.title, column.stage]),
    [
      ["Ideas", "ideas"],
      ["Backlog", "backlog"],
      ["Refinamiento", "refinement"],
      ["En curso", "in_progress"],
      ["En revisión", "in_review"],
      ["Terminado", "done"],
      ["Descartado", "discarded"],
    ],
  );
  const [ideas, backlog, refinement, active, review, done, discarded] =
    board.columns;
  const currentDevelopment = async (id: string) =>
    (
      await pool.query(
        "SELECT development FROM requests WHERE project=$1 AND id=$2",
        [project, id],
      )
    ).rows[0].development;
  const oldRequest = board.cards[0].requestId!;
  assert.equal(await currentDevelopment(oldRequest), "backlog");

  const suggestion = (
    await pool.query<{ id: string }>(
      "INSERT INTO requests(project,client_id,title,description,moderation) VALUES($1,gen_random_uuid(),'Filtro de ejemplo','Filtrar por prioridad','approved') RETURNING id",
      [project],
    )
  ).rows[0];
  const personal = {
    columnId: ideas.id,
    title: "Idea propia",
    description: "Un tablero de ejemplo",
    priority: "medium",
    assignee: null,
  };
  async function change(fields: object, status = 200) {
    const response = await checked("POST", path + "/changes", owner, status, {
      ...fields,
      version: board.version,
    });
    if (status === 200) board = response;
  }
  await change({ type: "card.create", ...personal });
  const markdownPlan = "## Implementación\n\n- Verificar el tablero";
  await change({ type: "card.create", ...personal, plan: markdownPlan }, 400);
  await change({
    type: "card.create",
    ...personal,
    columnId: refinement.id,
    title: "Tarjeta con plan manual",
    plan: markdownPlan,
  });
  assert.equal(
    board.cards.find((card) => card.title === "Tarjeta con plan manual")?.plan,
    markdownPlan,
  );
  await change({
    type: "card.create",
    ...personal,
    title: "Idea sugerida",
    requestId: suggestion.id,
  });
  let card = board.cards.find((card) => card.requestId === suggestion.id)!;
  const move = (target: typeof ideas, status = 200) =>
    change(
      { type: "card.move", id: card.id, columnId: target.id, beforeId: null },
      status,
    );
  await move(backlog);
  assert.equal(await currentDevelopment(suggestion.id), "planned");
  await move(refinement);
  await move(active, 400);

  const { credential } = await checked(
    "POST",
    panel + "/codex-credentials",
    owner,
    201,
    {
      name: "Demo del flujo",
      canWrite: true,
    },
  );
  const cardPath = codex + "/cards/" + card.number;
  const note = (
    action: "plan" | "result" | "close",
    text: string,
    status: number,
  ) =>
    checked("POST", cardPath + "/" + action, credential, status, {
      version: board.version,
      text,
    });
  const draft = await note("plan", "Implementar el filtro y verificarlo.", 200);
  assert.equal(draft.card.planApproved, false);
  const before = await checked("GET", cardPath, credential, 200);
  assert.equal(before.card.stage, "refinement");
  board = await checked("GET", path, owner, 200);
  await checked("POST", cardPath + "/move", credential, 403, {
    version: board.version,
    columnId: active.id,
  });
  await note("result", "Resultado sin aprobar", 400);
  await note("close", "Entrega prematura", 400);
  await move(active);
  assert.equal(await currentDevelopment(suggestion.id), "in_progress");
  card = board.cards.find((item) => item.id === card.id)!;
  assert.equal(card.planApproved, true);
  await change(
    {
      type: "card.update",
      id: card.id,
      ...personal,
      columnId: active.id,
      title: card.title,
      plan: markdownPlan,
      beforeId: null,
    },
    400,
  );
  await change({
    type: "card.update",
    id: card.id,
    ...personal,
    columnId: active.id,
    title: card.title,
    description: "Nuevo alcance",
    beforeId: null,
  });
  await note("result", "Trabajo del alcance anterior", 400);
  await move(refinement);
  await note("plan", "Implementar el nuevo alcance y probarlo.", 200);
  board = await checked("GET", path, owner, 200);
  await move(active);

  const result = await note(
    "result",
    "El filtro funciona. Pruebas locales exitosas.",
    200,
  );
  assert.equal(result.card.stage, "in_review");
  assert.equal(result.card.columnId, review.id);
  assert.equal(
    result.card.result,
    "El filtro funciona. Pruebas locales exitosas.",
  );
  assert.equal(await currentDevelopment(suggestion.id), "in_review");
  board = await checked("GET", path, owner, 200);
  await checked("POST", cardPath + "/move", credential, 403, {
    version: board.version,
    columnId: done.id,
  });
  await change({
    type: "column.update",
    id: done.id,
    title: "Entregado",
    color: done.color,
  });
  const { credential: readOnly } = await checked(
    "POST",
    panel + "/codex-credentials",
    owner,
    201,
    { name: "Consulta del flujo", canWrite: false },
  );
  const closure = { version: board.version, text: "Publicación verificada." };
  await checked("POST", cardPath + "/close", readOnly, 403, closure);
  await checked(
    "POST",
    cardPath.replace("/projects/legacy/", "/projects/codex-alpha/") + "/close",
    credential,
    401,
    closure,
  );
  const closed = await note("close", "Publicación verificada.", 200);
  assert.equal(closed.card.stage, "done");
  assert.equal(closed.card.columnId, done.id);
  assert.equal(
    closed.card.result,
    result.card.result + "\n\nPublicación verificada.",
  );
  await note("close", "Publicación verificada.", 409);
  board = await checked("GET", path, owner, 200);
  await note("close", "Publicación verificada.", 400);
  assert.equal(await currentDevelopment(suggestion.id), "done");
  await move(discarded);
  assert.equal(await currentDevelopment(suggestion.id), "backlog");
});
