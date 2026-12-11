import { isArchived } from "./kanban-visibility.ts";
import { tr } from "./i18n.ts";
import React, { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  Board,
  Card,
  Change,
  Column,
  Requirement,
  WorkflowStage,
} from "../api/board-contracts.ts";
import { Icon } from "./icons.tsx";
import { MarkdownField } from "./markdown.tsx";
import { RequirementPicker } from "./requirements.tsx";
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
  className,
  headerAction,
  children,
}: {
  title: string;
  close: () => void;
  busy: boolean;
  error: string;
  className?: string;
  headerAction?: ReactNode;
  children: ReactNode;
}) {
  const titleId = React.useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        <div className="dialog-head-actions">
          {headerAction}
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
  openLinked,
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
  openLinked?: (card: Card) => void;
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
    [assignee, setAssignee] = useState(
      (card ? card.assignee : board.currentMemberId) ?? "",
    ),
    [column, setColumn] = useState(columnId);
  const siblings = board.cards.filter((c) => c.columnId === columnId);
  const [before, setBefore] = useState(
    card
      ? (siblings[siblings.findIndex((c) => c.id === card.id) + 1]?.id ?? "")
      : "",
  );
  const [deleting, setDeleting] = useState(false);
  const [imagePending, setImagePending] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [plan, setPlan] = useState(card?.plan ?? "");
  const [requirements, setRequirements] = useState<Requirement[]>(
    card?.requirements ?? [],
  );
  const choices = board.cards.filter(
    (c) => c.columnId === column && c.id !== card?.id,
  );
  const stage = board.columns.find((lane) => lane.id === card?.columnId)?.stage;
  const managed = board.columns.some((lane) => lane.stage === "refinement");
  const active = board.columns.find((lane) => lane.stage === "in_progress");
  const linked =
    !card && source
      ? board.cards.find((c) => c.requestId === source.id)
      : undefined;
  const planning = stage === "refinement";
  const planEditable =
    editable &&
    board.columns.some(
      (lane) => lane.id === column && lane.stage === "refinement",
    );
  const planChanged = plan.trim() !== (card?.plan ?? "");
  const planBlocksMove = planChanged && !planEditable;
  const expandLabel = expanded
    ? tr("Volver al modal")
    : tr("Pantalla completa");
  const canDevelop =
    (!managed || (stage === "in_progress" && card?.planApproved)) &&
    !card?.requirements.some((r) => r.kind === "development" && r.pending);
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
      className={
        deleting
          ? undefined
          : expanded
            ? "card-dialog card-dialog-expanded"
            : "card-dialog"
      }
      headerAction={
        !deleting && (
          <button
            type="button"
            className="card-expand"
            onClick={() => setExpanded(!expanded)}
          >
            <Icon name={expanded ? "minimize" : "maximize"} size={16} />
            {expandLabel}
          </button>
        )
      }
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
          className="card-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editable || !title.trim() || planBlocksMove || imagePending)
              return;
            const fields = {
              tags,
              ...((
                card ? card.requirements !== requirements : requirements.length
              )
                ? {
                    requirements: requirements.map(({ id, kind }) => ({
                      id,
                      kind,
                    })),
                  }
                : {}),
              publicTitle,
              title,
              description,
              priority,
              assignee: assignee || null,
              columnId: column,
              ...(planChanged && planEditable ? { plan } : {}),
            };
            if (linked) return;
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
          <div className="card-form-body">
            <div className="card-form-grid">
              <div className="card-content">
                <fieldset
                  className="card-title-field"
                  disabled={!editable || busy}
                >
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
                </fieldset>
                <MarkdownField
                  label={tr("Descripción")}
                  target={{
                    project,
                    cardId: card?.id,
                    columnId: column,
                    field: "description",
                  }}
                  setPending={setImagePending}
                  value={description}
                  change={setDescription}
                  editable={editable}
                  busy={busy || imagePending}
                  maxLength={3000}
                  rows={7}
                  placeholder={tr("Añade los detalles de la tarea")}
                />
                {(planEditable || card?.plan || planBlocksMove) && (
                  <MarkdownField
                    label={tr("Plan de implementación")}
                    target={{
                      project,
                      cardId: card?.id,
                      columnId: column,
                      field: "plan",
                    }}
                    setPending={setImagePending}
                    value={plan}
                    change={setPlan}
                    editable={planEditable}
                    busy={busy || imagePending}
                    maxLength={8000}
                    rows={12}
                    placeholder={tr("Añade los pasos de implementación")}
                    previewFirst={Boolean(card?.plan)}
                  />
                )}
                {card?.result && (
                  <section className="card-workflow">
                    <h3>{tr("Resultado para revisión")}</h3>
                    <pre>{card.result}</pre>
                  </section>
                )}
              </div>
              <fieldset className="card-metadata" disabled={!editable || busy}>
                <h3>{tr("Detalles de la tarjeta")}</h3>
                <div className="card-metadata-pair">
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
                      {assignee &&
                        !board.members.some((m) => m.id === assignee) && (
                          <option value={assignee} disabled>
                            {tr("Miembro no disponible.")}
                          </option>
                        )}
                      <option value="">{tr("Sin asignar")}</option>
                      {board.members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label>
                  {tr("Columna")}
                  <select
                    value={column}
                    disabled={imagePending}
                    onChange={(e) => {
                      setColumn(e.target.value);
                      setBefore("");
                    }}
                  >
                    {!board.columns.some((c) => c.id === column) && (
                      <option value={column} disabled>
                        {tr("Columna no disponible")}
                      </option>
                    )}
                    {board.columns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
                {card &&
                  !board.columns.some(
                    (lane) => lane.id === column && isArchived(lane),
                  ) && (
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
                <TagPicker
                  catalog={board.tags}
                  selected={tags}
                  change={setTags}
                  editable={editable}
                />
                <div>
                  <label>
                    {tr("Título para el tablero compartido")}
                    <input
                      value={publicTitle}
                      maxLength={120}
                      aria-describedby="card-public-title-hint"
                      onChange={(e) => setPublicTitle(e.target.value)}
                    />
                  </label>
                  <small
                    className="card-field-hint"
                    id="card-public-title-hint"
                  >
                    {tr("Deja en blanco para mantenerla privada")}
                  </small>
                </div>
                <RequirementPicker
                  board={board}
                  card={card}
                  selected={requirements}
                  change={setRequirements}
                  editable={editable}
                  code={(entry) => cardCode(project, entry)}
                />
                {(source || card?.requestId) && (
                  <p className="source-note">
                    <Icon name="link" size={15} />
                    {" " + tr("Vinculada a una solicitud aprobada")}
                  </p>
                )}
              </fieldset>
            </div>
          </div>
          {linked && openLinked && (
            <button
              type="button"
              disabled={busy}
              onClick={() => openLinked(linked)}
            >
              {tr("Abrir tarjeta existente")} · {cardCode(project, linked)}
            </button>
          )}
          {planBlocksMove && (
            <p role="status" className="card-plan-notice">
              {tr(
                "Vuelve a seleccionar Refinamiento y guarda el plan antes de mover la tarjeta.",
              )}
            </p>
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
                disabled={busy || imagePending}
                onClick={() => {
                  const unchanged =
                    title === card.title &&
                    description === card.description &&
                    !planChanged &&
                    requirements === card.requirements &&
                    JSON.stringify(tags) === JSON.stringify(card.tags ?? []);
                  if (!unchanged) {
                    alert(
                      planChanged
                        ? tr("Guarda el plan antes de aprobarlo.")
                        : tr(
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
                disabled={busy || imagePending}
              >
                <Icon name="trash" />
              </button>
            )}
            <button type="button" onClick={close} disabled={busy}>
              {editable ? tr("Cancelar") : tr("Cerrar detalle")}
            </button>
            {editable && !linked && (
              <button
                className="primary"
                disabled={
                  !title.trim() || busy || planBlocksMove || imagePending
                }
              >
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
