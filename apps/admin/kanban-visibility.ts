import type { Board, Column } from "../api/board-contracts.ts";

export function isArchived(column: Column) {
  return column.stage === "done" || column.stage === "discarded";
}

// Keep the complete board for links, dependencies and versioned mutations.
export function activeCards(board: Board) {
  const archived = new Set(
    board.columns.filter(isArchived).map((lane) => lane.id),
  );
  return board.cards.filter((card) => !archived.has(card.columnId));
}
