import { chromium, expect } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { once } from "node:events";
process.env.DISCORD_OWNER_ID = "100000000000000001";
process.env.DISCORD_CLIENT_ID = "100000000000000003";
const work = await mkdtemp(join(tmpdir(), "evolv-browser-"));
let host: ReturnType<typeof spawn> | undefined,
  browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  for (const entry of ["db", "apps", "dist"])
    await symlink(resolve(entry), join(work, entry));
  execFileSync(process.execPath, [resolve("scripts/setup.ts")], {
    cwd: work,
    stdio: "ignore",
  });
  const cfg = JSON.parse(
    await readFile(join(work, ".local/demo.json"), "utf8"),
  );
  const code = await readFile(join(work, ".local/beta-code"), "utf8");
  host = spawn(
    process.execPath,
    [
      "--import",
      resolve("tests/discord-fixture.mjs"),
      resolve("apps/start.ts"),
    ],
    {
      cwd: work,
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  await Promise.race([
    once(host.stdout!, "data"),
    once(host, "exit").then(() => {
      throw Error("Demo ports unavailable");
    }),
  ]);
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || undefined,
  });
  const panel = await browser.newPage();
  await panel.goto("http://localhost:4100");
  await panel.route(
    "http://localhost:4100/v1/admin/auth/discord",
    async (route) => {
      // Follow the real start endpoint and emulate Discord's approval redirect.
      const start = await route.fetch({ maxRedirects: 0 });
      const authorize = new URL(start.headers().location);
      expect(authorize.origin).toBe("https://discord.com");
      const callback = new URL(authorize.searchParams.get("redirect_uri")!);
      callback.searchParams.set("state", authorize.searchParams.get("state")!);
      callback.searchParams.set("code", "demo-browser-code");
      await route.fulfill({
        response: start,
        headers: { ...start.headers(), location: callback.href },
      });
    },
  );
  await panel.getByRole("link", { name: "Continuar con Discord" }).click();
  await expect(
    panel.getByRole("heading", { name: "Solicitudes" }),
  ).toBeVisible();
  await panel.reload();
  await expect(
    panel.getByRole("heading", { name: "Solicitudes" }),
  ).toBeVisible();
  for (const [p, proof, port] of [
    ["alpha", cfg.alphaPassword, 4101],
    ["beta", code, 4102],
  ] as const) {
    const view = await browser.newPage();
    let leaked = false;
    view.on("response", async (res) => {
      try {
        const b = await res.text();
        if (
          [cfg.alphaCredential, cfg.betaCredential].some((x) => b.includes(x))
        )
          leaked = true;
      } catch {
        /* redirects and empty responses */
      }
    });
    await view.goto("http://localhost:" + port);
    await view.locator("#proof").fill(proof);
    await view.getByRole("button", { name: "Entrar" }).click();
    await view.getByLabel("Título").fill("Vista " + p);
    await view.getByLabel("Descripción").fill("Guardar filtros de la vista");
    await view.getByRole("button", { name: "Enviar a revisión" }).click();
    await expect(view.getByText("En revisión", { exact: true })).toBeVisible();
    await panel.getByLabel("Proyecto").selectOption(p);
    await panel.getByRole("button", { name: "Actualizar" }).click();
    await panel.getByRole("button", { name: "Aprobar" }).click();
    await expect(panel.locator(".pill")).toHaveText("Aprobada");
    await view.getByRole("button", { name: "Actualizar" }).click();
    await view.getByRole("button", { name: "Votar · 0" }).click();
    await expect(
      view.getByRole("button", { name: "Retirar voto · 1" }),
    ).toBeEnabled();
    await panel.getByRole("button", { name: "Actualizar" }).click();
    await expect(panel.getByText(/1 votos?/)).toBeVisible();
    await view.getByRole("button", { name: "Salir" }).click();
    await expect(view.locator("evolv-requests")).toHaveCount(0);
    if (p === "beta") {
      await view.locator("#proof").fill(proof);
      await view.getByRole("button", { name: "Entrar" }).click();
      await expect(view.getByRole("status")).toContainText("No se pudo");
    }
    if (leaked)
      throw Error("Integration credential appeared in browser response");
    await view.close();
    console.log("Verified browser journey: " + p);
  }
  await panel.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(
    panel.getByRole("link", { name: "Continuar con Discord" }),
  ).toBeVisible();
} finally {
  await browser?.close();
  if (host && host.exitCode === null && host.signalCode === null) {
    const stopped = once(host, "exit");
    host.kill();
    await stopped;
  }
  try {
    execFileSync(
      "pg_ctl",
      ["-D", join(work, ".local/postgres"), "-m", "fast", "-w", "stop"],
      { stdio: "ignore" },
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
