#!/usr/bin/env bash
# Uses an isolated Compose project, without host ports or a shared volume.
set -euo pipefail
export ADMIN_ORIGIN=https://evolv.example.org
POSTGRES_PASSWORD=$(openssl rand -hex 32)
APP_DB_PASSWORD=$(openssl rand -hex 32)
BOOTSTRAP_OWNER_PASSWORD=$(openssl rand -hex 32)
export POSTGRES_PASSWORD APP_DB_PASSWORD BOOTSTRAP_OWNER_PASSWORD
compose=(docker compose -f compose.yaml -p "evolv-test-$$")
shared_network_id=""
cleanup() {
  "${compose[@]}" down --volumes --remove-orphans
  if [[ -n "$shared_network_id" ]]; then docker network rm "$shared_network_id"; fi
}
trap cleanup EXIT
"${compose[@]}" up --build --wait --wait-timeout 150

# Pass the test login only to this exec process. The application service has no bootstrap secret.
verify() {
  "${compose[@]}" exec -T -e BOOTSTRAP_OWNER_PASSWORD -e "MODE=$1" app node --input-type=module <<'JS'
import assert from 'node:assert/strict';
const base = 'http://localhost:3000';
const origin = process.env.ADMIN_ORIGIN;
const panel = await fetch(base);
assert.equal(panel.status, 200);
assert.match(await panel.text(), /app\.js/);
assert.equal((await fetch(base+'/app.js')).status, 200);
assert.equal((await fetch(base+'/healthz')).status, 200);
const login = await fetch(base+'/v1/admin/session', {
  method: 'POST', headers: {Origin:origin,'Content-Type':'application/json'},
  body:JSON.stringify({login:'owner',password:process.env.BOOTSTRAP_OWNER_PASSWORD})
});
assert.equal(login.status, 200);
const headers = {Origin:origin,Authorization:'Bearer '+(await login.json()).accessToken};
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
JS
}
EVOLV_CREDENTIAL=$(verify fresh)
"${compose[@]}" down
# Subsequent deployments use the stored password hash.
saved_password=$BOOTSTRAP_OWNER_PASSWORD
unset BOOTSTRAP_OWNER_PASSWORD
export EVOLV_SHARED_NETWORK="evolv-integration-test-$$"
shared_network_id=$(docker network create --driver bridge --internal "$EVOLV_SHARED_NETWORK")
compose+=(-f deploy/compose.shared.yaml)
"${compose[@]}" up --wait --wait-timeout 150
export BOOTSTRAP_OWNER_PASSWORD=$saved_password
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
