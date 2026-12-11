import { expect, type Page } from "@playwright/test";
import type { Board } from "../apps/api/board-contracts.ts";

export async function checkDrafts(panel: Page, origin: string) {
  const other = await panel.context().newPage();
  const path = origin + "/v1/admin/projects/beta/board";
  const changes = path + "/changes";
  const read = async (): Promise<Board> =>
    (await other.request.get(path)).json();
  const change = async (command: object): Promise<Board> => {
    const response = await other.request.post(changes, {
      headers: { Origin: origin },
      data: { ...command, version: (await read()).version },
    });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const openSource = async (page: Page) => {
    await page
      .getByRole("article")
      .filter({ hasText: "Vista beta" })
      .getByRole("button", { name: "Llevar al tablero" })
      .click();
    await expect(
      page.getByRole("dialog").getByLabel("Título", { exact: true }),
    ).toHaveValue("Vista beta");
  };
  await other.goto(origin + "/?proyecto=beta#solicitudes");
  await openSource(panel);
  await openSource(other);
  const dialog = panel.getByRole("dialog");
  const create = dialog.getByRole("button", { name: "Crear tarjeta" });
  const title = dialog.getByLabel("Título", { exact: true });
  const description = dialog.getByLabel("Descripción", { exact: true });
  const column = dialog.getByRole("combobox", { name: "Columna", exact: true });
  const error = dialog.getByRole("alert");
  await title.fill("Mi borrador");
  await other.getByRole("button", { name: "Crear tarjeta" }).click();
  await expect(other.getByRole("dialog")).toHaveCount(0);
  await create.click();
  await expect(error).toContainText("La solicitud ya tiene una tarjeta");
  await expect(title).toHaveValue("Mi borrador");
  await dialog.getByRole("button", { name: /Abrir tarjeta existente/ }).click();
  await expect(title).toHaveValue("Vista beta");
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  expect((await read()).cards.filter((c) => c.requestId)).toHaveLength(1);

  const newCard = panel.getByRole("button", {
    name: "Nueva tarjeta",
    exact: true,
  });
  const bump = (label: string) =>
    change({ type: "column.create", title: label, color: "blue" });
  await newCard.click();
  await title.fill("Creación concurrente");
  await description.fill("Conservar **Markdown**");
  await bump("Temporal");
  await create.click();
  await expect(dialog).toHaveCount(0);
  const saved = (await read()).cards.filter(
    (c) => c.title === "Creación concurrente",
  );
  expect(saved).toHaveLength(1);
  expect(saved[0].description).toBe("Conservar **Markdown**");

  await newCard.click();
  await title.fill("Tarjeta pendiente");
  await description.fill("No perder texto");
  await dialog.getByLabel("Prioridad").selectOption("high");
  await dialog
    .getByLabel("Título para el tablero compartido")
    .fill("Vista de prueba");
  const temporary = (await read()).columns.find((c) => c.title === "Temporal")!;
  await column.selectOption(temporary.id);
  await change({ type: "column.delete", id: temporary.id });
  await create.click();
  await expect(error).toContainText("Revisa la columna");
  await expect(column).toHaveValue(temporary.id);
  await column.selectOption({ label: "Pendiente" });

  let attempts = 0;
  await panel.route(changes, async (route) => {
    attempts++;
    if (attempts <= 2) await bump("Cambio " + attempts);
    await route.continue();
  });
  await create.click();
  await expect(error).toContainText("volvió a cambiar");
  expect(attempts).toBe(2);
  await panel.unroute(changes);
  await bump("Nuevo cambio");
  await panel.route(path, (route) => route.abort(), { times: 1 });
  await create.click();
  await expect(error).toContainText("No se pudo actualizar el tablero");
  let networkAttempts = 0;
  await panel.route(changes, (route) => {
    networkAttempts++;
    return route.abort();
  });
  await create.click();
  await expect(error).toContainText("No se pudo conectar");
  expect(networkAttempts).toBe(1);
  await panel.unroute(changes);
  await expect(title).toHaveValue("Tarjeta pendiente");
  await expect(description).toHaveValue("No perder texto");
  await expect(dialog.getByLabel("Prioridad")).toHaveValue("high");
  await expect(
    dialog.getByLabel("Título para el tablero compartido"),
  ).toHaveValue("Vista de prueba");
  await create.click();
  await expect(dialog).toHaveCount(0);
  expect(
    (await read()).cards.filter((c) => c.title === "Tarjeta pendiente"),
  ).toHaveLength(1);
  await other.close();
}
