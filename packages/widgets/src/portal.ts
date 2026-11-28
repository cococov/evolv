import { mount } from "./index.js";
import { mountFeedback } from "./feedback.js";
import { mountKanban } from "./kanban.js";
import { mountRoadmap } from "./roadmap.js";
import { surface, element, action, type WidgetOptions } from "./surface.js";
type View = "requests" | "feedback" | "kanban" | "roadmap";
export function mountPortal(
  target: Element,
  options: WidgetOptions & { views?: View[] },
) {
  const ui = surface(target, "evolv-portal", options);
  let child: { unmount: () => void } | undefined;
  async function load() {
    const cfg = await ui.client.config();
    if (!ui.active) return;
    ui.configure(cfg);
    const { t } = ui,
      nav = element("nav"),
      pane = element("div");
    const views = (
      options.views ?? (["requests", "feedback", "kanban", "roadmap"] as View[])
    ).filter((v) => cfg[v] && (v !== "kanban" || cfg.boardShared));
    const names = {
      requests: t("Solicitudes"),
      feedback: "Feedback",
      kanban: t("Tablero"),
      roadmap: "Roadmap",
    };
    const show = (v: View) => {
      child?.unmount();
      Array.from(nav.children).forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          String((b as HTMLElement).dataset.view === v),
        ),
      );
      child = {
        requests: mount,
        feedback: mountFeedback,
        kanban: mountKanban,
        roadmap: mountRoadmap,
      }[v](pane, { ...options, locale: options.locale ?? cfg.locale });
    };
    for (const v of views) {
      const b = action(names[v], () => show(v));
      b.dataset.view = v;
      nav.append(b);
    }
    ui.content.append(nav, pane);
    ui.status.textContent = views.length ? "" : t("Sin módulos disponibles");
    if (views[0]) show(views[0]);
  }
  void load().catch(ui.error);
  const unmount = () => {
    child?.unmount();
    ui.unmount();
  };
  return {
    unmount,
    update(next: typeof options) {
      unmount();
      return mountPortal(target, next);
    },
  };
}
