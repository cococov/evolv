import type { Board, Card } from "../api/board-contracts.ts";
import type { Call } from "./board.tsx";
import type { Command } from "./dialogs.tsx";

type Draft = Extract<Command, { type: "card.create" }> & {
  requirements?: { id: string; kind: "development" | "deployment" }[];
};

function reviewDraft(draft: Draft, previous: Board, latest: Board) {
  const column = latest.columns.find((c) => c.id === draft.columnId);
  const prior = previous.columns.find((c) => c.id === draft.columnId);
  if (!column || column.stage !== prior?.stage)
    return "La columna cambió o ya no existe. Revisa la columna del borrador.";
  // New cards always go at the end. A refresh must not pick a replacement member.
  if (draft.assignee && !latest.members.some((m) => m.id === draft.assignee))
    return "El responsable ya no está disponible. Elige otro o deja la tarjeta sin asignar.";
  for (const { id } of draft.requirements ?? []) {
    const before = previous.cards.find((c) => c.id === id);
    const after = latest.cards.find((c) => c.id === id);
    if (
      !before ||
      !after ||
      before.columnId !== after.columnId ||
      before.plan !== after.plan ||
      before.planApproved !== after.planApproved ||
      previous.columns.find((c) => c.id === before.columnId)?.stage !==
        latest.columns.find((c) => c.id === after.columnId)?.stage ||
      dependencyState(before) !== dependencyState(after)
    )
      return "Cambiaron los requisitos. Revisa los vínculos del borrador.";
  }
}

// A prerequisite can stay in Done while an earlier dependency is reopened.
// The private board returns its links in stable order, including pending status.
function dependencyState(card: Card) {
  return JSON.stringify([
    "deployedRevision" in card ? card.deployedRevision : null,
    "requirements" in card ? card.requirements : [],
  ]);
}

export async function createCard(
  draft: Draft,
  board: Board,
  path: string,
  call: Call,
  refresh: (latest: Board) => void,
): Promise<Board> {
  let current = board;
  for (let attempt = 0; ; attempt++) {
    try {
      return await call<Board>(path + "/changes", "POST", {
        ...draft,
        version: current.version,
      });
    } catch (error) {
      const { status, code } = error as { status?: number; code?: string };
      if (
        status !== 409 ||
        (code !== "BOARD_VERSION_CONFLICT" && code !== "REQUEST_ALREADY_LINKED")
      )
        throw error;
      // Recheck the source under the same project lock as the new snapshot.
      const query = draft.requestId ? "?requestId=" + draft.requestId : "";
      const latest = await call<Board>(path + query).catch((cause) => {
        if (draft.requestId && cause.status === 404)
          throw Error(
            "La solicitud ya no está disponible. Conservamos el borrador.",
          );
        throw Error(
          "No se pudo actualizar el tablero. Conservamos el borrador. Vuelve a guardar para intentarlo.",
        );
      });
      refresh(latest);
      if (
        draft.requestId &&
        latest.cards.some((c) => c.requestId === draft.requestId)
      )
        throw Error("La solicitud ya tiene una tarjeta.");
      if (code === "REQUEST_ALREADY_LINKED") throw error;
      const problem = reviewDraft(draft, current, latest);
      if (problem) throw Error(problem);
      if (attempt > 0)
        throw Error(
          "El tablero volvió a cambiar. Revisa el borrador y guarda otra vez.",
        );
      current = latest;
    }
  }
}
