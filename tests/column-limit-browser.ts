import { expect, type Page } from "@playwright/test";
import type { Board } from "../apps/api/board-contracts.ts";

export async function verifyColumnLimit(panel: Page, origin: string) {
  const path = origin + "/v1/admin/projects/gamma/board";
  const read = async () =>
    (await (await panel.request.get(path)).json()) as Board;
  let board = await read();
  const lane = panel.getByRole("region", { name: "Pendiente", exact: true });
  const title = (n: number) => "Colección " + n;
  await panel.getByRole("link", { name: "Tablero", exact: true }).click();
  for (let n = 1; n <= 11; n++) {
    const response = await panel.request.post(path + "/changes", {
      headers: { origin },
      data: {
        type: "card.create",
        columnId: board.columns[0].id,
        version: board.version,
        title: title(n),
        description: "",
        priority: n === 11 ? "high" : "low",
        assignee: null,
      },
    });
    expect(response.ok()).toBe(true);
    board = await response.json();
    if (n >= 9) {
      await panel.getByRole("button", { name: "Actualizar tablero" }).click();
      await expect(lane.locator(".count")).toHaveText(
        Math.min(n, 10) + " / " + n,
      );
      await expect(lane.locator(".task-card")).toHaveCount(Math.min(n, 10));
    }
  }
  const last = lane.getByText(title(11), { exact: true });
  await expect(last).toHaveCount(0);
  const search = panel.getByRole("searchbox", { name: "Buscar tarjetas" });
  await search.fill(title(11));
  await expect(last).toBeVisible();
  await search.fill("");
  await panel.getByLabel("Filtrar por prioridad").selectOption("high");
  await expect(lane.locator(".count")).toHaveText("1 / 1");
  await expect(last).toBeVisible();
  await panel.getByRole("button", { name: "Limpiar filtros" }).click();
  const viewport = panel.viewportSize()!;
  await panel.setViewportSize({ ...viewport, height: 2000 });
  await lane
    .locator(".task-card")
    .first()
    .dragTo(lane.getByRole("button", { name: "Añadir tarjeta" }));
  await expect(
    lane.locator(".task-card").last().locator(".card-title"),
  ).toHaveText(title(1));
  expect((await read()).cards.map((c) => c.title)).toEqual(
    [2, 3, 4, 5, 6, 7, 8, 9, 10, 1, 11].map(title),
  );
  await panel.setViewportSize(viewport);
  await panel.getByRole("link", { name: "Configuración" }).click();
  const limit = panel.getByLabel("Máximo de tarjetas visibles por columna");
  await expect(limit).toHaveValue("10");
  await limit.fill("11");
  const saved = panel.waitForResponse(
    (r) =>
      r.url().endsWith("/gamma/settings") && r.request().method() === "PUT",
  );
  await panel.getByRole("button", { name: "Guardar configuración" }).click();
  expect((await saved).ok()).toBe(true);
  await panel.getByRole("link", { name: "Tablero", exact: true }).click();
  await expect(lane.locator(".count")).toHaveText("11 / 11");
  await expect(last).toBeVisible();
  await panel.getByRole("link", { name: "Roadmap", exact: true }).click();
}
