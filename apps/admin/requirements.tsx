import React, { useState } from "react";
import type { Board, Card, Requirement } from "../api/board-contracts.ts";
import { tr } from "./i18n.ts";
import { fold } from "./tags.tsx";

const kinds = { development: tr("Desarrollo"), deployment: tr("Despliegue") };

export function PendingRequirements({ card }: { card: Card }) {
  const pending = card.requirements.filter((entry) => entry.pending);
  if (!pending.length) return null;
  return (
    <span className="card-field-hint">
      {tr("Requisitos pendientes")} · {pending.length}
    </span>
  );
}

export function RequirementPicker({
  board,
  card,
  editable,
  selected,
  change,
  code,
}: {
  board: Board;
  card?: Card;
  editable: boolean;
  selected: Requirement[];
  change: (next: Requirement[]) => void;
  code: (entry: Card) => string;
}) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Requirement["kind"]>("development");
  const needle = fold(query.trim()).replace(/^#/, "");
  const matches = needle
    ? board.cards.filter(
        (c) =>
          c.id !== card?.id &&
          !selected.some((r) => r.kind === kind && r.id === c.id) &&
          (String(c.number) === needle ||
            fold(code(c) + " " + c.title).includes(needle)),
      )
    : [];
  const dependents = board.cards.flatMap((c) =>
    c.requirements
      .filter((r) => r.id === card?.id)
      .map((r) => ({ card: c, kind: r.kind })),
  );
  if (
    !editable &&
    !selected.length &&
    !dependents.length &&
    !card?.deployedRevision
  )
    return null;
  return (
    <details
      className="card-requirements"
      open={
        !!card?.requirements.length ||
        !!dependents.length ||
        !!card?.deployedRevision
      }
    >
      <summary>{tr("Requisitos y dependientes")}</summary>
      {card?.deployedRevision && (
        <small>
          {tr("Revisión publicada")} · {card.deployedRevision}
        </small>
      )}
      {selected.map(({ id, kind }) => {
        const related = board.cards.find((c) => c.id === id);
        const column = board.columns.find((c) => c.id === related?.columnId);
        const pending =
          related?.requirements.some((r) => r.kind === kind && r.pending) ||
          (kind === "development"
            ? column?.stage !== "done"
            : !related?.deployedRevision);
        return (
          <div key={id + kind}>
            <span>
              {related
                ? code(related) + " · " + related.title
                : tr("Requisito no disponible.")}
            </span>
            <small>
              {kinds[kind]} · {column?.title} ·{" "}
              {pending ? tr("Sin cumplir") : tr("Cumplido")}
            </small>
            {editable && (
              <button
                type="button"
                className="text-button"
                onClick={() =>
                  change(selected.filter((r) => r.kind !== kind || r.id !== id))
                }
              >
                {tr("Quitar requisito")} {related && code(related)} ·{" "}
                {kinds[kind]}
              </button>
            )}
          </div>
        );
      })}
      {editable && (
        <>
          <label>
            {tr("Tipo de requisito")}
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as Requirement["kind"])}
            >
              {Object.entries(kinds).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr("Buscar requisito")}
            <input
              type="search"
              autoComplete="off"
              placeholder={tr("Número o título")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
            />
          </label>
          {needle && (
            <div className="requirement-results">
              {matches.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  onClick={() => {
                    change([...selected, { id: c.id, kind }]);
                    setQuery("");
                  }}
                >
                  {code(c)} · {c.title}
                </button>
              ))}
              {!matches.length && <small>{tr("Sin coincidencias")}</small>}
            </div>
          )}
        </>
      )}
      {!!dependents.length && <h3>{tr("Dependen de esta tarjeta")}</h3>}
      {dependents.map(({ card: c, kind }) => (
        <div key={c.id + kind}>
          {code(c)} · {c.title}
          <small>
            {kinds[kind]} ·{" "}
            {board.columns.find((column) => column.id === c.columnId)?.title}
          </small>
        </div>
      ))}
    </details>
  );
}
