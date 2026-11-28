import { mkdir, readFile, writeFile, access, chmod } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { migrate } from "../apps/api/migrations.ts";
import { seedDemoBoard } from "./demo-board.ts";
import { demoPorts } from "../apps/demo/ports.ts";
const ports = demoPorts();
const dir = resolve(".local");
await mkdir(dir, { recursive: true, mode: 0o700 });
await chmod(dir, 0o700);
const exists = async (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );
const pgDir = dir + "/postgres";
if (!(await exists(pgDir + "/PG_VERSION")))
  execFileSync(
    "initdb",
    [
      "-D",
      pgDir,
      "-U",
      "evolv",
      "--auth-local=trust",
      "--auth-host=reject",
      "--encoding=UTF8",
      "--locale=C",
    ],
    { stdio: "ignore" },
  );
if (!(await exists(pgDir + "/postmaster.pid")) || !alive())
  execFileSync(
    "pg_ctl",
    [
      "-D",
      pgDir,
      "-l",
      dir + "/postgres.log",
      "-o",
      `-c listen_addresses='' -k "${dir}" -p 55432`,
      "-w",
      "start",
    ],
    { stdio: "ignore" },
  );
function alive() {
  try {
    execFileSync("pg_ctl", ["-D", pgDir, "status"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const url =
  "postgresql://evolv@localhost/postgres?port=55432&host=" +
  encodeURIComponent(dir);
process.env.DATABASE_URL = url;
const { pool, transaction, hash, token } = await import("../apps/api/db.ts");
const credPath = dir + "/demo.json";
if (!(await exists(credPath)))
  await writeFile(
    credPath,
    JSON.stringify(
      {
        alphaPassword: token(),
        alphaCredential: token(),
        betaCredential: token(),
      },
      null,
      2,
    ),
    { mode: 0o600, flag: "wx" },
  );
const previousRuntime = await readFile(dir + "/runtime.env", "utf8").catch(
  (error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return "";
  },
);
const previousPorts = demoPorts(
  /^EVOLV_DEMO_PORT=(\d+)$/m.exec(previousRuntime)?.[1] ?? "4099",
);
const cfg = JSON.parse(await readFile(credPath, "utf8"));
await transaction(async (c) => {
  await migrate(c);
  for (const [project, name, port] of [
    ["alpha", "Demo Alpha", ports.alpha],
    ["beta", "Demo Beta", ports.beta],
  ] as const) {
    await c.query(
      `INSERT INTO projects(key,name,origin) VALUES($1,$2,$3) ON CONFLICT(key) DO UPDATE SET origin=excluded.origin,settings_version=projects.settings_version+1 WHERE projects.origin=$4 AND projects.origin<>excluded.origin`,
      [
        project,
        name,
        "http://localhost:" + port,
        "http://localhost:" + previousPorts[project],
      ],
    );
    await seedDemoBoard(c, project);
    await c.query(
      "INSERT INTO integrations(digest,project,source) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
      [hash(cfg[project + "Credential"]), project, "accounts"],
    );
  }
  for (const [login, id] of [
    ["owner", process.env.DISCORD_OWNER_ID],
    ["reader", process.env.DISCORD_READER_ID],
  ]) {
    await c.query(
      "INSERT INTO admins(login,discord_id,owner) VALUES($1,$2,$3) ON CONFLICT(login) DO UPDATE SET discord_id=COALESCE(EXCLUDED.discord_id,admins.discord_id)",
      [login, id ?? null, login === "owner"],
    );
  }
  await c.query(
    "INSERT INTO members SELECT 'alpha',id,'reader' FROM admins WHERE login='reader' ON CONFLICT DO NOTHING",
  );
});
await writeFile(
  dir + "/runtime.env",
  "DATABASE_URL=" +
    url +
    `\nADMIN_ORIGIN=http://localhost:${ports.panel}\nEVOLV_DEMO_PORT=${ports.api}\n`,
  { mode: 0o600 },
);
if (!(await exists(dir + "/beta-code")))
  await writeFile(dir + "/beta-code", randomBytes(24).toString("base64url"), {
    mode: 0o600,
  });
await pool.end();
console.log(
  "Local database and demo accounts ready. Credentials are in .local/demo.json and .local/beta-code.",
);
