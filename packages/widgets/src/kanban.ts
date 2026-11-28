import { moduleView, element, type WidgetOptions } from "./surface.js";
export function mountKanban(target: Element, options: WidgetOptions) {
  return moduleView(target, "kanban", options, async (ui, config) => {
    const { t } = ui;
    if (!config.kanban || !config.boardShared) {
      ui.status.textContent = t("El tablero es privado.");
      return;
    }
    const columns = await ui.client.board();
    if (!ui.active) return;
    ui.content.append(element("h2", t("Tablero")));
    const grid = element("section");
    grid.style.cssText =
      "display:grid;grid-auto-flow:column;grid-auto-columns:minmax(180px,1fr);gap:10px;overflow:auto";
    for (const col of columns) {
      const lane = element("div");
      lane.append(element("h3", col.title));
      for (const card of col.cards) lane.append(element("article", card.title));
      if (!col.cards.length) lane.append(element("small", t("Sin tarjetas")));
      grid.append(lane);
    }
    ui.content.append(grid);
  });
}
