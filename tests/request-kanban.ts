import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { KanbanItem } from "../packages/sdk/src/contracts.ts";

export async function checkRequestKanban(
  app: FastifyInstance,
  pool: Pool,
  owner: string,
  foreignCredential: string,
) {
  const base = "/v1/projects/kanban-demo";
  const remoteAddress = "192.0.2.105";
  const created = await app.inject({
    remoteAddress,
    method: "POST",
    url: "/v1/admin/projects",
    headers: {
      cookie: "__Host-evolv_admin=" + owner,
      origin: process.env.ADMIN_ORIGIN,
    },
    payload: {
      key: "kanban-demo",
      name: "Demo Kanban",
      origin: "https://kanban.example.org",
    },
  });
  assert.equal(created.statusCode, 201);
  const { credential } = created.json();
  const signIn = async (url: string, key: string) =>
    (
      await app.inject({
        remoteAddress,
        method: "POST",
        url: url + "/session",
        headers: { authorization: "Bearer " + key },
        payload: { subject: "demo-reader" },
      })
    ).json().accessToken as string;
  const accessToken = await signIn(base, credential);
  const foreignSession = await signIn("/v1/projects/beta", foreignCredential);
  const read = async (path: string, access?: string, status = 200) => {
    const response = await app.inject({
      remoteAddress,
      url: base + path,
      headers: access ? { authorization: "Bearer " + access } : {},
    });
    assert.equal(response.statusCode, status, response.body);
    return response.json();
  };
  const items = (stage: string, extra = ""): Promise<KanbanItem[]> =>
    read("/request-kanban?development=" + stage + extra, accessToken);

  assert.equal((await read("/config")).requestKanban, true);
  const path = "/request-kanban?development=planned";
  await read(path, undefined, 401);
  await read(path, credential, 401);
  await read("/request-kanban", accessToken, 400);
  await read(path + "&mine=true", accessToken, 400);

  await pool.query(`
    INSERT INTO projects(key,name,origin,board_shared) VALUES ('kanban-other','Other','https://other.example.org',true);
    INSERT INTO board_columns(project,position,title,color,workflow_stage)
      VALUES ('kanban-demo',4,'Archive','rose','discarded');
    INSERT INTO requests(project,client_id,title,description,moderation,category,created,development)
      VALUES
      ('kanban-demo',gen_random_uuid(),'Linked','Blue','approved','idea','2025-01-01','backlog'),
      ('kanban-demo',gen_random_uuid(),'Unlinked','Green','approved','bug','2025-01-02','planned'),
      ('kanban-demo',gen_random_uuid(),'Private','Pending','pending','bug','2025-01-03','planned'),
      ('kanban-other',gen_random_uuid(),'Foreign','Green','approved','bug','2025-01-04','planned');
    INSERT INTO requests(project,client_id,title,description,moderation,duplicate_of,development)
      SELECT project,gen_random_uuid(),'Duplicate','Blue','approved',id,'planned' FROM requests
      WHERE project='kanban-demo' AND title='Linked';
    INSERT INTO votes(project,request,identity)
      SELECT r.project,r.id,i.id FROM requests r JOIN identities i ON i.project=r.project
      WHERE r.project='kanban-demo' AND r.title='Linked';
    INSERT INTO board_cards(project,number,column_id,position,title,description,priority,request_id,public_title,created)
      SELECT c.project,v.n,c.id,v.n,'Internal name','Internal description','low',r.id,v.shared,'2025-01-05'
      FROM board_columns c CROSS JOIN (VALUES
        (1,'Second title'),(2,'Public title'),(3,'  '),(4,NULL)
      ) AS v(n,shared)
      LEFT JOIN requests r ON r.project=c.project AND r.title='Linked' AND v.n=1
      WHERE c.project='kanban-demo' AND c.workflow_stage='backlog';
    INSERT INTO board_cards(project,number,column_id,position,title,priority,public_title)
      SELECT project,1,id,1,'Internal name','low','Foreign card' FROM board_columns
      WHERE project='kanban-other' AND workflow_stage='backlog';
  `);
  const initial = await items("planned");
  assert.equal(initial.length, 2);
  const [first, second] = initial;
  assert.ok(first.kind === "request" && second.kind === "request");
  assert.equal(first.request.title, "Unlinked");
  assert.equal(second.request.title, "Linked");
  assert.equal(second.request.votes, 1);
  assert.equal(second.request.voted, true);
  await pool.query(
    "UPDATE projects SET board_shared=true,public_read=true WHERE key='kanban-demo'",
  );
  const card = { kind: "card", title: "Public title" };
  assert.deepEqual(await items("planned"), [card, first, second]);
  assert.deepEqual(await items("planned", "&sort=votes"), [
    second,
    card,
    first,
  ]);
  assert.deepEqual(await items("planned", "&limit=1&offset=1"), [first]);
  assert.deepEqual(await items("planned", "&category=idea"), [second]);
  assert.deepEqual(await items("planned", "&q=blue"), [second]);
  assert.deepEqual(await items("planned", "&q=PUBLIC"), [card]);
  assert.deepEqual(await items("planned", "&q=internal"), []);
  assert.deepEqual((await read(path))[0], card);
  await read(path, owner, 401);
  await read(path, foreignSession, 401);
  assert.equal((await read("/requests")).length, 2);

  const move = (stage: string) =>
    pool.query(
      `UPDATE board_cards b SET column_id=c.id FROM board_columns c
       WHERE b.project='kanban-demo' AND c.project=b.project AND c.workflow_stage=$1
       AND b.number IN (1,2)`,
      [stage],
    );
  await move("done");
  assert.deepEqual(await items("done"), []);
  await move("discarded");
  assert.deepEqual(await items("backlog"), []);
  assert.deepEqual(await items("planned"), [first]);
  await move("in_review");
  assert.deepEqual(await items("in_review"), [
    card,
    { ...second, request: { ...second.request, development: "in_review" } },
  ]);
  await pool.query("UPDATE projects SET kanban=false WHERE key='kanban-demo'");
  assert.equal((await items("in_review")).length, 1);
  await pool.query(
    "UPDATE projects SET requests=false WHERE key='kanban-demo'",
  );
  await read(path, accessToken, 403);
}
