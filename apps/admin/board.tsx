import { activeCards } from "./kanban-visibility.ts";
import { tr } from "./i18n.ts";
import React, { useEffect, useRef, useState } from "react";
import type { Board, Card, Column } from "../api/board-contracts.ts";
import {
  CardEditor,
  ColumnEditor,
  Modal,
  cardCode,
  priorities,
  type Command,
  type Source,
} from "./dialogs.tsx";
import { createCard } from "./create-card.ts";
import { Icon } from "./icons.tsx";
import { PendingRequirements } from "./requirements.tsx";
import { fold, TagBadges, TagFilter, tagKey } from "./tags.tsx";
export type Call = <T>(
  path: string,
  method?: string,
  body?: unknown,
) => Promise<T>;
type Editor =
  | { kind: "card"; columnId: string; card?: Card; source?: Source }
  | { kind: "column"; column?: Column };
export function Kanban({
  project,
  editable,
  call,
  source,
}: {
  project: string;
  editable: boolean;
  call: Call;
  source: Source | null;
}) {
  const [board, setBoard] = useState<Board | null>(null),
    [editor, setEditor] = useState<Editor | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [refresh, setRefresh] = useState(0),
    [search, setSearch] = useState(""),
    [priority, setPriority] = useState(""),
    [tags, setTags] = useState(() => new Set<string>()),
    [dragged, setDragged] = useState<string | null>(null),
    [target, setTarget] = useState<{
      column: string;
      before: string | null;
    } | null>(null),
    [status, setStatus] = useState("");
  const path = "/projects/" + project + "/board";
  const [warning, setWarning] = useState<{
    reason: "without_plan" | "without_review";
    confirm: () => void;
  } | null>(null);
  const initialSource = useRef(source);
  const locked = useRef(false);
  useEffect(() => {
    let active = true;
    setBusy(true);
    call<Board>(path)
      .then((data) => {
        if (!active) return;
        setBoard(data);
        if (initialSource.current) {
          const src = initialSource.current;
          initialSource.current = null;
          const card = data.cards.find((c) => c.requestId === src.id);
          setEditor({
            kind: "card",
            columnId:
              card?.columnId ??
              data.columns.find((lane) => lane.stage === "ideas")?.id ??
              data.columns[0].id,
            card,
            source: src,
          });
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [path, call, refresh]);
  function open(editor: Editor) {
    setError("");
    setEditor(editor);
  }
  function close() {
    setError("");
    setEditor(null);
  }
  async function save(command: Command) {
    if (!board || busy || locked.current || !editable) return;
    locked.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (command.type === "card.create") {
        setBoard(await createCard(command, board, path, call, setBoard));
      } else
        setBoard(
          await call<Board>(path + "/changes", "POST", {
            ...command,
            version: board.version,
          }),
        );
      setEditor(null);
      setStatus(tr("Cambios guardados."));
    } catch (e) {
      const reason = (e as { workflowWarning?: unknown }).workflowWarning;
      if (
        (command.type === "card.move" || command.type === "card.update") &&
        !command.confirmWorkflow &&
        (reason === "without_plan" || reason === "without_review")
      ) {
        // Capture this command and its board version, including the drop position.
        setWarning({
          reason,
          confirm: () => {
            setWarning(null);
            void save({ ...command, confirmWorkflow: true });
          },
        });
        return;
      }
      setError(
        e instanceof Error
          ? tr(e.message)
          : tr("No se pudo guardar el cambio."),
      );
      if (
        command.type !== "card.create" &&
        (e as { status?: number }).status === 409
      ) {
        setEditor(null);
        setRefresh((n) => n + 1);
      }
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  const needle = fold(search.trim());
  const members = new Map(board?.members.map((m) => [m.id, m.name]));
  const unarchived = board ? activeCards(board) : [];
  const matches = unarchived.filter(
    (c) =>
      (!priority || c.priority === priority) &&
      (!tags.size || c.tags?.some((name) => tags.has(tagKey(name)))) &&
      (!needle ||
        fold(
          [
            c.title,
            c.description,
            ...(c.tags ?? []),
            cardCode(project, c),
            members.get(c.assignee ?? "") ?? "",
          ].join(" "),
        ).includes(needle)),
  );
  function laneView(column: Column, limit: number) {
    const found = matches.filter((card) => card.columnId === column.id);
    const cards = found.slice(0, limit);
    // Anchor an end drop before the hidden tail, even when a filter is active.
    const last = cards.at(-1);
    const order = unarchived.filter((card) => card.columnId === column.id);
    const endBefore = last
      ? (order[order.indexOf(last) + 1]?.id ?? null)
      : null;
    return { cards, total: found.length, endBefore };
  }
  const filtered = Boolean(needle || priority || tags.size);
  const canDrag = editable && !busy;
  function resetDrag() {
    setDragged(null);
    setTarget(null);
  }
  function hover(
    e: React.DragEvent<HTMLElement>,
    column: Column,
    cards: Card[],
    endBefore: string | null,
  ) {
    if (!dragged || !canDrag) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const item = (e.target as Element).closest<HTMLElement>("[data-card]");
    let before = endBefore;
    if (item) {
      const rect = item.getBoundingClientRect();
      const i = cards.findIndex((c) => c.id === item.dataset.card);
      before =
        (e.clientY < rect.top + rect.height / 2 ? cards[i] : cards[i + 1])
          ?.id ?? endBefore;
    }
    setTarget({ column: column.id, before });
  }
  function drop(
    e: React.DragEvent<HTMLElement>,
    column: Column,
    endBefore: string | null,
  ) {
    if (!dragged || !canDrag) return;
    e.preventDefault();
    const beforeId = target?.column === column.id ? target.before : endBefore;
    if (beforeId !== dragged) {
      void save({
        type: "card.move",
        id: dragged,
        columnId: column.id,
        beforeId,
      });
    }
    resetDrag();
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{tr("Tablero Kanban")}</h1>
          <p className="summary">
            {board
              ? `${unarchived.length} ${unarchived.length === 1 ? tr("tarjeta") : tr("tarjetas")} · ${board.columns.length} ${board.columns.length === 1 ? tr("columna") : tr("columnas")}`
              : tr("Cargando tablero…")}
            {!editable && " " + tr("· Solo lectura")}
          </p>
        </div>
        <div className="heading-actions">
          <a className="secondary" href="#publico">
            <Icon name="eye" size={17} />
            {tr("Vista previa pública")}
          </a>
          {editable && (
            <button
              className="primary"
              disabled={!board || busy}
              onClick={() =>
                open({ kind: "card", columnId: board!.columns[0].id })
              }
            >
              <Icon name="plus" />
              {tr("Nueva tarjeta")}
            </button>
          )}
        </div>
      </div>
      <div className="toolbar">
        <div className="search-box">
          <Icon name="search" size={17} />
          <input
            type="search"
            aria-label={tr("Buscar tarjetas")}
            placeholder={tr("Buscar tarjetas…")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <label className={"filter-select" + (priority ? " selected" : "")}>
          <Icon name="filter" size={16} />
          <select
            aria-label={tr("Filtrar por prioridad")}
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
          >
            <option value="">{tr("Prioridad")}</option>
            {Object.entries(priorities).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <Icon name="chevron" size={14} />
        </label>
        <TagFilter
          catalog={board?.tags ?? []}
          selected={tags}
          change={setTags}
        />
        <div className="toolbar-end">
          {editable && (
            <button
              className="quiet"
              disabled={!board || busy}
              onClick={() => open({ kind: "column" })}
            >
              <Icon name="column" size={16} />
              {tr("Nueva columna")}
            </button>
          )}
          <button
            className="icon-button"
            title={tr("Actualizar tablero")}
            aria-label={tr("Actualizar tablero")}
            disabled={busy}
            onClick={() => {
              setError("");
              setRefresh((n) => n + 1);
            }}
          >
            <Icon name="refresh" size={17} />
          </button>
        </div>
      </div>
      {error && !editor && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {filtered && board && (
        <div className="filter-summary" role="status">
          {matches.length === 1
            ? tr("1 coincidencia")
            : matches.length + " " + tr("coincidencias")}
          <button
            className="text-button"
            onClick={() => {
              setSearch("");
              setPriority("");
              setTags(new Set());
            }}
          >
            {tr("Limpiar filtros")}
          </button>
        </div>
      )}
      <div
        className="lanes"
        aria-label={tr("Columnas del tablero")}
        aria-busy={busy}
      >
        {board?.columns.map((column) => {
          const { cards, total, endBefore } = laneView(
            column,
            board.columnLimit,
          );
          const active = dragged && target?.column === column.id;
          return (
            <section
              key={column.id}
              aria-label={column.title}
              className={
                "lane tone-" + column.color + (active ? " drag-over" : "")
              }
              onDragOver={(e) => hover(e, column, cards, endBefore)}
              onDrop={(e) => drop(e, column, endBefore)}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node))
                  setTarget(null);
              }}
            >
              <div className="lane-head">
                <span className="stage-dot" />
                <h2>{column.title}</h2>
                <span className="count">
                  {cards.length} / {total}
                </span>
                {editable && (
                  <button
                    className="icon-button lane-menu"
                    disabled={busy}
                    onClick={() => open({ kind: "column", column })}
                    title={tr("Editar columna") + " " + column.title}
                    aria-label={tr("Editar columna") + " " + column.title}
                  >
                    <Icon name="more" size={17} />
                  </button>
                )}
              </div>
              <div className="card-stack">
                {cards.map((c) => {
                  const name = members.get(c.assignee ?? "");
                  return (
                    <button
                      key={c.id}
                      type="button"
                      data-card={c.id}
                      className={
                        "task-card" +
                        (dragged === c.id ? " dragging" : "") +
                        (active && target.before === c.id ? " drop-before" : "")
                      }
                      disabled={busy}
                      draggable={canDrag}
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", c.id);
                        setDragged(c.id);
                      }}
                      onDragEnd={resetDrag}
                      onClick={() =>
                        open({ kind: "card", columnId: column.id, card: c })
                      }
                    >
                      <span className="card-top">
                        <span className={"priority " + c.priority}>
                          <span className="level" aria-hidden="true">
                            <i />
                            <i />
                            <i />
                          </span>
                          {priorities[c.priority]}
                        </span>
                        {canDrag && (
                          <span className="grip">
                            <Icon name="grip" size={16} />
                          </span>
                        )}
                      </span>
                      <strong className="card-title">{c.title}</strong>
                      {c.description && (
                        <span className="card-desc">{c.description}</span>
                      )}
                      <PendingRequirements card={c} />
                      <TagBadges names={c.tags} catalog={board.tags} />
                      <span className="card-foot">
                        <span className="card-code">
                          {cardCode(project, c)}
                          {c.requestId && <Icon name="link" size={13} />}
                        </span>
                        <span
                          className={"avatar " + (name ? "assigned" : "")}
                          title={name ?? tr("Sin asignar")}
                          aria-label={
                            tr("Responsable:") +
                            " " +
                            (name ?? tr("Sin asignar"))
                          }
                        >
                          {name ? (
                            name
                              .trim()
                              .split(/\s+/)
                              .slice(0, 2)
                              .map((s) => s[0])
                              .join("")
                              .toUpperCase()
                          ) : (
                            <Icon name="user" size={13} />
                          )}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {active && target.before === endBefore && (
                <div className="drop-end" />
              )}
              {editable ? (
                <button
                  disabled={busy}
                  className={"add-card" + (!cards.length ? " empty" : "")}
                  onClick={() => open({ kind: "card", columnId: column.id })}
                >
                  <Icon name="plus" size={16} />
                  {tr("Añadir tarjeta")}
                </button>
              ) : (
                !cards.length && (
                  <p className="lane-empty">
                    {filtered ? tr("Sin coincidencias") : tr("Sin tarjetas")}
                  </p>
                )
              )}
            </section>
          );
        })}
      </div>
      <span className="sr-only" role="status">
        {status}
      </span>
      {board && editor?.kind === "card" && (
        <CardEditor
          key={editor.card?.id ?? "draft"}
          openLinked={(card) =>
            open({ kind: "card", columnId: card.columnId, card })
          }
          {...{ board, project, editable, busy, save, close, error }}
          columnId={editor.columnId}
          card={editor.card}
          source={editor.source}
        />
      )}
      {warning && (
        <Modal
          title={tr("Confirmar movimiento")}
          busy={busy}
          close={() => setWarning(null)}
          error=""
        >
          <p>
            {warning.reason === "without_plan"
              ? tr(
                  "La tarjeta pasará a En curso sin un plan aprobado. Codex no podrá desarrollarla.",
                )
              : tr(
                  "La tarjeta pasará a Terminado sin revisión previa. Este movimiento no confirma un despliegue.",
                )}
          </p>
          <div className="dialog-actions">
            <button type="button" onClick={() => setWarning(null)}>
              {tr("Cancelar")}
            </button>
            <button type="button" className="primary" onClick={warning.confirm}>
              {tr("Mover de todos modos")}
            </button>
          </div>
        </Modal>
      )}
      {board && editor?.kind === "column" && (
        <ColumnEditor
          {...{ board, busy, save, close, error }}
          column={editor.column}
        />
      )}
    </>
  );
}
