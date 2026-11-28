import type { createClient, Suggestion } from "@evolv/sdk";
import { element } from "./surface.js";
export function voteButton(
  client: ReturnType<typeof createClient>,
  initial: Suggestion,
  names: { vote: string; remove: string },
  report: (e: unknown) => void,
) {
  const button = element("button");
  let row = initial;
  function show(active: boolean, count: number) {
    button.textContent = (active ? names.remove : names.vote) + " · " + count;
    button.setAttribute("aria-pressed", String(active));
  }
  show(row.voted, row.votes);
  button.disabled = row.moderation !== "approved";
  button.onclick = async () => {
    button.disabled = true;
    show(!row.voted, row.votes + (row.voted ? -1 : 1));
    try {
      await client.vote(row.id, !row.voted);
    } catch (e) {
      report(e);
    } finally {
      show(row.voted, row.votes);
      try {
        row = await client.detail(row.id);
        show(row.voted, row.votes);
      } catch (e) {
        report(e);
      }
      button.disabled = row.moderation !== "approved";
    }
  };
  return button;
}
