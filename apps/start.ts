import { registerPanel } from "./admin/serve.ts";
import { readFile } from "node:fs/promises";
import Fastify from "fastify";
import { demo } from "./demo/host.ts";
process.loadEnvFile(".local/runtime.env");
const { createApi } = await import("./api/app.ts");
const config = JSON.parse(await readFile(".local/demo.json", "utf8"));
const panel = Fastify();
registerPanel(panel, true);
for (const [app, port] of [
  [await createApi(), 4099],
  [panel, 4100],
  [demo("alpha", config), 4101],
  [demo("beta", config), 4102],
] as const)
  await app.listen({ host: "localhost", port });
console.log(
  "Panel http://localhost:4100 · Demo Alpha http://localhost:4101 · Demo Beta http://localhost:4102",
);
