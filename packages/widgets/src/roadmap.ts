import { moduleView, element, action, type WidgetOptions } from "./surface.js";
export function mountRoadmap(target: Element, options: WidgetOptions) {
  return moduleView(target, "roadmap", options, async (ui, config) => {
    const { t } = ui;
    if (!config.roadmap) {
      ui.status.textContent = t("Roadmap deshabilitado");
      return;
    }
    const group = {
      now: element("section"),
      next: element("section"),
      later: element("section"),
    };
    ui.content.append(element("h2", "Roadmap"));
    for (const [i, node] of Object.values(group).entries()) {
      node.append(
        element("h3", [t("Ahora"), t("Después"), t("Más adelante")][i]),
      );
      ui.content.append(node);
    }
    let offset = 0;
    const more = action(t("Ver más"), () => {
      void page().catch(ui.error);
    });
    ui.content.append(more);
    async function page() {
      more.disabled = true;
      try {
        const rows = await ui.client.roadmap(offset);
        if (!ui.active) return;
        for (const entry of rows) {
          const article = element("article");
          article.append(
            element("strong", entry.title),
            element("p", entry.description),
          );
          group[entry.horizon].append(article);
        }
        offset += rows.length;
        more.hidden = rows.length < 25;
        ui.status.textContent = offset
          ? ""
          : t("Todavía no hay publicaciones.");
      } finally {
        more.disabled = false;
      }
    }
    await page();
  });
}
