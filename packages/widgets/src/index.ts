import { message, errorMessage } from "./messages.js";
import { createClient, type Suggestion } from "@evolv/sdk";
import { element, label, type WidgetOptions } from "./surface.js";
import { voteButton } from "./votebutton.js";
import { commentThread } from "./comments.js";
export type { WidgetOptions } from "./surface.js";
class EvolvRequests extends HTMLElement {}
if (!customElements.get("evolv-requests"))
  customElements.define("evolv-requests", EvolvRequests);
export function mount(target: Element, options: WidgetOptions) {
  const host = document.createElement("evolv-requests"),
    root = host.attachShadow({ mode: "open" });
  target.append(host);
  const client = createClient(options);
  let locale = options.locale ?? "es";
  const t = (key: string) => message(locale, key);
  let comments = false;
  const filters: {
    q?: string;
    tag?: string;
    moderation?: Suggestion["moderation"];
  } = {};
  let voting = true,
    offset = 0,
    revision = 0,
    closed = false;
  const template = document.createElement("template");
  template.innerHTML = `<style>:host{display:block;color-scheme:light;color:light-dark(#202422,#edf2ef);--line:light-dark(#d5ddd8,#525e56);font:15px/1.5 system-ui}*{box-sizing:border-box}form,article{border:1px solid var(--line);padding:1rem;border-radius:10px;margin:1rem 0}label{display:grid;gap:.3rem;margin:.6rem 0}input,textarea,button{font:inherit;color:inherit;background:Canvas;border:1px solid var(--line);border-radius:6px;padding:.45rem .7rem}button{cursor:pointer}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid var(--accent,#188060)}summary{cursor:pointer;font-weight:650}p{white-space:pre-wrap;overflow-wrap:anywhere}nav{display:flex;gap:8px}small{display:block;margin:.6em 0}</style><h2></h2><form><strong></strong><label><span></span><input required maxlength="120"></label><label><span></span><textarea required maxlength="3000"></textarea></label><button></button></form><p role="status"></p><button id="refresh"></button><section></section><nav><button></button><button></button></nav>`;
  if (options.styleNonce)
    template.content.querySelector("style")!.nonce = options.styleNonce;
  root.append(template.content);
  host.style.colorScheme =
    options.theme?.mode === "system"
      ? "light dark"
      : (options.theme?.mode ?? "light dark");
  if (options.theme?.accent)
    host.style.setProperty("--accent", options.theme.accent);
  const get = <E extends HTMLElement>(s: string) => root.querySelector<E>(s)!;
  const search = element("input"),
    tagInput = element("input"),
    state = element("select"),
    filtersForm = element("form");
  function translate(next: typeof locale) {
    locale = next;
    host.lang = locale;
    get("h2").textContent = t("Solicitudes");
    get("strong").textContent = t("Nueva solicitud");
    root
      .querySelectorAll("form:first-of-type label span")
      .forEach((v, i) => (v.textContent = t(["Título", "Descripción"][i])));
    get("form button").textContent = t("Enviar a revisión");
    get("#refresh").textContent = t("Actualizar");
    prev.textContent = t("Anterior");
    nextPage.textContent = t("Siguiente");
    state.replaceChildren();
    state.add(new Option(t("Todos"), ""));
    ["pending", "approved", "rejected"].forEach((s, i) =>
      state.add(new Option(t(["En revisión", "Aprobada", "Rechazada"][i]), s)),
    );
    filtersForm.replaceChildren(
      label(t("Buscar solicitudes"), search),
      label(t("Etiqueta"), tagInput),
      label(t("Moderación"), state),
      element("button", t("Buscar")),
    );
  }
  get("#refresh").after(filtersForm);
  filtersForm.onsubmit = (e) => {
    e.preventDefault();
    offset = 0;
    filters.q = search.value;
    filters.tag = tagInput.value;
    filters.moderation = state.value as Suggestion["moderation"];
    void refresh();
  };
  const status = get("p"),
    list = get("section"),
    form = get<HTMLFormElement>("form"),
    prev = get<HTMLButtonElement>("nav button"),
    nextPage = get<HTMLButtonElement>("nav button:last-child");
  form.hidden = true;
  translate(locale);
  function card(row: Suggestion) {
    const el = document.createElement("article");
    el.innerHTML =
      "<details><summary></summary><p></p></details><small></small><button></button>";
    el.querySelector("summary")!.textContent = row.title;
    el.querySelector("p")!.textContent = row.description;
    el.querySelector("small")!.textContent = t(
      { pending: "En revisión", approved: "Aprobada", rejected: "Rechazada" }[
        row.moderation
      ],
    );
    const detail = el.querySelector("details")!;
    if (row.tags?.length) detail.append(element("small", row.tags.join(" · ")));
    const stages: Record<string, string> = {
      backlog: t("Pendiente"),
      planned: t("Planificada"),
      in_progress: t("En desarrollo"),
      done: t("Terminada"),
    };
    detail.append(element("small", stages[row.development] ?? row.development));
    if (row.onRoadmap)
      detail.append(element("small", t("Publicada en el roadmap")));
    if (row.duplicateOf)
      detail.append(element("small", t("Solicitud duplicada")));
    if (comments && row.moderation === "approved") {
      detail.ontoggle = () => {
        if (detail.open && !detail.querySelector("section"))
          detail.append(
            commentThread(client, row.id, locale, !!options.visitor),
          );
      };
    }
    const placeholder = el.querySelector("button")!;
    if (voting && options.visitor && row.moderation === "approved")
      placeholder.replaceWith(
        element(
          "small",
          row.votes + " " + t(row.votes === 1 ? "voto" : "votos"),
        ),
      );
    else if (voting && row.moderation === "approved")
      placeholder.replaceWith(
        voteButton(
          client,
          row,
          { vote: t("Votar"), remove: t("Retirar voto") },
          (e) => {
            status.textContent = errorMessage(locale, e);
          },
        ),
      );
    else placeholder.remove();
    return el;
  }
  async function refresh(message = "") {
    const seq = ++revision;
    status.textContent = t("Cargando…");
    try {
      const config = await client.config();
      if (closed || seq !== revision) return;
      const requestedLocale = options.locale ?? config.locale;
      if (requestedLocale !== locale) translate(requestedLocale);
      form.hidden =
        !!options.visitor || !config.requests || !config.submissions;
      filtersForm.hidden = !config.requests;
      comments = config.comments;
      host.style.setProperty(
        "--accent",
        options.theme?.accent ?? config.accent,
      );
      voting = config.voting;
      if (!config.requests) {
        list.replaceChildren();
        status.textContent = t("Solicitudes deshabilitadas");
        return;
      }
      const rows = await client.list(offset, filters);
      if (closed || seq !== revision) return;
      list.replaceChildren(...rows.map(card));
      status.textContent =
        message || (rows.length ? "" : t("Todavía no hay solicitudes."));
      prev.disabled = offset === 0;
      nextPage.disabled = rows.length < 25;
    } catch (e) {
      if (!closed && seq === revision) {
        list.replaceChildren();
        status.textContent = errorMessage(locale, e);
      }
    }
  }
  prev.onclick = () => {
    offset = Math.max(0, offset - 25);
    void refresh();
  };
  nextPage.onclick = () => {
    offset += 25;
    void refresh();
  };
  get("#refresh").onclick = () => void refresh();
  let clientId = crypto.randomUUID();
  form.oninput = () => {
    clientId = crypto.randomUUID();
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = get<HTMLButtonElement>("form button");
    btn.disabled = true;
    try {
      await client.submit({
        title: get<HTMLInputElement>("input").value,
        description: get<HTMLTextAreaElement>("textarea").value,
        clientId,
      });
      if (closed) return;
      form.reset();
      clientId = crypto.randomUUID();
      offset = 0;
      host.dispatchEvent(new CustomEvent("evolv:submitted", { bubbles: true }));
      await refresh(t("Solicitud enviada"));
    } catch (e) {
      status.textContent = errorMessage(locale, e);
    } finally {
      btn.disabled = false;
    }
  };
  void refresh();
  const unmount = () => {
    closed = true;
    client.dispose();
    host.remove();
  };
  return {
    unmount,
    update: (next: WidgetOptions) => {
      unmount();
      return mount(target, next);
    },
  };
}
