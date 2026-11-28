import { registerPanel } from "./admin/serve.ts";
import { readFile } from "node:fs/promises";
import { demo } from "./demo/host.ts";
process.loadEnvFile(".local/runtime.env");
const { createApi } = await import("./api/app.ts");
const { demoPorts } = await import("./demo/ports.ts");
const ports = demoPorts();
const config = JSON.parse(await readFile(".local/demo.json", "utf8"));
const panel = await createApi();
registerPanel(panel);
for (const [app, port] of [
  [await createApi(), ports.api],
  [panel, ports.panel],
  [demo("alpha", config), ports.alpha],
  [demo("beta", config), ports.beta],
] as const)
  await app.listen({ host: "localhost", port });
console.log(
  `Panel http://localhost:${ports.panel} · Demo Alpha http://localhost:${ports.alpha} · Demo Beta http://localhost:${ports.beta}`,
);
