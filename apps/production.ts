import { createApi } from "./api/app.ts";
import { pool } from "./api/db.ts";
import { discordId } from "./api/discord.ts";
import { registerPanel } from "./admin/serve.ts";

function validOrigin(value: string | undefined) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return (
      value === url.origin &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}

if (!validOrigin(process.env.ADMIN_ORIGIN))
  throw Error(
    "Set ADMIN_ORIGIN to an exact HTTPS origin (HTTP is allowed on loopback).",
  );
if (!discordId.test(process.env.DISCORD_CLIENT_ID ?? ""))
  throw Error("Set DISCORD_CLIENT_ID to the Discord application ID.");
const app = await createApi(process.env.TRUST_PROXY === "1");
registerPanel(app);
app.get(
  "/healthz",
  { schema: { hide: true }, config: { rateLimit: false } },
  async (_, reply) => {
    try {
      await pool.query("SELECT id FROM admins LIMIT 0");
      return { ready: true };
    } catch {
      return reply.code(503).send({ ready: false });
    }
  },
);
app.addHook("onClose", async () => pool.end());
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => void app.close());
await app.listen({ host: "0.0.0.0", port: 3000 });
console.log("Evolv listening on port 3000");
