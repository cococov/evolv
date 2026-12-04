#!/usr/bin/env bash
set -euo pipefail
mkdir -p .local
work=$(mktemp -d "$PWD/.local/operations-XXXXXX")
cleanup() {
  if [[ -f "$work/pg/postmaster.pid" ]]; then pg_ctl -D "$work/pg" -m fast -w stop >/dev/null; fi
  rm -rf "$work"
}
trap cleanup EXIT
export PGHOST="$work" PGPORT=55435 PGUSER=evolv
initdb -D "$work/pg" -U evolv --auth-local=trust --auth-host=reject --encoding=UTF8 --locale=C >/dev/null
pg_ctl -D "$work/pg" -l "$work/postgres.log" -o "-c listen_addresses='' -k \"$work\" -p $PGPORT" -w start >/dev/null
createdb fixture
encoded=$(node -e 'process.stdout.write(encodeURIComponent(process.env.PGHOST))')
export DATABASE_URL="postgresql://evolv@localhost/fixture?host=$encoded&port=$PGPORT"
export DISCORD_OWNER_ID=100000000000000001 DISCORD_CLIENT_ID=100000000000000003 ADMIN_ORIGIN=https://panel.example.org
APP_DB_PASSWORD=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')
export APP_DB_PASSWORD
node scripts/production-setup.ts
psql -d fixture -v ON_ERROR_STOP=1 -q <<'SQL'
INSERT INTO projects(key,name,origin) VALUES ('gamma','Demo Gamma','https://gamma.example.org');
INSERT INTO identities(project,source,subject) VALUES('gamma','accounts','demo-person');
INSERT INTO feedback_items(project,author,client_id,category,title,description) SELECT project,id,gen_random_uuid(),'idea','Colecciones','Agrupar vistas' FROM identities WHERE project='gamma';
SQL
pg_dump -Fc -f "$work/snapshot.dump" fixture
createdb recovered
pg_restore --exit-on-error --no-owner --no-acl -d recovered "$work/snapshot.dump"
export DATABASE_URL="postgresql://evolv@localhost/recovered?host=$encoded&port=$PGPORT"
node scripts/production-setup.ts
printf '%s\n' '{"project":"gamma","source":"accounts","subject":"demo-person"}' > "$work/selector.json"
node scripts/participant-data.ts export "$work/selector.json" "$work/export.json"
node -e 'const assert=require("node:assert/strict");const fs=require("node:fs");const f=process.argv[1];const row=JSON.parse(fs.readFileSync(f));assert.equal(row.feedback[0].title,"Colecciones");assert.equal(fs.statSync(f).mode&0o777,0o600)' "$work/export.json"
node scripts/participant-data.ts erase "$work/selector.json"
test "$(psql -d recovered -Atc "SELECT count(*) FROM identities WHERE project='gamma'")" = 0
test "$(psql -d fixture -Atc "SELECT count(*) FROM identities WHERE project='gamma'")" = 1
export DATABASE_URL="postgresql://evolv_app@localhost/recovered?host=$encoded&port=$PGPORT"
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,hash,token} from './apps/api/db.ts';
import {createApi} from './apps/api/app.ts';
const access=token();await pool.query("INSERT INTO admin_sessions SELECT $1,id,now()+interval '10 minutes',discord_id FROM admins WHERE owner",[hash(access)]);
const headers={origin:process.env.ADMIN_ORIGIN,cookie:'__Host-evolv_admin='+access};const app=await createApi();
const board=await app.inject({url:'/v1/admin/projects/gamma/board',headers});assert.equal(board.statusCode,200);assert.equal(board.json().columns.length,4);
const member=await app.inject({url:'/v1/admin/projects/gamma/members',method:'POST',headers,payload:{version:0,role:'reader',discordId:'100000000000000002',name:'Lector Gamma'}});assert.equal(member.statusCode,200);
const project=await app.inject({url:'/v1/admin/projects',method:'POST',headers,payload:{key:'omega',name:'Demo Omega',origin:'https://omega.example.org'}});assert.equal(project.statusCode,201);
const base='/v1/projects/omega';
const admin='/v1/admin/projects/omega';
const session=await app.inject({url:base+'/session',method:'POST',headers:{authorization:'Bearer '+project.json().credential},payload:{subject:'demo-participant'}});
assert.equal(session.statusCode,200,session.body);
const participant={authorization:'Bearer '+session.json().accessToken};
const suggestion=await app.inject({url:base+'/requests',method:'POST',headers:participant,payload:{title:'Demo suggestion',description:'Verify the restricted application role.',clientId:randomUUID()}});
assert.equal(suggestion.statusCode,201,suggestion.body);
const detail='/requests/'+suggestion.json().id;
const approved=await app.inject({url:admin+detail+'/moderation',method:'PUT',headers,payload:{moderation:'approved'}});
assert.equal(approved.statusCode,204,approved.body);
const staffReply=await app.inject({url:admin+detail+'/staff-comments',method:'POST',headers,payload:{body:'Demo reply'}});
assert.equal(staffReply.statusCode,204,staffReply.body);
const reply=await app.inject({url:base+detail+'/comments',method:'POST',headers:participant,payload:{body:'Demo participant comment',clientId:randomUUID()}});
assert.equal(reply.statusCode,200,reply.body);
const blocked=await app.inject({url:admin+'/request-comment-blocks/'+reply.json().id,method:'PUT',headers,payload:{blocked:true}});
assert.equal(blocked.statusCode,204,blocked.body);
const discussion=await app.inject({url:base+detail+'/discussion',headers:participant});
assert.equal(discussion.statusCode,200,discussion.body);
assert.equal(discussion.json().blocked,true);
assert.equal(discussion.json().comments.find(comment=>comment.staff)?.body,'Demo reply');
const kanban=await app.inject({url:base+'/requests?moderation=approved&development=backlog',headers:participant});
assert.equal(kanban.statusCode,200,kanban.body);
assert.equal(kanban.json()[0]?.id,suggestion.json().id);
const notices=await app.inject({url:base+'/request-notifications',headers:participant});
assert.equal(notices.statusCode,200,notices.body);
assert.equal(notices.json().items[0]?.kind,'approved');
const settings=await app.inject({url:'/v1/admin/projects/omega/settings',headers});assert.equal(settings.statusCode,200);
const removed=await app.inject({url:'/v1/admin/projects/omega',method:'DELETE',headers,payload:{instanceId:settings.json().instanceId,version:settings.json().settings.version}});assert.equal(removed.statusCode,204);
assert.equal((await app.inject({url:'/v1/admin/projects/gamma/board',headers})).statusCode,200);
await app.close();await pool.end();
JS
printf '%s\n' 'Verified database restore, participant export and erasure, and application role.'
