#!/usr/bin/env bash
# Uses an isolated Compose project, without host ports or a shared volume.
set -euo pipefail
export ADMIN_ORIGIN=https://evolv.example.org
POSTGRES_PASSWORD=$(openssl rand -hex 32)
APP_DB_PASSWORD=$(openssl rand -hex 32)
DISCORD_OWNER_ID=100000000000000001
DISCORD_CLIENT_ID=100000000000000003
export POSTGRES_PASSWORD APP_DB_PASSWORD DISCORD_OWNER_ID DISCORD_CLIENT_ID
compose=(docker compose -f compose.yaml -p "evolv-test-$$")
shared_network_id=""
cleanup() {
  "${compose[@]}" down --volumes --remove-orphans
  if [[ -n "$shared_network_id" ]]; then docker network rm "$shared_network_id"; fi
}
trap cleanup EXIT
"${compose[@]}" up --build --wait --wait-timeout 150

# The isolated database supplies a session fixture for the test owner.
verify() {
  "${compose[@]}" exec -T -e "MODE=$1" app node --input-type=module <<'JS'
import assert from 'node:assert/strict';
const base = 'http://localhost:3000';
const origin = process.env.ADMIN_ORIGIN;
const panel = await fetch(base);
assert.equal(panel.status, 200);
assert.match(await panel.text(), /app\.js/);
assert.equal((await fetch(base+'/app.js')).status, 200);
assert.equal((await fetch(base+'/healthz')).status, 200);
const login=await fetch(base+'/v1/admin/auth/discord',{redirect:'manual'});
assert.equal(new URL(login.headers.get('location')).origin, 'https://discord.com');
const {pool, token, hash} = await import('./apps/api/db.ts');
const access=token();
const session=await pool.query("INSERT INTO admin_sessions (digest,admin,expires,discord_id) SELECT $1,id,now()+interval '1 hour',discord_id FROM admins WHERE owner AND discord_id=$2",[hash(access),'100000000000000001']);
assert.equal(session.rowCount,1);
await pool.end();
const headers = {Origin:origin,Cookie:'__Host-evolv_admin='+access};
const url = base+'/v1/admin/projects';
const projects = await fetch(url,{headers});
assert.equal(projects.status,200);
const keys = (await projects.json()).map(p=>p.key);
if(process.env.MODE==='fresh') {
  assert.deepEqual(keys,[]);
  const created = await fetch(url,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({key:'demo',name:'Demo',origin:'https://demo.example.org'})});
  assert.equal(created.status,201);
  process.stdout.write((await created.json()).credential);
} else {
  assert.deepEqual(keys,['demo']);
}
const asset = await fetch(base+'/v1/projects/demo/embed/v1/roadmap.js', {headers:{Origin:'https://demo.example.org'}});
assert.equal(asset.status, 200);
assert.match(asset.headers.get('content-type'), /application\/javascript/);
assert.equal(asset.headers.get('access-control-allow-origin'), 'https://demo.example.org');
assert.match(await asset.text(), /mountEvolv/);

JS
}
EVOLV_CREDENTIAL=$(verify fresh)
"${compose[@]}" down
# The owner mapping survives subsequent deployments.
unset DISCORD_OWNER_ID
export EVOLV_SHARED_NETWORK="evolv-integration-test-$$"
shared_network_id=$(docker network create --driver bridge --internal "$EVOLV_SHARED_NETWORK")
compose+=(-f deploy/compose.shared.yaml)
"${compose[@]}" up --wait --wait-timeout 150
verify persisted

# Probe as a consumer attached only to the exchange network.
app_id=$("${compose[@]}" ps -q app)
test "$(docker network inspect "$shared_network_id" --format '{{len .Containers}}')" = 1
image=$(docker inspect "$app_id" --format '{{.Image}}')
EVOLV_CREDENTIAL="$EVOLV_CREDENTIAL" docker run --rm -i --network "$EVOLV_SHARED_NETWORK" -e EVOLV_CREDENTIAL "$image" node --input-type=module <<'JS'
import assert from 'node:assert/strict';
const base = 'http://evolv-api:3000';
assert.equal((await fetch(base+'/healthz')).status, 200);
const session = await fetch(base+'/v1/projects/demo/session', {
  method:'POST',
  headers:{Authorization:'Bearer '+process.env.EVOLV_CREDENTIAL,'Content-Type':'application/json'},
  body:JSON.stringify({subject:'demo-consumer-user'})
});
assert.equal(session.status,200);
assert.ok((await session.json()).accessToken);
JS
