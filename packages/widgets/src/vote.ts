import { element, moduleView, type WidgetOptions } from "./surface.js";
import { voteButton } from "./votebutton.js";
export function mountVote(
  target: Element,
  options: WidgetOptions & { requestId: string },
) {
  return moduleView(target, "vote", options, async (ui, config, o) => {
    const { t } = ui;
    if (!config.requests || !config.voting) {
      ui.status.textContent = t("Votación deshabilitada");
      return;
    }
    const row = await ui.client.detail(o.requestId);
    if (!ui.active) return;
    if (o.visitor) {
      ui.content.append(
        element(
          "span",
          row.votes + " " + t(row.votes === 1 ? "voto" : "votos"),
        ),
      );
      return;
    }
    ui.content.append(
      voteButton(
        ui.client,
        row,
        {
          vote: t("Votar"),
          remove: t("Retirar voto"),
        },
        ui.error,
      ),
    );
  });
}
