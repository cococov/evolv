import { activeCards } from "./kanban-visibility.ts";
import { tr } from "./i18n.ts";
import React, { useState, useEffect } from "react";
import type { Suggestion, Comment } from "@evolv/sdk";
import type { FeedbackItem, OverviewRow, RoadItem } from "../api/content.ts";
import type { Card, Board } from "../api/board-contracts.ts";
import type { ProjectTag } from "../api/tags.ts";
import { TagPicker } from "./tags.tsx";
import { Modal, CardEditor } from "./dialogs.tsx";
import {
  Notice,
  Pager,
  formData,
  useResource,
  allRows,
  horizons,
  development,
  labels,
  type Context,
  type AdminSuggestion,
  type Project,
} from "./resources.tsx";
import type { Call } from "./board.tsx";
export function Feedback({ project, call }: Context) {
  const base = "/projects/" + project.key + "/feedback";
  const [offset, page] = useState(0),
    [edit, setEdit] = useState<FeedbackItem | null>(null);
  const list = useResource<FeedbackItem[]>(call, base + "?offset=" + offset);
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Feedback</h1>
          <p className="summary">
            {tr("Bandeja privada ·") + " "}
            {project.name}
          </p>
        </div>
      </div>
      <Notice {...list} />
      {list.data?.length === 0 && <p>{tr("Aún no hay feedback.")}</p>}
      {list.data?.map((row) => (
        <article className="request" key={row.id}>
          <div className="request-meta">
            <span className="pill">{labels[row.state]}</span>
            <small>{labels[row.category]}</small>
          </div>
          <h2>{row.title}</h2>
          <p>{row.description}</p>
          {project.canModerate && (
            <footer>
              <label>
                {tr("Estado")}{" "}
                <select
                  aria-label={tr("Estado de") + " " + row.title}
                  disabled={list.busy}
                  value={row.state}
                  onChange={(e) =>
                    void list.run(() =>
                      call(base + "/" + row.id + "/state", "PUT", {
                        state: e.target.value,
                        version: row.version,
                      }),
                    )
                  }
                >
                  {["new", "reviewed", "archived"].map((s) => (
                    <option value={s} key={s}>
                      {labels[s]}
                    </option>
                  ))}
                </select>
              </label>
              {project.requests &&
                (row.requestId ? (
                  <small>{tr("Convertido en solicitud")}</small>
                ) : (
                  <button onClick={() => setEdit(row)}>
                    {tr("Convertir en solicitud")}
                  </button>
                ))}
            </footer>
          )}
        </article>
      ))}
      <Pager offset={offset} count={list.data?.length ?? 0} setOffset={page} />
      {edit && (
        <Modal
          title={tr("Publicar solicitud")}
          busy={list.busy}
          error={list.error}
          close={() => setEdit(null)}
        >
          <p>
            {tr(
              "Escribe el contenido que podrán leer los participantes. El feedback original permanece privado.",
            )}
          </p>
          <form
            onSubmit={async (e) => {
              const fields = formData(e);
              if (
                await list.run(() =>
                  call(base + "/" + edit.id + "/convert", "POST", fields),
                )
              )
                setEdit(null);
            }}
          >
            <fieldset disabled={list.busy}>
              <label>
                {tr("Título público")}
                <input autoFocus name="title" required maxLength={120} />
              </label>
              <label>
                {tr("Descripción pública")}
                <textarea name="description" required maxLength={3000} />
              </label>
              <button className="primary">{tr("Publicar solicitud")}</button>
            </fieldset>
          </form>
        </Modal>
      )}
    </>
  );
}
export function Overview({
  call,
  projects,
  navigate,
}: {
  call: Call;
  projects: Project[];
  navigate: (project: string, module: string) => void;
}) {
  const [filters, setFilters] = useState(""),
    [offset, page] = useState(0);
  const [selected, select] = useState<OverviewRow | null>(null);
  const archive = useResource<Board>(
    call,
    selected ? "/projects/" + selected.project + "/board" : null,
  );
  const card = archive.data?.cards.find((c) => c.id === selected?.id);
  const list = useResource<OverviewRow[]>(
    call,
    "/overview?offset=" + offset + filters,
  );
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{tr("Vista global")}</h1>
          <p className="summary">{tr("Actividad de tus proyectos")}</p>
        </div>
      </div>
      <form
        className="inline-form"
        onSubmit={(e) => {
          const values = formData(e),
            q = new URLSearchParams();
          Object.entries(values).forEach(([k, v]) => {
            if (v.trim())
              q.set(
                k,
                k === "state" &&
                  (values.module !== "kanban" ||
                    v.trim().toLowerCase() === labels.archived.toLowerCase())
                  ? (Object.entries(labels).find(
                      ([, label]) =>
                        label.toLowerCase() === v.trim().toLowerCase(),
                    )?.[0] ?? v.trim())
                  : v.trim(),
              );
          });
          page(0);
          setFilters("&" + q);
        }}
      >
        <label>
          {tr("Proyecto")}
          <select name="project">
            <option value="">{tr("Todos")}</option>
            {projects.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr("Módulo")}
          <select name="module">
            <option value="">{tr("Todos")}</option>
            {["feedback", "requests", "kanban", "roadmap"].map((k) => (
              <option key={k} value={k}>
                {labels[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr("Estado")}
          <input name="state" list="states" placeholder={tr("Todos")} />
          <datalist id="states">
            {[
              "new",
              "reviewed",
              "archived",
              "pending",
              "approved",
              "rejected",
              "draft",
              "published",
            ].map((v) => (
              <option key={v} value={labels[v]} />
            ))}
          </datalist>
        </label>
        <label>
          {tr("Buscar")}
          <input name="q" maxLength={120} />
        </label>
        <button>{tr("Filtrar")}</button>
      </form>
      <Notice {...list} />
      {list.data?.length === 0 && <p>{tr("Sin resultados.")}</p>}
      {list.data?.map((row) => (
        <article
          className="overview-row"
          key={row.project + row.module + row.id}
        >
          <div>
            <small>
              {row.name} · {labels[row.module]}
            </small>
            <h3>{row.title}</h3>
          </div>
          <span className="pill">
            {row.module === "kanban" && row.state !== "archived"
              ? row.state
              : (labels[row.state] ?? row.state)}
          </span>
          {row.module === "kanban" && row.state === "archived" ? (
            <button onClick={() => select(row)}>
              {tr("Ver tarjeta archivada")}
            </button>
          ) : (
            <button onClick={() => navigate(row.project, row.module)}>
              {tr("Abrir") + " "}
              {labels[row.module]}
            </button>
          )}
        </article>
      ))}
      {selected &&
        (card && archive.data ? (
          <CardEditor
            board={archive.data}
            project={selected.project}
            columnId={card.columnId}
            card={card}
            editable={false}
            busy={false}
            error=""
            save={async () => {}}
            close={() => select(null)}
          />
        ) : (
          <Modal
            title={selected.title}
            close={() => select(null)}
            busy={false}
            error={archive.error}
          >
            {archive.loading ? tr("Cargando…") : tr("Tarjeta no disponible.")}
          </Modal>
        ))}
      <Pager offset={offset} count={list.data?.length ?? 0} setOffset={page} />
    </>
  );
}
function useChoices({ call, project }: Context, withCards: boolean) {
  const [requests, setRequests] = useState<Suggestion[]>([]),
    [cards, setCards] = useState<Card[]>([]),
    [ready, setReady] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const path = "/projects/" + project.key;
    Promise.all([
      project.requests ? allRows<Suggestion>(call, path + "/requests") : [],
      project.kanban && withCards
        ? call<Board>(path + "/board").then(activeCards)
        : [],
    ])
      .then(([requests, cards]) => {
        if (active) {
          setRequests(
            withCards
              ? requests.filter(
                  (r) => r.moderation === "approved" && !r.duplicateOf,
                )
              : requests,
          );
          setCards(cards);
          setReady(true);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [call, project.key, project.requests, project.kanban, withCards]);
  return { requests, cards, error, ready };
}
function RoadForm({
  project,
  call,
  entry,
  save,
  busy,
}: {
  entry: RoadItem | null;
  save: (fields: object) => void;
  busy: boolean;
} & Context) {
  const [clientId] = useState(() => crypto.randomUUID());
  const choices = useChoices({ call, project }, true);
  if (!choices.ready)
    return <Notice error={choices.error} loading={!choices.error} />;
  return (
    <form
      onSubmit={(e) => {
        const f = formData(e);
        save({
          ...f,
          cardId: f.cardId || null,
          requestId: f.requestId || null,
          ...(entry ? { version: entry.version } : { clientId }),
        });
      }}
    >
      <fieldset disabled={busy}>
        <label>
          {tr("Título público")}
          <input
            autoFocus
            name="title"
            defaultValue={entry?.title}
            required
            maxLength={120}
          />
        </label>
        <label>
          {tr("Descripción pública")}
          <textarea
            name="description"
            rows={3}
            required
            maxLength={3000}
            defaultValue={entry?.description}
          />
        </label>
        <label>
          {tr("Horizonte")}
          <select name="horizon" defaultValue={entry?.horizon ?? "now"}>
            {Object.entries(horizons).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr("Solicitud vinculada")}
          <select name="requestId" defaultValue={entry?.requestId ?? ""}>
            <option value="">{tr("Ninguna")}</option>
            {entry?.requestId &&
              !choices.requests.some((r) => r.id === entry.requestId) && (
                <option value={entry.requestId}>
                  {tr("Vínculo existente")}
                </option>
              )}
            {choices.requests.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr("Tarjeta vinculada")}
          <select name="cardId" defaultValue={entry?.cardId ?? ""}>
            <option value="">{tr("Ninguna")}</option>
            {entry?.cardId &&
              !choices.cards.some((c) => c.id === entry.cardId) && (
                <option value={entry.cardId}>{tr("Vínculo existente")}</option>
              )}
            {choices.cards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <Notice error={choices.error} loading={false} />
        <button className="primary">{tr("Guardar borrador")}</button>
      </fieldset>
    </form>
  );
}
export function Roadmap({ project, call }: Context) {
  const [offset, page] = useState(0),
    [edit, setEdit] = useState<RoadItem | null | undefined>(undefined);
  const base = "/projects/" + project.key + "/roadmap",
    list = useResource<RoadItem[]>(call, base + "?offset=" + offset);
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Roadmap</h1>
          <p className="summary">{project.name}</p>
        </div>
        {project.canModerate && (
          <button className="primary" onClick={() => setEdit(null)}>
            {tr("Nueva publicación")}
          </button>
        )}
      </div>
      <Notice {...list} />
      <div className="road-grid">
        {Object.entries(horizons).map(([v, name]) => (
          <section key={v}>
            <h2>{name}</h2>
            {list.data
              ?.filter((r) => r.horizon === v)
              .map((row) => (
                <article className="request" key={row.id}>
                  <span className="pill">
                    {row.published ? tr("Publicado") : tr("Borrador")}
                  </span>
                  <h3>{row.title}</h3>
                  <p>{row.description}</p>
                  {project.canModerate && (
                    <footer>
                      {!row.published && (
                        <button onClick={() => setEdit(row)}>
                          {tr("Editar")}
                        </button>
                      )}
                      <button
                        disabled={list.busy}
                        onClick={() =>
                          void list.run(() =>
                            call(base + "/" + row.id + "/publication", "PUT", {
                              version: row.version,
                              published: !row.published,
                            }),
                          )
                        }
                      >
                        {row.published
                          ? tr("Retirar publicación")
                          : tr("Publicar")}
                      </button>
                    </footer>
                  )}
                </article>
              ))}
            {list.data && !list.data.some((r) => r.horizon === v) && (
              <small>{tr("Sin entradas")}</small>
            )}
          </section>
        ))}
      </div>
      <Pager offset={offset} count={list.data?.length ?? 0} setOffset={page} />
      {edit !== undefined && (
        <Modal
          title={edit ? tr("Editar borrador") : tr("Nueva publicación")}
          busy={list.busy}
          error={list.error}
          close={() => setEdit(undefined)}
        >
          <RoadForm
            {...{ call, project, busy: list.busy }}
            entry={edit}
            save={async (fields) => {
              if (
                await list.run(() =>
                  call(
                    edit ? base + "/" + edit.id : base,
                    edit ? "PUT" : "POST",
                    fields,
                  ),
                )
              )
                setEdit(undefined);
            }}
          />
        </Modal>
      )}
    </>
  );
}
export function RequestDetails({
  project,
  call,
  row,
  catalog,
  saved,
  close,
}: Context & {
  row: AdminSuggestion;
  catalog: ProjectTag[] | null;
  saved: () => void;
  close: () => void;
}) {
  const base = "/projects/" + project.key;
  const [offset, page] = useState(0);
  const [tags, setTags] = useState(row.tags);
  const [staffNotes, setStaffNotes] = useState(row.staffComments ?? []);
  const staffComment = useResource<never>(call, null);
  const comments = useResource<(Comment & { blocked?: boolean })[]>(
      call,
      project.comments
        ? base + "/requests/" + row.id + "/comments?offset=" + offset
        : null,
    ),
    choices = useChoices({ call, project }, false);
  return (
    <Modal
      title={row.title}
      error={staffComment.error || comments.error || choices.error}
      busy={comments.busy || staffComment.busy}
      close={close}
    >
      <p>{row.description}</p>
      <form
        onSubmit={async (e) => {
          const f = formData(e);
          if (
            await comments.run(() =>
              call(base + "/requests/" + row.id + "/details", "PUT", {
                development: f.development,
                version: row.version,
                tags,
                duplicateOf: f.duplicateOf || null,
              }),
            )
          ) {
            saved();
            close();
          }
        }}
      >
        <fieldset
          disabled={
            !project.canModerate || comments.busy || !choices.ready || !catalog
          }
        >
          <label>
            {tr("Desarrollo")}
            <select name="development" defaultValue={row.development}>
              {Object.entries(development).map(([v, n]) => (
                <option value={v} key={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <TagPicker
            catalog={catalog ?? []}
            selected={tags}
            change={setTags}
            editable={project.canModerate}
          />
          <label>
            {tr("Duplicada de")}
            <select
              name="duplicateOf"
              key={String(choices.ready)}
              defaultValue={row.duplicateOf ?? ""}
            >
              <option value="">{tr("Ninguna")}</option>
              {choices.requests
                .filter((c) => c.id !== row.id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
            </select>
          </label>
          {project.canModerate && <button>{tr("Guardar cambios")}</button>}
        </fieldset>
      </form>
      <h3>{tr("Comentarios del equipo")}</h3>
      {staffNotes.map((note) => (
        <article className="request" key={note.id}>
          <span className="pill">{tr("Comentarios del equipo")}</span>
          <p>{note.body}</p>
        </article>
      ))}
      {project.canManage && (
        <form
          onSubmit={async (e) => {
            const form = e.currentTarget;
            const { body } = formData(e);
            if (
              await staffComment.run(() =>
                call(base + "/requests/" + row.id + "/staff-comments", "POST", {
                  body,
                }),
              )
            ) {
              setStaffNotes((notes) => [
                ...notes,
                { id: crypto.randomUUID(), body },
              ]);
              form.reset();
              saved();
            }
          }}
        >
          <label>
            {tr("Comentario visible para participantes")}
            <textarea
              name="body"
              required
              maxLength={1500}
              disabled={staffComment.busy}
            />
          </label>
          <button disabled={staffComment.busy}>
            {tr("Publicar comentario")}
          </button>
        </form>
      )}
      {project.comments && (
        <>
          <h3>{tr("Comentarios")}</h3>
          {comments.data?.length === 0 && <p>{tr("Sin comentarios.")}</p>}
          {comments.data?.map((c) => (
            <article key={c.id} className="request">
              <p>{c.body}</p>
              <small>{labels[c.moderation]}</small>
              {project.canManage && (
                <button
                  type="button"
                  disabled={comments.busy}
                  onClick={() =>
                    void comments.run(() =>
                      call(base + "/request-comment-blocks/" + c.id, "PUT", {
                        blocked: !c.blocked,
                      }),
                    )
                  }
                >
                  {tr(
                    c.blocked
                      ? "Desbloquear comentarios del usuario"
                      : "Bloquear comentarios del usuario",
                  )}
                </button>
              )}
              {project.canModerate && c.moderation === "pending" && (
                <footer>
                  {(["approved", "rejected"] as const).map((m) => (
                    <button
                      key={m}
                      disabled={comments.busy}
                      onClick={() =>
                        void comments.run(() =>
                          call(
                            base + "/comments/" + c.id + "/moderation",
                            "PUT",
                            { moderation: m },
                          ),
                        )
                      }
                    >
                      {m === "approved"
                        ? tr("Aprobar comentario")
                        : tr("Rechazar comentario")}
                    </button>
                  ))}
                </footer>
              )}
            </article>
          ))}
          <Pager
            offset={offset}
            count={comments.data?.length ?? 0}
            setOffset={page}
          />
        </>
      )}
    </Modal>
  );
}
