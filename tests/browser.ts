import axe from "axe-core";
import { chromium, expect, type Page } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { once } from "node:events";
async function accessibility(page: Page, view: string) {
  await page.addScriptTag({ content: axe.source });
  const problems = await page.evaluate(async () => {
    const { violations } = await (
      window as unknown as { axe: typeof axe }
    ).axe.run(document, {
      runOnly: {
        type: "tag",
        values: [
          "wcag2a",
          "wcag2aa",
          "wcag21a",
          "wcag21aa",
          "wcag22a",
          "wcag22aa",
        ],
      },
    });
    return violations.map((v) => ({
      rule: v.id,
      targets: v.nodes.map((n) => n.target),
    }));
  });
  expect(problems, view).toEqual([]);
}
process.env.DISCORD_OWNER_ID = "100000000000000001";
process.env.DISCORD_CLIENT_ID = "100000000000000003";
import { startConsumer } from "./consumer.ts";
import { demoPorts } from "../apps/demo/ports.ts";
const ports = demoPorts(),
  panelUrl = "http://localhost:" + ports.panel;
const work = await mkdtemp(join(tmpdir(), "evolv-browser-"));
let consumer: Awaited<ReturnType<typeof startConsumer>> | undefined;
let host: ReturnType<typeof spawn> | undefined,
  browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  for (const entry of ["db", "apps", "dist"])
    await symlink(resolve(entry), join(work, entry));
  execFileSync(process.execPath, [resolve("scripts/setup.ts")], {
    cwd: work,
    stdio: "ignore",
    env: {
      ...process.env,
      EVOLV_DEMO_PORT: String(ports.api === 4099 ? 14209 : 4099),
    },
  });
  execFileSync(process.execPath, [resolve("scripts/setup.ts")], {
    cwd: work,
    stdio: "ignore",
  });
  const cfg = JSON.parse(
    await readFile(join(work, ".local/demo.json"), "utf8"),
  );
  const code = await readFile(join(work, ".local/beta-code"), "utf8");
  await startDemo();
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || undefined,
  });
  const panel = await (await browser.newContext()).newPage();
  await panel.goto(panelUrl);
  await panel.route(panelUrl + "/v1/admin/auth/discord", async (route) => {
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
  });
  const theme = panel.getByRole("combobox", { name: "Tema", exact: true });
  await theme.selectOption("dark");
  await panel.reload();
  await expect(theme).toHaveValue("dark");
  await expect(panel.locator("html")).toHaveCSS("color-scheme", "dark");
  await theme.selectOption("light");
  await expect(panel.locator("html")).toHaveCSS("color-scheme", "light");
  const icon = await panel.locator('link[rel="icon"]').getAttribute("href");
  expect(
    (await panel.request.get(panelUrl + icon)).headers()["content-type"],
  ).toContain("image/svg+xml");
  await panel.getByRole("link", { name: "Continuar con Discord" }).click();
  await expect(
    panel.getByRole("heading", { name: "Tablero Kanban" }),
  ).toBeVisible();
  await expect(panel.locator(".task-card")).toHaveCount(5);
  await accessibility(panel, "Tablero de escritorio");
  // The global owner starts outside Alpha. Join through the normal admin API.
  const alphaPath = panelUrl + "/v1/admin/projects/alpha";
  const settings = await (
    await panel.request.get(alphaPath + "/settings")
  ).json();
  const joined = await panel.request.post(alphaPath + "/members", {
    headers: { Origin: panelUrl },
    data: {
      discordId: process.env.DISCORD_OWNER_ID,
      name: "Demo local",
      role: "admin",
      version: settings.settings.version,
    },
  });
  expect(joined.ok()).toBe(true);
  await panel.reload();
  const area = panel.getByRole("region", { name: "En curso", exact: true });
  await panel
    .getByRole("button", { name: "Nueva tarjeta", exact: true })
    .click();
  const cardDialog = panel.getByRole("dialog");
  const assignee = cardDialog.getByRole("combobox", {
    name: "Responsable",
    exact: true,
  });
  const selectedMember = assignee.locator("option:checked");
  await expect(selectedMember).toHaveText("owner");
  await assignee.selectOption({ label: "Nora Vega" });
  const descriptionInput = cardDialog.getByLabel("Descripción", {
    exact: true,
  });
  await cardDialog
    .getByLabel("Título", { exact: true })
    .fill("Verificar tablero");
  await descriptionInput.fill("Detalle interno de prueba");
  await descriptionInput.selectText();
  await cardDialog.getByRole("button", { name: "Negrita" }).click();
  await expect(descriptionInput).toHaveValue("**Detalle interno de prueba**");
  await cardDialog.getByRole("button", { name: "Vista previa" }).click();
  await expect(cardDialog.locator("strong")).toHaveText(
    "Detalle interno de prueba",
  );
  await cardDialog.getByRole("button", { name: "Pantalla completa" }).click();
  await expect(cardDialog).toHaveCSS(
    "width",
    (await panel.evaluate(() => innerWidth)) + "px",
  );
  await expect(cardDialog).toHaveCSS(
    "height",
    (await panel.evaluate(() => innerHeight)) + "px",
  );
  await expect(cardDialog.locator("strong")).toHaveText(
    "Detalle interno de prueba",
  );
  await cardDialog.getByRole("button", { name: "Volver al modal" }).click();
  await cardDialog.getByRole("button", { name: "Editar", exact: true }).click();
  await expect(descriptionInput).toHaveValue("**Detalle interno de prueba**");
  await panel
    .getByLabel("Título para el tablero compartido", { exact: true })
    .fill("Una mejora para todos");
  const tagSearch = panel.getByRole("searchbox", { name: "Etiquetas" });
  await tagSearch.fill("fea");
  await panel.getByRole("button", { name: "feature", exact: true }).click();
  await tagSearch.fill("Catálogo interno");
  await panel.getByRole("button", { name: "Crear «Catálogo interno»" }).click();
  await panel.getByRole("button", { name: "Crear tarjeta" }).click();
  await expect(
    panel
      .getByRole("button", { name: /Verificar tablero/ })
      .locator(".tone-green"),
  ).toHaveText("feature");
  const direct = panel.getByRole("button", { name: /Verificar tablero/ });
  await direct.click();
  await expect(selectedMember).toHaveText("Nora Vega");
  await assignee.selectOption("");
  await cardDialog.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(direct.locator(".avatar")).toHaveAttribute(
    "title",
    "Sin asignar",
  );
  await panel.reload();
  await direct.click();
  await expect(assignee).toHaveValue("");
  await cardDialog
    .getByRole("button", { name: "Cancelar", exact: true })
    .click();
  const taggedCard = panel.getByRole("button", {
    name: /Revisar la navegación por teclado/,
  });
  await taggedCard.click();
  await tagSearch.fill("doc");
  await panel.getByRole("button", { name: "doc", exact: true }).click();
  await panel.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(taggedCard.locator(".tag-badge")).toHaveText("doc");

  const tagFilter = panel.getByRole("button", { name: /^Etiquetas/ });
  const filterSearch = panel.getByRole("searchbox", {
    name: "Buscar etiquetas",
  });
  const catalogTag = panel.getByRole("checkbox", { name: "Catálogo interno" });
  const docTag = panel.getByRole("checkbox", { name: "doc", exact: true });
  await tagFilter.click();
  await expect(filterSearch).toBeFocused();
  await accessibility(panel, "Filtro de etiquetas abierto");
  await filterSearch.fill("sin coincidencias");
  await expect(
    panel.getByText("Sin coincidencias", { exact: true }),
  ).toBeVisible();
  await filterSearch.fill("CATALOGO");
  await expect(panel.getByRole("checkbox")).toHaveCount(1);
  await catalogTag.check();
  await expect(panel.locator(".task-card")).toHaveCount(1);
  await expect(panel.locator(".task-card")).toContainText("Verificar tablero");
  await filterSearch.fill("do");
  await docTag.press("Space");
  await expect(docTag).toBeChecked();
  await expect(tagFilter).toHaveText("Etiquetas (2)");
  await expect(panel.locator(".task-card")).toHaveCount(2);
  await expect(taggedCard).toBeVisible();
  await filterSearch.fill("");
  await expect(catalogTag).toBeChecked();
  await docTag.press("Escape");
  await expect(tagFilter).toBeFocused();
  await expect(filterSearch).toBeHidden();
  await tagFilter.click();
  await docTag.uncheck();
  await expect(panel.locator(".task-card")).toHaveCount(1);
  await expect(tagFilter).toHaveText("Etiquetas (1)");
  const priorityFilter = panel.getByRole("combobox", {
    name: "Filtrar por prioridad",
  });
  await priorityFilter.focus();
  await expect(filterSearch).toBeHidden();
  await priorityFilter.selectOption("high");
  await expect(panel.locator(".task-card")).toHaveCount(0);
  await priorityFilter.selectOption("medium");
  await expect(panel.locator(".task-card")).toHaveCount(1);
  await panel
    .getByRole("searchbox", { name: "Buscar tarjetas" })
    .fill("sin coincidencias");
  await expect(panel.locator(".task-card")).toHaveCount(0);
  await panel.getByRole("button", { name: "Limpiar filtros" }).click();
  await expect(tagFilter).toHaveText("Etiquetas");
  await expect(panel.locator(".task-card")).toHaveCount(6);
  await panel.getByRole("link", { name: "Vista previa pública" }).click();
  await expect(panel.getByText("Una mejora para todos")).toBeVisible();
  await expect(panel.getByText("Detalle interno de prueba")).toHaveCount(0);
  await expect(panel.getByText("Verificar tablero")).toHaveCount(0);
  await accessibility(panel, "Vista previa pública");
  await panel.getByRole("link", { name: "Volver al tablero" }).click();
  await tagFilter.click();
  await catalogTag.check();
  await catalogTag.press("Escape");
  await expect(panel.locator(".task-card")).toHaveCount(1);
  await expect(area.locator(".task-card")).toHaveCount(0);
  await panel
    .getByRole("button", { name: /Verificar tablero/ })
    .dragTo(area.getByRole("button", { name: "Añadir tarjeta" }));
  await expect(
    area.getByRole("button", { name: /Verificar tablero/ }),
  ).toBeVisible();
  await expect(tagFilter).toHaveText("Etiquetas (1)");
  await expect(panel.locator(".task-card")).toHaveCount(1);
  await panel.reload();
  await expect(
    area.getByRole("button", { name: /Verificar tablero/ }),
  ).toBeVisible();
  await panel.setViewportSize({ width: 390, height: 844 });
  await tagFilter.click();
  await expect(filterSearch).toBeInViewport({ ratio: 1 });
  await expect(catalogTag).not.toBeChecked();
  await panel.getByRole("heading", { name: "Tablero Kanban" }).click();
  await expect(filterSearch).toBeHidden();
  await area.getByRole("button", { name: /Verificar tablero/ }).focus();
  await panel.keyboard.press("Enter");
  await expect(descriptionInput).toHaveValue("**Detalle interno de prueba**");
  await cardDialog.getByRole("button", { name: "Pantalla completa" }).click();
  await expect(cardDialog).toHaveCSS("width", "390px");
  await expect(
    cardDialog.getByRole("button", { name: "Guardar cambios" }),
  ).toBeInViewport();
  await accessibility(panel, "Detalle de tarjeta en móvil");
  await panel
    .getByRole("combobox", { name: "Columna", exact: true })
    .selectOption({ label: "Hecho" });
  await panel.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(cardDialog).toHaveCount(0);
  await expect(
    panel.getByRole("region", { name: "Hecho", exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: /Verificar tablero/ }),
  ).toHaveCount(0);
  expect(
    await panel.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await panel.setViewportSize({ width: 1440, height: 900 });
  await panel.getByRole("link", { name: "Vista global" }).click();
  await panel.locator("select[name=module]").selectOption("kanban");
  await panel.locator("input[name=state]").fill("Archivado");
  await panel.getByRole("button", { name: "Filtrar" }).click();
  const archivedRow = panel
    .getByRole("article")
    .filter({ hasText: "Verificar tablero" });
  await expect(archivedRow.locator(".pill")).toHaveText("Archivado");
  await archivedRow
    .getByRole("button", { name: "Ver tarjeta archivada" })
    .click();
  await expect(cardDialog.getByLabel("Título", { exact: true })).toHaveValue(
    "Verificar tablero",
  );
  await expect(cardDialog.getByLabel("Título", { exact: true })).toBeDisabled();
  await cardDialog.getByRole("button", { name: "Cerrar detalle" }).click();
  await panel.getByRole("link", { name: "Solicitudes", exact: true }).click();

  await expect(
    panel.getByRole("heading", { name: "Solicitudes" }),
  ).toBeVisible();
  for (const [p, proof, port] of [
    ["alpha", cfg.alphaPassword, ports.alpha],
    ["beta", code, ports.beta],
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
    await expect(
      view.getByRole("article").getByText("En revisión", { exact: true }),
    ).toBeVisible();
    await panel
      .getByRole("combobox", { name: "Proyecto", exact: true })
      .selectOption(p);
    await panel.getByRole("button", { name: "Actualizar" }).click();
    const requestCard = panel.locator("article").filter({
      has: panel.getByRole("heading", { name: "Vista " + p, exact: true }),
    });
    const moreActions = requestCard.getByText("Más acciones", { exact: true });
    const deleteRequest = requestCard.getByRole("button", {
      name: "Eliminar solicitud",
    });
    await expect(moreActions).toHaveCSS("cursor", "pointer");
    await expect(deleteRequest).toBeHidden();
    await moreActions.click();
    await expect(deleteRequest).toBeVisible();
    await moreActions.press("Enter");
    await expect(deleteRequest).toBeHidden();
    await panel.getByRole("button", { name: "Aprobar" }).click();
    await expect(panel.locator(".pill")).toHaveText("Aprobada");
    await view.getByRole("button", { name: "Actualizar" }).click();
    await view.getByRole("button", { name: "Votar · 0" }).click();
    await expect(
      view.getByRole("button", { name: "Retirar voto · 1" }),
    ).toBeEnabled();
    await panel.getByRole("button", { name: "Actualizar" }).click();
    await expect(panel.getByText(/1 votos?/)).toBeVisible();
    if (p === "alpha") {
      await view.getByRole("button", { name: "Feedback", exact: true }).click();
      await view
        .getByLabel("Título del feedback")
        .fill("Informe privado del catálogo");
      await view
        .getByLabel("Descripción del feedback")
        .fill("Nota privada para el equipo");
      await view.getByRole("button", { name: "Enviar feedback" }).click();
      await expect(
        view.getByText("Feedback enviado", { exact: true }),
      ).toBeVisible();
      await panel.getByRole("link", { name: "Feedback", exact: true }).click();
      await panel
        .getByRole("button", { name: "Convertir en solicitud" })
        .click();
      await panel.getByLabel("Título público").fill("Mejorar el catálogo");
      await panel
        .getByLabel("Descripción pública")
        .fill("Ordenar las colecciones del catálogo.");
      await panel.getByRole("button", { name: "Publicar solicitud" }).click();
      await expect(panel.getByText("Convertido en solicitud")).toBeVisible();
      await view
        .getByRole("button", { name: "Solicitudes", exact: true })
        .click();
      const item = view
        .getByRole("article")
        .filter({ hasText: "Mejorar el catálogo" });
      await item.getByRole("button", { name: "Votar · 0" }).click();
      await expect(
        item.getByRole("button", { name: "Retirar voto · 1" }),
      ).toBeVisible();
      await panel
        .getByRole("link", { name: "Solicitudes", exact: true })
        .click();
      const adminRequest = panel
        .getByRole("article")
        .filter({ hasText: "Mejorar el catálogo" });
      await adminRequest.getByRole("button", { name: "Ver detalle" }).click();
      await tagSearch.fill("catalogo");
      await panel
        .getByRole("button", { name: "Catálogo interno", exact: true })
        .click();
      await panel.getByRole("button", { name: "Guardar cambios" }).click();
      await expect(adminRequest.locator(".tag-badge")).toHaveText(
        "Catálogo interno",
      );
      await adminRequest
        .getByRole("button", { name: "Llevar al tablero" })
        .click();
      await expect(selectedMember).toHaveText("owner");
      await panel.getByRole("button", { name: "Crear tarjeta" }).click();
      const converted = panel.getByRole("button", {
        name: /Mejorar el catálogo/,
      });
      await expect(converted.locator(".avatar")).toHaveAttribute(
        "title",
        "owner",
      );
      await panel.reload();
      await converted.click();
      await expect(selectedMember).toHaveText("owner");
      await cardDialog
        .getByRole("button", { name: "Cancelar", exact: true })
        .click();
      await panel.getByRole("link", { name: "Roadmap" }).click();
      await panel.getByRole("button", { name: "Nueva publicación" }).click();
      await panel.getByLabel("Título público").fill("Catálogo de colecciones");
      await panel
        .getByLabel("Descripción pública")
        .fill("Ordena tus colecciones guardadas.");
      await panel
        .getByRole("combobox", { name: "Tarjeta vinculada" })
        .selectOption({ label: "Mejorar el catálogo" });
      await panel.getByRole("button", { name: "Guardar borrador" }).click();
      await panel
        .getByRole("button", { name: "Publicar", exact: true })
        .click();
      await view.getByRole("button", { name: "Roadmap" }).click();
      await expect(view.getByText("Catálogo de colecciones")).toBeVisible();
      await expect(view.getByText("Nota privada para el equipo")).toHaveCount(
        0,
      );
      await panel
        .getByRole("link", { name: "Solicitudes", exact: true })
        .click();
    }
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
  const { checkDrafts } = await import("./drafts-browser.ts");
  await checkDrafts(panel, panelUrl);
  console.log("Verified concurrent card creation and draft recovery");
  consumer = await startConsumer(work, ports.api);
  await panel
    .getByRole("combobox", { name: "Proyecto", exact: true })
    .selectOption("!new");
  await panel
    .getByRole("textbox", { name: "Nombre", exact: true })
    .fill("Demo Gamma");
  await panel.getByLabel("Identificador del proyecto").fill("gamma");
  await panel.getByLabel("Origen del consumidor").fill(consumer.origin);
  await panel.getByRole("button", { name: "Crear proyecto" }).click();
  await panel.getByRole("button", { name: "Ya la guardé" }).click();
  const access = panel.getByLabel("Acceso del visitante"),
    component = panel.getByLabel("Componente"),
    htmlCode = panel.getByLabel("Código HTML");
  await expect(access.locator('option[value="visitor"]')).toBeDisabled();
  await expect(component.locator('option[value="kanban"]')).toHaveCount(0);
  await expect(htmlCode).toHaveValue(/sessionEndpoint: "\/session"/);
  await panel
    .getByRole("checkbox", { name: "Permitir lectura sin sesión" })
    .check();
  await panel.getByRole("button", { name: "Guardar configuración" }).click();
  await expect(
    panel.getByRole("checkbox", { name: "Permitir lectura sin sesión" }),
  ).toBeChecked();
  await panel.getByRole("link", { name: "Roadmap" }).click();
  await panel.getByRole("button", { name: "Nueva publicación" }).click();
  await panel.getByLabel("Título público").fill("Colecciones de Gamma");
  await panel
    .getByLabel("Descripción pública")
    .fill("Catálogo abierto de Demo Gamma");
  await panel.getByRole("button", { name: "Guardar borrador" }).click();
  await panel.getByRole("button", { name: "Publicar", exact: true }).click();
  await expect(panel.getByText("Publicado", { exact: true })).toBeVisible();
  const gamma = await browser.newPage();
  await gamma.goto(consumer.origin);
  await expect(gamma.getByText("Colecciones de Gamma")).toBeVisible();
  await expect(gamma.getByText("Catálogo de colecciones")).toHaveCount(0);
  await accessibility(gamma, "Roadmap integrado");
  await panel.getByRole("link", { name: "Configuración" }).click();
  await panel.getByLabel("Nombre de la etiqueta").fill("Pruebas");
  await panel.getByLabel("Color", { exact: true }).selectOption("blue");
  await panel.getByRole("button", { name: "Crear etiqueta" }).click();
  const createdTag = panel.getByRole("combobox", { name: "Color de Pruebas" });
  await expect(createdTag).toHaveValue("blue");
  await createdTag.selectOption("red");
  await expect(
    panel.locator(".tag-settings-row .tone-red").filter({ hasText: "Pruebas" }),
  ).toBeVisible();
  panel.once("dialog", (dialog) => void dialog.accept());
  await panel
    .getByRole("button", { name: "Eliminar etiqueta Pruebas" })
    .click();
  await expect(createdTag).toHaveCount(0);
  await access.selectOption("visitor");
  await component.selectOption("roadmap");
  const snippet = await htmlCode.inputValue();
  expect(snippet).toContain("/v1/projects/gamma/embed/v1/roadmap.js");
  expect(snippet).not.toContain("sessionEndpoint");
  consumer.setSnippet(snippet);
  const sessions: string[] = [];
  gamma.on("request", (r) => {
    if (new URL(r.url()).pathname.endsWith("/session")) sessions.push(r.url());
  });
  await gamma.goto(consumer.origin + "/embed");
  await expect(gamma.getByText("Colecciones de Gamma")).toBeVisible();
  await expect(gamma.getByText("Catálogo de colecciones")).toHaveCount(0);
  await component.selectOption("portal");
  consumer.setSnippet(await htmlCode.inputValue());
  await gamma.reload();
  await expect(gamma.getByText("Todavía no hay solicitudes.")).toBeVisible();
  await expect(gamma.getByRole("button", { name: "Feedback" })).toHaveCount(0);
  await expect(gamma.getByLabel("Título", { exact: true })).toBeHidden();
  await gamma.getByRole("button", { name: "Roadmap" }).click();
  await expect(gamma.getByText("Colecciones de Gamma")).toBeVisible();
  await gamma.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      document.documentElement.dataset.blocked = event.violatedDirective;
    });
  });
  await gamma.goto(consumer.origin + "/strict");
  await expect(gamma.getByText("Todavía no hay solicitudes.")).toBeVisible();
  await expect(gamma.getByRole("button", { name: "Actualizar" })).toHaveCSS(
    "border-radius",
    "6px",
  );
  await gamma.getByRole("button", { name: "Roadmap" }).click();
  await expect(gamma.getByText("Colecciones de Gamma")).toBeVisible();
  await expect(gamma.locator("evolv-roadmap article")).toHaveCSS(
    "border-radius",
    "10px",
  );
  expect(await gamma.locator("html").getAttribute("data-blocked")).toBeNull();
  expect(sessions).toEqual([]);
  await accessibility(panel, "Integración por proyecto");
  await panel.getByRole("link", { name: "Roadmap" }).click();
  await gamma.close();
  const { verifyColumnLimit } = await import("./column-limit-browser.ts");
  await verifyColumnLimit(panel, panelUrl);
  await theme.selectOption("system");
  await panel.getByLabel("Idioma / Language").selectOption("en");
  await expect(panel.getByRole("button", { name: "New entry" })).toBeVisible();
  await panel.emulateMedia({ colorScheme: "dark" });
  await panel.getByRole("link", { name: "Board", exact: true }).click();
  await expect(
    panel.getByRole("heading", { name: "Kanban board" }),
  ).toBeVisible();
  await accessibility(panel, "Tablero oscuro en inglés");
  await panel.getByLabel("Idioma / Language").selectOption("es");
  console.log("Verified packaged consumer: gamma");
  await panel.getByRole("link", { name: "Configuración" }).click();
  const deleteProject = panel.getByRole("button", {
    name: "Eliminar proyecto",
  });
  panel.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("Demo Gamma");
    await dialog.dismiss();
  });
  await deleteProject.click();
  await expect(deleteProject).toBeVisible();
  panel.once("dialog", (dialog) => dialog.accept());
  await deleteProject.click();
  await expect(panel).toHaveURL(/#global$/);
  await panel.getByRole("link", { name: "Tablero", exact: true }).click();
  await expect(
    panel.getByRole("combobox", { name: "Proyecto", exact: true }),
  ).toHaveValue("alpha");
  await expect(panel.getByRole("option", { name: "Demo Gamma" })).toHaveCount(
    0,
  );
  // Isolate the board journeys from the previous demos' per-IP request budget.
  // PostgreSQL retains the project, cards and active browser session.
  await stopDemo();
  await startDemo();
  const adminPath = panelUrl + "/v1/admin/projects/alpha";
  const boardPath = adminPath + "/board";
  const origin = { Origin: panelUrl };
  const repository = "https://git.example.org/demo/alpha.git";
  expect(
    (
      await panel.request.put(adminPath + "/codex-repository", {
        headers: origin,
        data: { repository },
      })
    ).ok(),
  ).toBe(true);
  const initialBoard = await (await panel.request.get(boardPath)).json();
  const refinement = await panel.request.post(boardPath + "/changes", {
    headers: origin,
    data: {
      type: "column.create",
      title: "Refinar con IA",
      stage: "refinement",
      color: "blue",
      version: initialBoard.version,
    },
  });
  expect(refinement.ok()).toBe(true);
  // The board now requires plans. Both gesture and form must wait for consent.
  await panel.reload();
  const manualTitle = "Movimiento con advertencia";
  await panel.getByRole("button", { name: "Nueva tarjeta" }).click();
  await cardDialog.getByLabel("Título", { exact: true }).fill(manualTitle);
  await cardDialog.getByRole("button", { name: "Crear tarjeta" }).click();
  const manual = panel.locator(".task-card").filter({ hasText: manualTitle });
  const drop = () =>
    manual.dragTo(area.getByRole("button", { name: "Añadir tarjeta" }));
  const warning = panel.getByRole("dialog", { name: "Confirmar movimiento" });
  const confirm = warning.getByRole("button", { name: "Mover de todos modos" });
  await drop();
  await expect(warning).toContainText("sin un plan aprobado");
  await warning.getByRole("button", { name: "Cancelar" }).click();
  await expect(area.getByText(manualTitle)).toHaveCount(0);
  await drop();
  await confirm.click();
  await expect(area.getByText(manualTitle)).toBeVisible();
  await manual.click();
  await expect(
    cardDialog.getByRole("link", { name: "Desarrollar con Codex" }),
  ).toHaveCount(0);
  await descriptionInput.fill("Detalle sin perder");
  await cardDialog
    .getByRole("combobox", { name: "Columna", exact: true })
    .selectOption({ label: "Hecho" });
  const saveManual = cardDialog.getByRole("button", {
    name: "Guardar cambios",
  });
  await saveManual.click();
  await expect(warning).toContainText("sin revisión previa");
  await panel.keyboard.press("Escape");
  await expect(descriptionInput).toHaveValue("Detalle sin perder");
  await saveManual.click();
  await confirm.click();
  await expect(cardDialog).toHaveCount(0);
  const boardWithStage = (await (
    await panel.request.get(boardPath)
  ).json()) as import("../apps/api/board-contracts.ts").Board;
  const moved = boardWithStage.cards.find((c) => c.title === manualTitle)!;
  expect(moved.columnId).toBe(
    boardWithStage.columns.find((c) => c.stage === "done")!.id,
  );
  expect(moved.description).toBe("Detalle sin perder");
  const cardTitle = "Probar el flujo de Codex";
  const created = await panel.request.post(boardPath + "/changes", {
    headers: origin,
    data: {
      type: "card.create",
      version: boardWithStage.version,
      title: cardTitle,
      description: "Agregar un filtro de ejemplo",
      priority: "medium",
      assignee: null,
      columnId: boardWithStage.columns.find(
        (column) => column.stage === "refinement",
      )!.id,
    },
  });
  expect(created.ok()).toBe(true);
  const createdBoard =
    (await created.json()) as import("../apps/api/board-contracts.ts").Board;
  const task = createdBoard.cards.find((item) => item.title === cardTitle)!;
  const issued = await panel.request.post(adminPath + "/codex-credentials", {
    headers: origin,
    data: { name: "Prueba de flujo", canWrite: true },
  });
  expect(issued.status()).toBe(201);
  const credential = (await issued.json()).credential;
  execFileSync("git", ["init", "-q", work]);
  await writeFile(
    join(work, ".env.evolv.local"),
    "EVOLV_CODEX_ORIGIN=" +
      panelUrl +
      "\nEVOLV_CODEX_PROJECT=alpha\nEVOLV_CODEX_TOKEN=" +
      credential +
      "\n",
    { mode: 0o600, flag: "wx" },
  );
  const cli = resolve(".agents/skills/evolv/scripts/evolv.mjs");
  function command(action: string, version: number, input: string) {
    return JSON.parse(
      execFileSync(
        process.execPath,
        [cli, action, String(task.number), String(version)],
        {
          cwd: work,
          input,
          encoding: "utf8",
        },
      ),
    );
  }
  const saved = command(
    "plan",
    createdBoard.version,
    "Agregar el filtro y ejecutar las pruebas.",
  );
  expect(saved.card.stage).toBe("refinement");
  await panel.reload();
  const openTask = () =>
    panel.getByRole("button", { name: new RegExp(cardTitle) }).click();
  await openTask();
  const planningLink = panel.getByRole("link", {
    name: "Planificar con Codex",
  });
  await expect(planningLink).toHaveAttribute("href", /^codex:\/\/new\?/);
  await expect(panel.getByText(saved.card.plan, { exact: true })).toBeVisible();
  const planField = cardDialog
    .locator(".markdown-field")
    .filter({ hasText: "Plan de implementación" });
  const planInput = planField.getByLabel("Plan de implementación", {
    exact: true,
  });
  await planField.getByRole("button", { name: "Editar", exact: true }).click();
  const revisedPlan =
    "## Entrega\n\n1. Agregar el filtro\n2. Ejecutar las pruebas";
  await planInput.fill(revisedPlan);
  await planField.getByRole("button", { name: "Vista previa" }).click();
  await expect(
    planField.getByRole("heading", { name: "Entrega" }),
  ).toBeVisible();
  await expect(planField.getByRole("listitem")).toHaveCount(2);
  await cardDialog.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(cardDialog).toHaveCount(0);
  await openTask();
  await expect(
    planField.getByRole("heading", { name: "Entrega" }),
  ).toBeVisible();

  await panel
    .getByRole("button", { name: "Aprobar plan y pasar a En curso" })
    .click();
  await expect(panel.getByRole("dialog")).toHaveCount(0);
  await openTask();
  await expect(
    panel.getByRole("link", { name: "Desarrollar con Codex" }),
  ).toBeVisible();
  const approvedBoard = await (await panel.request.get(boardPath)).json();
  const approvedCard = approvedBoard.cards.find(
    (item: { id: string }) => item.id === task.id,
  );
  expect(approvedCard.plan).toBe(revisedPlan);
  expect(approvedCard.planApproved).toBe(true);
  await expect(
    planField.getByRole("button", { name: "Editar", exact: true }),
  ).toHaveCount(0);
  const completed = command(
    "result",
    approvedBoard.version,
    "Filtro listo. Pruebas exitosas.",
  );
  expect(completed.card.stage).toBe("in_review");
  await panel.reload();
  await openTask();
  await expect(
    panel.getByText(completed.card.result, { exact: true }),
  ).toBeVisible();
  await accessibility(panel, "Resultado de Codex en revisión");
  await panel.getByRole("button", { name: "Cerrar", exact: true }).click();
  const deploymentCheck = JSON.parse(
    execFileSync(process.execPath, [cli, "deploy-check", String(task.number)], {
      cwd: work,
      encoding: "utf8",
    }),
  );
  expect(deploymentCheck.version).toBe(completed.version);
  const deployed = JSON.parse(
    execFileSync(
      process.execPath,
      [
        cli,
        "deployed",
        String(task.number),
        String(deploymentCheck.version),
        "build-44",
      ],
      { cwd: work, encoding: "utf8" },
    ),
  );
  expect(deployed.revision).toBe("build-44");
  await panel.reload();
  await panel
    .getByRole("button", { name: "Nueva tarjeta", exact: true })
    .click();
  const dependentTitle = "Verificar dependencias";
  await cardDialog.getByLabel("Título", { exact: true }).fill(dependentTitle);
  await cardDialog.getByText("Requisitos y dependientes").click();
  const searchRequirement = cardDialog.getByRole("searchbox", {
    name: "Buscar requisito",
  });
  await searchRequirement.fill("#" + task.number);
  const resultButton = cardDialog.getByRole("button", {
    name: new RegExp(cardTitle),
  });
  await resultButton.click();
  await cardDialog.getByLabel("Tipo de requisito").selectOption("deployment");
  await searchRequirement.fill(cardTitle);
  await resultButton.click();
  await expect(
    cardDialog.getByText(/Despliegue · .* · Cumplido/),
  ).toBeVisible();
  await cardDialog.getByRole("button", { name: "Crear tarjeta" }).click();
  const dependent = panel
    .locator(".task-card")
    .filter({ hasText: dependentTitle });
  await expect(dependent).toContainText("Requisitos pendientes · 1");
  await openTask();
  await expect(cardDialog.getByText("Dependen de esta tarjeta")).toBeVisible();
  await expect(cardDialog.getByText(new RegExp(dependentTitle))).toHaveCount(2);
  await cardDialog.getByRole("button", { name: "Cerrar", exact: true }).click();
  const inReview = panel.getByRole("region", {
    name: "En revisión",
    exact: true,
  });
  await dependent.dragTo(
    inReview.getByRole("button", { name: "Añadir tarjeta" }),
  );
  await expect(panel.getByRole("alert")).toContainText(
    "requisitos de desarrollo pendientes",
  );
  await expect(inReview.getByText(dependentTitle)).toHaveCount(0);
  await dependent.click();
  await cardDialog
    .getByRole("button", { name: /Quitar requisito .* Desarrollo/ })
    .click();
  await cardDialog.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(dependent).not.toContainText("Requisitos pendientes");
  await dependent.dragTo(
    inReview.getByRole("button", { name: "Añadir tarjeta" }),
  );
  await expect(inReview.getByText(dependentTitle)).toBeVisible();
  console.log("Verified prerequisites, drag guards and release confirmation");
  console.log("Verified Codex planning and review workflow");
  const { boardImages } = await import("./board-images-browser.ts");
  await boardImages(panel);
  console.log("Verified private Markdown images on the board");
  await panel.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(
    panel.getByRole("link", { name: "Continuar con Discord" }),
  ).toBeVisible();
} finally {
  await browser?.close();
  if (consumer)
    await new Promise<void>((done) => consumer!.server.close(() => done()));
  await stopDemo();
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

async function startDemo() {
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
}

async function stopDemo() {
  if (host && host.exitCode === null && host.signalCode === null) {
    const stopped = once(host, "exit");
    host.kill();
    await stopped;
  }
}
