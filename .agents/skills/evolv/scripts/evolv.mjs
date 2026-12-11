import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

const help = `Uso: node evolv.mjs <comando>
  board
  get <tarjeta>
  deploy-check <tarjeta>
  deployed <tarjeta> <versión> <revisión>
  create <id-columna> <versión>                      lee JSON por stdin
  move <tarjeta> <id-columna> <versión> [antes-de]
  plan <tarjeta> <versión>                          lee texto por stdin
  close <tarjeta> <versión>                         lee evidencia de entrega por stdin
  result <tarjeta> <versión>                        lee texto por stdin

Configura .env.evolv.local en la raíz Git con EVOLV_CODEX_ORIGIN,
EVOLV_CODEX_PROJECT y EVOLV_CODEX_TOKEN. Usa HTTPS o HTTP en loopback.`;

function binding() {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  let config;
  try {
    config = parseEnv(readFileSync(join(root, ".env.evolv.local"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT")
      throw Error(
        "Falta .env.evolv.local en la raíz Git. Consulta el comando help.",
      );
    throw Error("No se pudo leer .env.evolv.local.");
  }
  const project = config.EVOLV_CODEX_PROJECT ?? "";
  const token = config.EVOLV_CODEX_TOKEN ?? "";
  const origin = URL.parse(config.EVOLV_CODEX_ORIGIN ?? "");
  const loopback = ["localhost", "127.0.0.1", "[::1]"];
  if (
    !origin ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password ||
    !(
      origin.protocol === "https:" ||
      (origin.protocol === "http:" && loopback.includes(origin.hostname))
    )
  )
    throw Error(
      "EVOLV_CODEX_ORIGIN debe ser un origen HTTPS exacto o HTTP en loopback.",
    );
  if (!/^[a-z][a-z0-9-]{1,47}$/.test(project))
    throw Error("Configura EVOLV_CODEX_PROJECT con la clave de Evolv.");
  if (!/^[A-Za-z0-9_-]{43}$/.test(token))
    throw Error(
      "Configura EVOLV_CODEX_TOKEN con una credencial de Codex de ese proyecto.",
    );
  return {
    project,
    token,
    base: origin.origin + "/v1/codex/projects/" + project,
  };
}

function integer(value) {
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed))
    throw Error("Se esperaba un número entero.");
  return parsed;
}

function cardNumber(reference, project) {
  const match = /^(?:(.+)-|#)?(\d+)$/.exec(reference);
  if (!match) throw Error("Usa el número o el código de tarjeta de Evolv.");
  if (match[1] && match[1].toLowerCase() !== project)
    throw Error("La tarjeta pertenece a un proyecto distinto del configurado.");
  const value = integer(match[2]);
  if (value < 1 || value > 2147483647)
    throw Error("Número de tarjeta fuera de rango.");
  return value;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || ["help", "-h", "--help"].includes(command)) {
    console.log(help);
    return;
  }
  const { project, token, base } = binding();
  const [first, second, third, fourth] = args;
  let path, payload;
  switch (command) {
    case "board":
      if (args.length) throw Error(help);
      path = "/board";
      break;
    case "get":
      if (args.length !== 1) throw Error(help);
      path = "/cards/" + cardNumber(first, project);
      break;
    case "deploy-check":
      if (args.length !== 1) throw Error(help);
      path = "/cards/" + cardNumber(first, project) + "/deploy-check";
      break;
    case "deployed":
      if (args.length !== 3) throw Error(help);
      path = "/cards/" + cardNumber(first, project) + "/deployed";
      payload = { version: integer(second), revision: third };
      break;
    case "create": {
      if (args.length !== 2) throw Error(help);
      path = "/cards";
      let body;
      try {
        body = JSON.parse(readFileSync(0, "utf8"));
      } catch {
        throw Error(
          "Envía por stdin un objeto JSON con title, description y priority.",
        );
      }
      if (
        !body ||
        typeof body !== "object" ||
        Object.keys(body).sort().join(",") !== "description,priority,title"
      )
        throw Error("El JSON debe contener title, description y priority.");
      payload = { ...body, columnId: first, version: integer(second) };
      break;
    }
    case "move":
      if (args.length < 3 || args.length > 4) throw Error(help);
      path = "/cards/" + cardNumber(first, project) + "/move";
      payload = {
        columnId: second,
        version: integer(third),
        ...(fourth ? { beforeNumber: cardNumber(fourth, project) } : {}),
      };
      break;
    case "plan":
    case "result":
    case "close": {
      if (args.length !== 2) throw Error(help);
      path = "/cards/" + cardNumber(first, project) + "/" + command;
      const text = readFileSync(0, "utf8").trim();
      if (!text) throw Error("Envía el texto por stdin.");
      payload = { version: integer(second), text };
      break;
    }
    default:
      throw Error(help);
  }
  const response = await fetch(base + path, {
    method: payload ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/json",
      ...(payload ? { "Content-Type": "application/json" } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok)
    throw Error(
      "Evolv HTTP " +
        response.status +
        (body?.message ? " · " + body.message : ""),
    );
  if (!body) throw Error("La API de Evolv no devolvió JSON.");
  console.log(JSON.stringify({ project, ...body }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
