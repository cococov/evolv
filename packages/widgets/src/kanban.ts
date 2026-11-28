import type { SharedBoard } from "@evolv/sdk";
import { message } from "./messages.js";
import { element, moduleView, type WidgetOptions } from "./surface.js";

export function boardView(
  columns: SharedBoard,
  locale: "es" | "en" | "pt",
  accent: string,
  styleNonce?: string,
) {
  const host = element("div");
  host.lang = locale;
  host.style.setProperty("--board-accent", accent);
  const root = host.attachShadow({ mode: "open" });
  const style = element(
    "style",
    `
    :host { display:block; font:15px/1.5 system-ui,sans-serif; color:CanvasText; background:Canvas }
    * { box-sizing:border-box }
    h2 { margin:0 0 .75rem; font-size:1.5rem; letter-spacing:-.035em }
    .columns { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(min(200px,85%),1fr); gap:12px; overflow-x:auto; padding-bottom:6px }
    section { min-width:0; padding:14px; border-radius:12px; background:color-mix(in srgb,var(--board-accent) 8%,Canvas); border:1px solid color-mix(in srgb,var(--board-accent) 20%,Canvas) }
    h3 { margin:0 0 12px; font-size:1rem; overflow-wrap:anywhere; display:flex; align-items:baseline; gap:8px }
    h3::before { content:""; flex:none; width:8px; height:8px; border-radius:50%; background:var(--board-accent) }
    ul { list-style:none; margin:0; padding:0; display:grid; gap:8px }
    li { padding:10px 12px; border:1px solid color-mix(in srgb,CanvasText 18%,Canvas); background:Canvas; border-radius:8px; overflow-wrap:anywhere }
    small { color:color-mix(in srgb,CanvasText 75%,Canvas) }
  `,
  );
  if (styleNonce) style.nonce = styleNonce;
  const grid = element("div");
  grid.className = "columns";
  for (const column of columns) {
    const lane = element("section");
    lane.append(element("h3", column.title));
    if (column.cards.length) {
      const list = element("ul");
      for (const card of column.cards) list.append(element("li", card.title));
      lane.append(list);
    } else {
      lane.append(element("small", message(locale, "Sin tarjetas")));
    }
    grid.append(lane);
  }
  root.append(style, element("h2", message(locale, "Tablero")), grid);
  return host;
}

export function mountKanban(target: Element, options: WidgetOptions) {
  return moduleView(target, "kanban", options, async (ui, config) => {
    const { t } = ui;
    if (!config.kanban || !config.boardShared) {
      ui.status.textContent = t("El tablero es privado.");
      return;
    }
    const columns = await ui.client.board();
    if (!ui.active) return;
    ui.content.append(
      boardView(
        columns,
        options.locale ?? config.locale,
        options.theme?.accent ?? config.accent,
        options.styleNonce,
      ),
    );
  });
}
