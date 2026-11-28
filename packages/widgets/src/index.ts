import { createClient, type Options, type Suggestion } from "@evolv/sdk";
export interface WidgetOptions extends Options {
  locale?: "es" | "en" | "pt";
  theme?: { accent?: string; mode?: "light" | "dark" | "system" };
}
const strings = {
  es: [
    "Solicitudes",
    "Nueva solicitud",
    "Título",
    "Descripción",
    "Enviar a revisión",
    "En revisión",
    "Aprobada",
    "Rechazada",
    "Votar",
    "Retirar voto",
    "Todavía no hay solicitudes.",
    "Solicitud enviada",
    "Anterior",
    "Siguiente",
    "Cargando…",
    "Actualizar",
  ],
  pt: [
    "Solicitações",
    "Nova solicitação",
    "Título",
    "Descrição",
    "Enviar para revisão",
    "Em revisão",
    "Aprovada",
    "Rejeitada",
    "Votar",
    "Retirar voto",
    "Ainda não há solicitações.",
    "Solicitação enviada",
    "Anterior",
    "Próxima",
    "Carregando…",
    "Atualizar",
  ],
  en: [
    "Requests",
    "New request",
    "Title",
    "Description",
    "Submit for review",
    "Pending review",
    "Approved",
    "Rejected",
    "Vote",
    "Remove vote",
    "No requests yet.",
    "Request submitted",
    "Previous",
    "Next",
    "Loading…",
    "Refresh",
  ],
};
class EvolvRequests extends HTMLElement {}
if (!customElements.get("evolv-requests"))
  customElements.define("evolv-requests", EvolvRequests);
export function mount(target: Element, options: WidgetOptions) {
  const host = document.createElement("evolv-requests"),
    root = host.attachShadow({ mode: "open" });
  target.append(host);
  const client = createClient(options),
    t = strings[options.locale ?? "es"];
  let voting = true,
    offset = 0,
    revision = 0,
    closed = false;
  root.innerHTML = `<style>:host{display:block;color-scheme:light;color:light-dark(#202422,#edf2ef);--line:light-dark(#d5ddd8,#525e56);font:15px/1.5 system-ui}*{box-sizing:border-box}form,article{border:1px solid var(--line);padding:1rem;border-radius:10px;margin:1rem 0}label{display:grid;gap:.3rem;margin:.6rem 0}input,textarea,button{font:inherit;color:inherit;background:Canvas;border:1px solid var(--line);border-radius:6px;padding:.45rem .7rem}button{cursor:pointer}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid var(--accent,#188060)}summary{cursor:pointer;font-weight:650}p{white-space:pre-wrap;overflow-wrap:anywhere}nav{display:flex;gap:8px}small{display:block;margin:.6em 0}</style><h2></h2><form><strong></strong><label><span></span><input required maxlength="120"></label><label><span></span><textarea required maxlength="3000"></textarea></label><button></button></form><p role="status"></p><button id="refresh"></button><section></section><nav><button></button><button></button></nav>`;
  host.style.colorScheme =
    options.theme?.mode === "system"
      ? "light dark"
      : (options.theme?.mode ?? "light dark");
  if (options.theme?.accent)
    host.style.setProperty("--accent", options.theme.accent);
  const get = <E extends HTMLElement>(s: string) => root.querySelector<E>(s)!;
  get("h2").textContent = t[0];
  get("strong").textContent = t[1];
  root.querySelectorAll("span").forEach((v, i) => (v.textContent = t[i + 2]));
  get("form button").textContent = t[4];
  get("#refresh").textContent = t[15];
  const status = get("p"),
    list = get("section"),
    form = get<HTMLFormElement>("form"),
    prev = get<HTMLButtonElement>("nav button"),
    next = get<HTMLButtonElement>("nav button:last-child");
  prev.textContent = t[12];
  next.textContent = t[13];
  function card(row: Suggestion) {
    const el = document.createElement("article");
    el.innerHTML =
      "<details><summary></summary><p></p></details><small></small><button></button>";
    el.querySelector("summary")!.textContent = row.title;
    el.querySelector("p")!.textContent = row.description;
    el.querySelector("small")!.textContent =
      t[{ pending: 5, approved: 6, rejected: 7 }[row.moderation]];
    const btn = el.querySelector("button")!;
    const label = (v: boolean, n: number) => {
      btn.textContent = (v ? t[9] : t[8]) + " · " + n;
      btn.setAttribute("aria-pressed", String(v));
    };
    label(row.voted, row.votes);
    btn.hidden = !voting || row.moderation !== "approved";
    btn.onclick = async () => {
      btn.disabled = true;
      label(!row.voted, row.votes + (row.voted ? -1 : 1));
      try {
        await client.vote(row.id, !row.voted);
        await refresh();
      } catch (e) {
        label(row.voted, row.votes);
        await refresh(String(e));
      } finally {
        btn.disabled = false;
      }
    };
    return el;
  }
  async function refresh(message = "") {
    const seq = ++revision;
    status.textContent = t[14];
    try {
      const config = await client.config();
      if (closed || seq !== revision) return;
      form.hidden = !config.requests;
      voting = config.voting;
      if (!config.requests) {
        list.replaceChildren();
        status.textContent =
          options.locale === "en"
            ? "Requests disabled"
            : options.locale === "pt"
              ? "Solicitações desativadas"
              : "Solicitudes deshabilitadas";
        return;
      }
      const rows = await client.list(offset);
      if (closed || seq !== revision) return;
      list.replaceChildren(...rows.map(card));
      status.textContent = message || (rows.length ? "" : t[10]);
      prev.disabled = offset === 0;
      next.disabled = rows.length < 25;
    } catch (e) {
      if (!closed && seq === revision) {
        list.replaceChildren();
        status.textContent = String(e);
      }
    }
  }
  prev.onclick = () => {
    offset = Math.max(0, offset - 25);
    void refresh();
  };
  next.onclick = () => {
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
      await refresh(t[11]);
    } catch (e) {
      status.textContent = String(e);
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
