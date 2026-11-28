import { message, errorMessage } from "./messages.js";
import type { createClient } from "@evolv/sdk";
import { element, label, action } from "./surface.js";
export function commentThread(
  client: ReturnType<typeof createClient>,
  id: string,
  lang: string,
  visitor: boolean,
) {
  const t = (key: string) => message(lang, key);
  const box = element("section"),
    list = element("div"),
    form = element("form"),
    body = element("textarea"),
    submit = element("button", t("Enviar comentario")),
    status = element("p");
  status.setAttribute("role", "status");
  body.maxLength = 1500;
  body.required = true;
  let offset = 0,
    key = crypto.randomUUID();
  const more = action(t("Más comentarios"), () => void load());
  async function load() {
    more.disabled = true;
    try {
      const rows = await client.comments(id, offset);
      for (const c of rows) {
        const item = element("p", c.body);
        if (c.moderation !== "approved")
          item.append(
            element(
              "small",
              c.moderation === "pending" ? t("En revisión") : t("Rechazado"),
            ),
          );
        list.append(item);
      }
      offset += rows.length;
      more.hidden = rows.length < 25;
    } catch (e) {
      status.textContent = errorMessage(lang, e);
    } finally {
      more.disabled = false;
    }
  }
  form.append(label(t("Comentario"), body), submit);
  form.oninput = () => {
    key = crypto.randomUUID();
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    submit.disabled = true;
    try {
      await client.comment(id, body.value, key);
      body.value = "";
      key = crypto.randomUUID();
      status.textContent = t("Comentario enviado");
      offset = 0;
      list.replaceChildren();
      await load();
    } catch (e) {
      status.textContent = errorMessage(lang, e);
    } finally {
      submit.disabled = false;
    }
  };
  box.append(element("h3", t("Comentarios")), list, more);
  if (!visitor) box.append(form);
  box.append(status);
  void load();
  return box;
}
