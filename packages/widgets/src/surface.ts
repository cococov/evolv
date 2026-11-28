import { message, errorMessage } from "./messages.js";
import { createClient, type Config, type Options } from "@evolv/sdk";
export interface WidgetOptions extends Options {
  visitor?: boolean;
  styleNonce?: string;
  locale?: "es" | "en" | "pt";
  theme?: { accent?: string; mode?: "light" | "dark" | "system" };
}
export const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};
export function surface(target: Element, name: string, options: WidgetOptions) {
  if (!customElements.get(name))
    customElements.define(name, class extends HTMLElement {});
  const host = document.createElement(name),
    root = host.attachShadow({ mode: "open" }),
    client = createClient(options);
  let locale = options.locale ?? "es";
  let active = true;
  const t = (key: string) => message(locale, key);
  const style = element(
    "style",
    `:host{display:block;color:CanvasText;background:Canvas;font:15px/1.5 system-ui;--line:color-mix(in srgb,CanvasText 20%,Canvas);--accent:#236448}*{box-sizing:border-box}h2,h3,p{margin:0 0 .65rem;overflow-wrap:anywhere}h2{letter-spacing:-.04em}label{display:grid;gap:.3rem;margin-bottom:.7rem;font-weight:550}input,textarea,select,button{font:inherit;color:inherit;border:1px solid var(--line);border-radius:7px;background:Canvas;padding:.5rem .7rem;max-width:100%}button{cursor:pointer}button:focus-visible,:focus-visible{outline:3px solid var(--accent);outline-offset:2px}article,section>div{border:1px solid var(--line);border-radius:10px;padding:1rem;margin:.5rem 0}nav{display:flex;gap:.5rem;flex-wrap:wrap}button[aria-pressed=true]{border-color:var(--accent)}small{color:color-mix(in srgb,CanvasText 75%,Canvas)}[hidden]{display:none!important}`,
  );
  if (options.styleNonce) style.nonce = options.styleNonce;
  const content = element("div"),
    status = element("p", t("Cargando…"));
  status.setAttribute("role", "status");
  root.append(style, content, status);
  target.append(host);
  host.style.colorScheme =
    options.theme?.mode === "dark"
      ? "dark"
      : options.theme?.mode === "light"
        ? "light"
        : "light dark";
  function configure(config: Config) {
    locale = options.locale ?? config.locale;
    host.lang = locale;
    host.style.setProperty("--accent", options.theme?.accent ?? config.accent);
  }
  function error(e: unknown) {
    if (active) status.textContent = errorMessage(locale, e);
  }
  return {
    host,
    root,
    client,
    content,
    status,
    t,
    configure,
    error,
    get active() {
      return active;
    },
    unmount() {
      active = false;
      client.dispose();
      host.remove();
    },
  };
}
export type Surface = ReturnType<typeof surface>;
export function label(text: string, field: HTMLElement) {
  const tag = element("label", text);
  tag.append(field);
  return tag;
}
export function action(text: string, fn: () => void) {
  const b = element("button", text);
  b.type = "button";
  b.onclick = fn;
  return b;
}
export function moduleView<O extends WidgetOptions>(
  target: Element,
  name: string,
  options: O,
  render: (ui: Surface, config: Config, options: O) => Promise<void> | void,
) {
  const ui = surface(target, "evolv-" + name, options);
  async function load() {
    try {
      const config = await ui.client.config();
      if (!ui.active) return;
      ui.configure(config);
      ui.content.replaceChildren();
      ui.status.textContent = "";
      await render(ui, config, options);
    } catch (e) {
      if (ui.active) {
        ui.error(e);
        ui.content.replaceChildren(action(ui.t("Reintentar"), load));
      }
    }
  }
  void load();
  return {
    unmount: ui.unmount,
    update(next: O) {
      ui.unmount();
      return moduleView(target, name, next, render);
    },
  };
}
