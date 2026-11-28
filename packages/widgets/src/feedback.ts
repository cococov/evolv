import { moduleView, element, label, type WidgetOptions } from "./surface.js";
export function mountFeedback(target: Element, options: WidgetOptions) {
  return moduleView(target, "feedback", options, uiRender);
}
const uiRender: Parameters<typeof moduleView>[3] = (ui, config, options) => {
  const { t } = ui;
  if (!config.feedback) {
    ui.status.textContent = t("Feedback deshabilitado");
    return;
  }
  if (options.visitor && !config.anonymousFeedback) {
    ui.status.textContent = t("Inicia sesión para enviar feedback.");
    return;
  }
  const form = element("form"),
    category = element("select"),
    title = element("input"),
    description = element("textarea"),
    button = element("button", t("Enviar feedback"));
  for (const [i, name] of [
    t("Problema"),
    t("Mejora"),
    t("Comentario"),
  ].entries())
    category.add(new Option(name, ["problem", "idea", "comment"][i]));
  title.maxLength = 120;
  title.required = true;
  description.maxLength = 3000;
  description.required = true;
  description.rows = 3;
  form.append(
    label(t("Categoría"), category),
    label(t("Título del feedback"), title),
    label(t("Descripción del feedback"), description),
    button,
  );
  ui.content.append(element("h2", t("Feedback privado")), form);
  let key = crypto.randomUUID();
  form.oninput = () => {
    key = crypto.randomUUID();
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    button.disabled = true;
    try {
      await ui.client.feedback({
        title: title.value,
        description: description.value,
        category: category.value as "problem" | "idea" | "comment",
        clientId: key,
      });
      if (!ui.active) return;
      form.reset();
      key = crypto.randomUUID();
      ui.status.textContent = t("Feedback enviado");
      ui.host.dispatchEvent(
        new CustomEvent("evolv:feedback", { bubbles: true }),
      );
    } catch (e) {
      ui.error(e);
    } finally {
      button.disabled = false;
    }
  };
};
