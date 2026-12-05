import { tr } from "./i18n.ts";
import React, { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  Board,
  Card,
  Change,
  Column,
  WorkflowStage,
} from "../api/board-contracts.ts";
import { Icon } from "./icons.tsx";
import { TagPicker } from "./tags.tsx";
export type Command = Change extends infer C
  ? C extends Change
    ? Omit<C, "version">
    : never
  : never;
export type Save = (command: Command) => Promise<void>;
export const priorities = {
  low: tr("Baja"),
  medium: tr("Media"),
  high: tr("Alta"),
};
const colors = {
  slate: tr("Pizarra"),
  amber: tr("Ámbar"),
  violet: tr("Violeta"),
  green: tr("Verde"),
  blue: tr("Azul"),
  rose: tr("Rosa"),
};
const stages = {
  ideas: tr("Ideas"),
  backlog: "Backlog",
  refinement: tr("Refinamiento"),
  in_progress: tr("En curso"),
  in_review: tr("En revisión"),
  done: tr("Terminado"),
  discarded: tr("Descartado"),
};
export type Source = { id: string; title: string; description: string };
export function cardCode(project: string, card: Card) {
  return project.toUpperCase() + "-" + String(card.number).padStart(2, "0");
}
export function Modal({
  title,
  close,
  busy,
  error,
  children,
}: {
  title: string;
  close: () => void;
  busy: boolean;
  error: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="dialog-head">
        <h2 id="dialog-title">{title}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label={tr("Cerrar")}
          disabled={busy}
          onClick={close}
        >
          <Icon name="close" />
        </button>
      </div>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {children}
    </dialog>
  );
}
type EditorProps = {
  board: Board;
  busy: boolean;
  error: string;
  save: Save;
  close: () => void;
};
export function CardEditor({
  board,
  card,
  columnId,
  source,
  project,
  editable,
  busy,
  error,
  save,
  close,
}: EditorProps & {
  card?: Card;
  columnId: string;
  source?: Source;
  project: string;
  editable: boolean;
}) {
  const [title, setTitle] = useState(card?.title ?? source?.title ?? ""),
    [description, setDescription] = useState(
      card?.description ?? source?.description ?? "",
    ),
    [priority, setPriority] = useState<Card["priority"]>(
      card?.priority ?? "medium",
    ),
    [tags, setTags] = useState(card?.tags ?? []),
    [publicTitle, setPublicTitle] = useState(card?.publicTitle ?? ""),
    [assignee, setAssignee] = useState(card?.assignee ?? ""),
    [column, setColumn] = useState(columnId);
  const siblings = board.cards.filter((c) => c.columnId === columnId);
  const [before, setBefore] = useState(
    card
      ? (siblings[siblings.findIndex((c) => c.id === card.id) + 1]?.id ?? "")
      : "",
  );
  const [deleting, setDeleting] = useState(false);
  const choices = board.cards.filter(
    (c) => c.columnId === column && c.id !== card?.id,
  );
  const stage = board.columns.find((lane) => lane.id === card?.columnId)?.stage;
  const managed = board.columns.some((lane) => lane.stage === "refinement");
  const active = board.columns.find((lane) => lane.stage === "in_progress");
  const planning = stage === "refinement";
  const canDevelop =
    !managed || (stage === "in_progress" && card?.planApproved);
  return (
    <Modal
      title={
        deleting
          ? tr("Eliminar tarjeta")
          : card
            ? cardCode(project, card)
            : tr("Nueva tarjeta")
      }
      {...{ close, busy, error }}
    >
      {deleting && card ? (
        <>
          <p>
            {tr("¿Eliminar «")}
            {card.title}
            {tr("» del tablero?")}
          </p>
          <div className="dialog-actions">
            <button disabled={busy} onClick={() => setDeleting(false)}>
              {tr("Cancelar")}
            </button>
            <button
              className="danger"
              disabled={busy}
              onClick={() => save({ type: "card.delete", id: card.id })}
            >
              {tr("Eliminar tarjeta")}
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!editable || !title.trim()) return;
            const fields = {
              tags,
              publicTitle,
              title,
              description,
              priority,
              assignee: assignee || null,
              columnId: column,
            };
            void save(
              card
                ? {
                    type: "card.update",
                    id: card.id,
                    beforeId: before || null,
                    ...fields,
                  }
                : {
                    type: "card.create",
                    ...fields,
                    ...(source ? { requestId: source.id } : {}),
                  },
            );
          }}
        >
          <fieldset disabled={!editable || busy}>
            <label>
              {tr("Título")}
              <input
                autoFocus
                required
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={tr("Nombre de la tarjeta")}
              />
            </label>
            <label>
              {tr("Descripción")}
              <textarea
                rows={3}
                maxLength={3000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  editable ? tr("Añade los detalles de la tarea") : ""
                }
              />
            </label>
            <div className="form-pair">
              <label>
                {tr("Prioridad")}
                <select
                  value={priority}
                  onChange={(e) =>
                    setPriority(e.target.value as Card["priority"])
                  }
                >
                  {Object.entries(priorities).map(([value, name]) => (
                    <option key={value} value={value}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {tr("Responsable")}
                <select
                  value={assignee}
                  onChange={(e) => setAssignee(e.target.value)}
                >
                  <option value="">{tr("Sin asignar")}</option>
                  {board.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="form-pair">
              <label>
                {tr("Columna")}
                <select
                  value={column}
                  onChange={(e) => {
                    setColumn(e.target.value);
                    setBefore("");
                  }}
                >
                  {board.columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </label>
              {card && (
                <label>
                  {tr("Posición")}
                  <select
                    value={before}
                    onChange={(e) => setBefore(e.target.value)}
                  >
                    <option value="">{tr("Al final")}</option>
                    {choices.map((c) => (
                      <option key={c.id} value={c.id}>
                        {tr("Antes de") + " "}
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <TagPicker
              catalog={board.tags}
              selected={tags}
              change={setTags}
              editable={editable}
            />
            <label>
              {tr("Título para el tablero compartido")}
              <input
                value={publicTitle}
                maxLength={120}
                placeholder={tr("Deja en blanco para mantenerla privada")}
                onChange={(e) => setPublicTitle(e.target.value)}
              />
            </label>
          </fieldset>
          {(source || card?.requestId) && (
            <p className="source-note">
              <Icon name="link" size={15} />
              {" " + tr("Vinculada a una solicitud aprobada")}
            </p>
          )}
          {card?.plan && (
            <section className="card-workflow">
              <h3>{tr("Plan de implementación")}</h3>
              <pre>{card.plan}</pre>
            </section>
          )}
          {card?.result && (
            <section className="card-workflow">
              <h3>{tr("Resultado para revisión")}</h3>
              <pre>{card.result}</pre>
            </section>
          )}
          <div className="dialog-actions">
            {card && board.codexRepository && (planning || canDevelop) && (
              <a
                className="secondary"
                href={
                  "codex://new?" +
                  new URLSearchParams({
                    originUrl: board.codexRepository,
                    prompt: planning
                      ? `Usa $evolv para planificar la tarjeta ${cardCode(project, card)}. Guarda el plan en Evolv para que pueda revisarlo.`
                      : `Usa $evolv para desarrollar la tarjeta ${cardCode(project, card)}. Sigue el plan aprobado si corresponde, ejecuta las pruebas y deja el resultado para revisión.`,
                  })
                }
              >
                {planning
                  ? tr("Planificar con Codex")
                  : tr("Desarrollar con Codex")}
              </a>
            )}
            {card?.plan && planning && active && editable && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const unchanged =
                    title === card.title &&
                    description === card.description &&
                    JSON.stringify(tags) === JSON.stringify(card.tags ?? []);
                  if (!unchanged) {
                    alert(
                      tr(
                        "Guarda los cambios de la tarjeta y vuelve a planificar antes de aprobar.",
                      ),
                    );
                    return;
                  }
                  void save({
                    type: "card.move",
                    id: card.id,
                    columnId: active.id,
                    beforeId: null,
                  });
                }}
              >
                {tr("Aprobar plan y pasar a En curso")}
              </button>
            )}
            {card && editable && (
              <button
                type="button"
                className="icon-button delete-action"
                aria-label={tr("Eliminar tarjeta")}
                onClick={() => setDeleting(true)}
                disabled={busy}
              >
                <Icon name="trash" />
              </button>
            )}
            <button type="button" onClick={close} disabled={busy}>
              {editable ? tr("Cancelar") : tr("Cerrar detalle")}
            </button>
            {editable && (
              <button className="primary" disabled={!title.trim() || busy}>
                {busy
                  ? tr("Guardando…")
                  : card
                    ? tr("Guardar cambios")
                    : tr("Crear tarjeta")}
              </button>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}
export function ColumnEditor({
  board,
  column,
  busy,
  error,
  save,
  close,
}: EditorProps & { column?: Column }) {
  const [title, setTitle] = useState(column?.title ?? ""),
    [color, setColor] = useState<Column["color"]>(column?.color ?? "blue"),
    [stage, setStage] = useState<WorkflowStage>(column?.stage ?? null),
    [deleting, setDeleting] = useState(false);
  const index = board.columns.findIndex((c) => c.id === column?.id);
  const hasCards = board.cards.some((c) => c.columnId === column?.id);
  return (
    <Modal
      title={
        deleting
          ? tr("Eliminar columna")
          : column
            ? tr("Editar columna")
            : tr("Nueva columna")
      }
      {...{ busy, error, close }}
    >
      {deleting && column ? (
        <>
          <p>
            {tr("¿Eliminar la columna «")}
            {column.title}
            {tr("»?")}
          </p>
          <div className="dialog-actions">
            <button disabled={busy} onClick={() => setDeleting(false)}>
              {tr("Cancelar")}
            </button>
            <button
              disabled={busy}
              className="danger"
              onClick={() => save({ type: "column.delete", id: column.id })}
            >
              {tr("Eliminar columna")}
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim())
              void save(
                column
                  ? {
                      type: "column.update",
                      id: column.id,
                      title,
                      color,
                      stage,
                    }
                  : { type: "column.create", title, color, stage },
              );
          }}
        >
          <fieldset disabled={busy}>
            <label>
              {tr("Nombre")}
              <input
                autoFocus
                required
                maxLength={40}
                placeholder={tr("Nombre de la columna")}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              {tr("Etapa del flujo")}
              <select
                value={stage ?? ""}
                onChange={(e) =>
                  setStage((e.target.value || null) as WorkflowStage)
                }
              >
                <option value="">{tr("Sin etapa asignada")}</option>
                {Object.entries(stages).map(([value, name]) => (
                  <option
                    key={value}
                    value={value}
                    disabled={board.columns.some(
                      (lane) => lane.id !== column?.id && lane.stage === value,
                    )}
                  >
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="palette">
              <legend>Color</legend>
              {(Object.keys(colors) as Column["color"][]).map((v) => (
                <label title={colors[v]} key={v} className={"swatch tone-" + v}>
                  <input
                    type="radio"
                    name="color"
                    aria-label={colors[v]}
                    checked={color === v}
                    onChange={() => setColor(v)}
                  />
                  {color === v && <Icon name="check" size={16} />}
                </label>
              ))}
            </fieldset>
          </fieldset>
          {column && (
            <div className="column-moves">
              <span>{tr("Mover columna")}</span>
              <button
                type="button"
                aria-label={tr("Mover a la izquierda")}
                disabled={busy || index === 0}
                onClick={() =>
                  save({
                    type: "column.move",
                    id: column.id,
                    direction: "left",
                  })
                }
              >
                <Icon name="left" />
              </button>
              <button
                type="button"
                aria-label={tr("Mover a la derecha")}
                disabled={busy || index === board.columns.length - 1}
                onClick={() =>
                  save({
                    type: "column.move",
                    id: column.id,
                    direction: "right",
                  })
                }
              >
                <Icon name="right" />
              </button>
            </div>
          )}
          <div className="dialog-actions">
            {column && (
              <button
                type="button"
                className="icon-button delete-action"
                disabled={busy || hasCards || board.columns.length === 1}
                title={
                  hasCards
                    ? tr("Mueve primero las tarjetas a otra columna")
                    : tr("Eliminar columna")
                }
                aria-label={tr("Eliminar columna")}
                onClick={() => setDeleting(true)}
              >
                <Icon name="trash" />
              </button>
            )}
            <button type="button" onClick={close} disabled={busy}>
              {tr("Cancelar")}
            </button>
            <button className="primary" disabled={!title.trim() || busy}>
              {column ? tr("Guardar cambios") : tr("Crear columna")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
