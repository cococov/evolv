import { tr, language } from "./i18n.ts";
import React, { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { AdminSuggestion as Suggestion } from "./resources.tsx";
import { Kanban, type Call } from "./board.tsx";
import { Brand, Icon } from "./icons.tsx";
import type { Source } from "./dialogs.tsx";
import {
  type Project,
  formData,
  useResource,
  Notice,
  Pager,
} from "./resources.tsx";
import type { ProjectTag } from "../api/tags.ts";
import { TagBadges } from "./tags.tsx";
import { Feedback, Overview, Roadmap, RequestDetails } from "./workflows.tsx";
import { SettingsView, NewProject } from "./settings.tsx";
import { ThemePicker } from "./theme.tsx";
import { PublicBoardPreview } from "./preview.tsx";
const api = "/v1/admin";
const states = {
  pending: tr("En revisión"),
  approved: tr("Aprobada"),
  rejected: tr("Rechazada"),
};
function Requests({
  project,
  call,
  onBoard,
}: {
  project: Project;
  call: Call;
  onBoard: (r: Source) => void;
}) {
  const [rows, setRows] = useState<Suggestion[]>([]),
    [offset, setOffset] = useState(0),
    [detail, setDetail] = useState<Suggestion | null>(null),
    [filters, setFilters] = useState(""),
    [tick, reload] = useState(0),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const path = "/projects/" + project.key + "/requests";
  const tags = useResource<ProjectTag[]>(
    call,
    project.requests ? "/projects/" + project.key + "/tags" : null,
  );
  useEffect(() => {
    if (!project.requests) return;
    let active = true;
    setLoading(true);
    setError("");
    call<Suggestion[]>(path + "?limit=25&offset=" + offset + filters)
      .then((data) => {
        if (active) setRows(data);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [call, path, project.requests, offset, tick, filters]);
  const [blocksOpen, setBlocksOpen] = useState(false);
  const [blockOffset, setBlockOffset] = useState(0);
  const blocksPath = "/projects/" + project.key + "/request-submission-blocks";
  const blocks = useResource<{ id: string }[]>(
    call,
    project.canManage && blocksOpen
      ? blocksPath + "?offset=" + blockOffset
      : null,
  );

  async function change(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await work();
      blocks.reload();
      reload((n) => n + 1);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : tr("No se pudo moderar la solicitud."),
      );
    } finally {
      setBusy(false);
    }
  }
  function moderate(id: string, moderation: Suggestion["moderation"]) {
    return change(() =>
      call(path + "/" + id + "/moderation", "PUT", { moderation }),
    );
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{tr("Solicitudes")}</h1>
          <p className="summary">{project.name}</p>
        </div>
        {project.requests && (
          <button
            disabled={busy || loading}
            onClick={() => {
              reload((n) => n + 1);
              tags.reload();
            }}
          >
            <Icon name="refresh" size={16} />
            {tr("Actualizar")}
          </button>
        )}
      </div>
      {!project.requests ? (
        <p>{tr("Las solicitudes están deshabilitadas en este proyecto.")}</p>
      ) : (
        <div className="requests">
          {tags.error && <Notice {...tags} />}
          {project.canManage && (
            <details onToggle={(e) => setBlocksOpen(e.currentTarget.open)}>
              <summary>{tr("Participantes bloqueados")}</summary>
              <Notice {...blocks} />
              {blocks.data?.length === 0 && (
                <p>{tr("No hay participantes bloqueados.")}</p>
              )}
              {blocks.data?.map(({ id }) => (
                <div className="request-block-row" key={id}>
                  <code>{id}</code>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void change(() =>
                        call(blocksPath + "/" + id, "PUT", { blocked: false }),
                      )
                    }
                  >
                    {tr("Desbloquear envíos")}
                  </button>
                </div>
              ))}
              <Pager
                offset={blockOffset}
                count={blocks.data?.length ?? 0}
                setOffset={setBlockOffset}
              />
            </details>
          )}
          <form
            className="inline-form"
            onSubmit={(e) => {
              const fields = formData(e);
              setOffset(0);
              const q = new URLSearchParams();
              for (const [k, v] of Object.entries(fields)) if (v) q.set(k, v);
              setFilters("&" + q);
            }}
          >
            <label>
              {tr("Buscar solicitudes")}
              <input name="q" maxLength={120} />
            </label>
            <label>
              {tr("Etiqueta")}
              <input name="tag" maxLength={32} list="request-tags" />
              <datalist id="request-tags">
                {tags.data?.map((tag) => (
                  <option key={tag.id} value={tag.name} />
                ))}
              </datalist>
            </label>
            <label>
              {tr("Moderación")}
              <select name="moderation">
                <option value="">{tr("Todas")}</option>
                {Object.entries(states).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <button>{tr("Filtrar")}</button>
          </form>
          {detail && (
            <RequestDetails
              {...{ project, call, row: detail }}
              catalog={tags.data}
              close={() => setDetail(null)}
              saved={() => {
                reload((n) => n + 1);
                tags.reload();
              }}
            />
          )}
          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          {loading ? (
            <p>{tr("Cargando solicitudes…")}</p>
          ) : (
            <>
              {!rows.length && !error && (
                <p>{tr("No hay solicitudes en esta página.")}</p>
              )}
              {rows.map((r) => (
                <article key={r.id} className="request">
                  <div className="request-meta">
                    <span className="pill">{states[r.moderation]}</span>
                    {r.duplicateOf && (
                      <span className="pill">{tr("Duplicada")}</span>
                    )}
                    <small>
                      {r.votes} {r.votes === 1 ? tr("voto") : tr("votos")}
                    </small>
                  </div>
                  <h2>{r.title}</h2>
                  <p>{r.description}</p>
                  <TagBadges names={r.tags} catalog={tags.data ?? []} />
                  {r.category && <small className="pill">{r.category}</small>}
                  <footer className="request-actions">
                    <div>
                      <button onClick={() => setDetail(r)}>
                        {tr("Ver detalle")}
                      </button>
                      {project.canModerate &&
                        project.kanban &&
                        r.moderation === "approved" &&
                        !r.duplicateOf && (
                          <button onClick={() => onBoard(r)}>
                            <Icon name="board" size={16} />
                            {tr("Llevar al tablero")}
                          </button>
                        )}
                    </div>
                    {project.canModerate && (
                      <div className="request-moderation">
                        {(["pending", "approved", "rejected"] as const)
                          .filter((m) => m !== r.moderation)
                          .map((m) => (
                            <button
                              className={m === "approved" ? "primary" : ""}
                              key={m}
                              disabled={busy}
                              onClick={() => void moderate(r.id, m)}
                            >
                              {m === "approved"
                                ? tr("Aprobar")
                                : m === "rejected"
                                  ? tr("Rechazar")
                                  : tr("Volver a revisión")}
                            </button>
                          ))}
                      </div>
                    )}
                  </footer>
                  {project.canManage && (
                    <details className="request-admin-actions">
                      <summary>{tr("Más acciones")}</summary>
                      {r.author && (
                        <button
                          disabled={busy}
                          onClick={() =>
                            void change(() =>
                              call(blocksPath + "/" + r.author, "PUT", {
                                blocked: !r.authorBlocked,
                              }),
                            )
                          }
                        >
                          {tr(
                            r.authorBlocked
                              ? "Desbloquear envíos"
                              : "Bloquear envíos",
                          )}
                        </button>
                      )}
                      <button
                        disabled={busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              tr(
                                "¿Eliminar esta solicitud y sus votos y comentarios?",
                              ),
                            )
                          ) {
                            void change(() =>
                              call(path + "/" + r.id, "DELETE"),
                            );
                          }
                        }}
                      >
                        {tr("Eliminar solicitud")}
                      </button>
                    </details>
                  )}
                </article>
              ))}
              {(offset > 0 || rows.length === 25) && (
                <footer>
                  <button
                    disabled={!offset || busy}
                    onClick={() => setOffset(offset - 25)}
                  >
                    {tr("Anterior")}
                  </button>
                  <button
                    disabled={rows.length < 25 || busy}
                    onClick={() => setOffset(offset + 25)}
                  >
                    {tr("Siguiente")}
                  </button>
                </footer>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
const views = {
  tablero: { name: tr("Tablero"), icon: "board" },
  solicitudes: { name: tr("Solicitudes"), icon: "inbox" },
  feedback: { name: "Feedback", icon: "feedback" },
  roadmap: { name: "Roadmap", icon: "roadmap" },
  global: { name: tr("Vista global"), icon: "overview" },
  ajustes: { name: tr("Configuración"), icon: "settings" },
} as const;
const currentView = () => location.hash.slice(1) || "tablero";
function Panel() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null),
    [projects, setProjects] = useState<Project[] | null>(null),
    [key, setKey] = useState(""),
    [view, setView] = useState(currentView),
    [owner, setOwner] = useState(false),
    [revision, refreshProjects] = useState(0),
    [source, setSource] = useState<Source | null>(null);
  const [error, setError] = useState(() => {
    const reason = new URLSearchParams(location.search).get("login");
    return reason === "denied"
      ? tr(
          "No se pudo autorizar el acceso. Comprueba que tu cuenta de Discord esté habilitada en Evolv.",
        )
      : reason === "unavailable"
        ? tr(
            "El acceso con Discord no está disponible. Vuelve a intentarlo más tarde.",
          )
        : "";
  });
  const clear = useCallback(() => {
    setSignedIn(false);
    setProjects(null);
    setKey("");
    setSource(null);
  }, []);
  const call: Call = useCallback(
    async <T,>(path: string, method = "GET", body?: unknown) => {
      let response: Response;
      try {
        response = await fetch(api + path, {
          method,
          headers: body ? { "Content-Type": "application/json" } : {},
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch {
        throw Error(
          tr("No se pudo conectar con el panel. Vuelve a intentarlo."),
        );
      }
      if (!response.ok) {
        if (response.status === 401) {
          clear();
          setError(tr("Tu sesión venció. Vuelve a entrar."));
        }
        const detail = await response.json().catch(() => ({}));
        throw Object.assign(
          new Error(tr(detail.message ?? "No se pudo completar la operación.")),
          { workflowWarning: detail.workflowWarning },
          { status: response.status },
          { code: detail.code },
        );
      }
      return response.status === 204 ? null : (response.json() as Promise<T>);
    },
    [clear],
  ) as Call;
  useEffect(() => {
    fetch(api + "/session")
      .then((r) => {
        if (r.status !== 204 && r.status !== 401) throw Error();
        setSignedIn(r.status === 204);
      })
      .catch(() => {
        setSignedIn(false);
        setError(tr("No se pudo comprobar la sesión."));
      });
  }, []);
  useEffect(() => {
    const handle = () => setView(currentView());
    window.addEventListener("hashchange", handle);
    return () => window.removeEventListener("hashchange", handle);
  }, []);
  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    (async () => {
      const me = await call<{ owner: boolean }>("/me");
      if (active) setOwner(me.owner);
      const all: Project[] = [];
      while (active) {
        const batch = await call<Project[]>(
          "/projects?limit=100&offset=" + all.length,
        );
        all.push(...batch);
        if (batch.length < 100) break;
      }
      if (active) {
        setProjects(all);
        const requested = new URLSearchParams(location.search).get("proyecto");
        setKey(all.find((p) => p.key === requested)?.key ?? all[0]?.key ?? "");
      }
    })().catch((e) => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
    };
  }, [signedIn, call, revision]);
  const selected = projects?.find((p) => p.key === key);
  function projectDeleted(deletedKey: string) {
    setProjects(
      (current) => current?.filter((p) => p.key !== deletedKey) ?? current,
    );
    const url = new URL(location.href);
    const requested = url.searchParams.get("proyecto");
    if (!requested || requested === deletedKey) {
      url.searchParams.delete("proyecto");
      url.hash = "global";
      history.replaceState(null, "", url);
      setView("global");
      setSource(null);
    }
    refreshProjects((n) => n + 1);
  }
  return (
    <>
      <header className="app-header">
        <div className="header-inner">
          <Brand />
          {signedIn && selected && view !== "global" && (
            <>
              <span className="header-divider" />
              <label className="project-picker">
                <Icon name="project" size={16} />
                <select
                  aria-label={tr("Proyecto")}
                  value={key}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (next === "!new") {
                      location.hash = "nuevo";
                      return;
                    }
                    setSource(null);
                    setKey(next);
                    const url = new URL(location.href);
                    url.searchParams.set("proyecto", next);
                    history.replaceState(null, "", url);
                  }}
                >
                  {projects!.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name}
                    </option>
                  ))}
                  {owner && (
                    <option value="!new">{tr("Nuevo proyecto…")}</option>
                  )}
                </select>
                <Icon name="chevron" size={13} />
              </label>
            </>
          )}
          <div className="header-tools">
            <ThemePicker />
            <select
              className="language"
              aria-label="Idioma / Language"
              value={language}
              onChange={(e) => {
                const u = new URL(location.href);
                u.searchParams.set("lang", e.target.value);
                location.assign(u.href);
              }}
            >
              <option value="es">ES</option>
              <option value="en">EN</option>
            </select>
            {signedIn && (
              <button
                className="exit"
                title={tr("Cerrar sesión")}
                aria-label={tr("Cerrar sesión")}
                onClick={async () => {
                  try {
                    await call("/session", "DELETE");
                    clear();
                  } catch (e) {
                    setError(
                      e instanceof Error
                        ? e.message
                        : tr("No se pudo cerrar la sesión."),
                    );
                  }
                }}
              >
                <Icon name="logout" size={17} />
              </button>
            )}
          </div>
        </div>
        {signedIn && (
          <nav
            className="project-nav"
            aria-label={tr("Navegación del proyecto")}
          >
            {Object.entries(views)
              .filter(([v]) => v !== "ajustes" || selected?.canManage)
              .map(([v, { name, icon }]) => (
                <a
                  key={v}
                  href={"#" + v}
                  aria-current={
                    (view === "publico" ? "tablero" : view) === v
                      ? "page"
                      : undefined
                  }
                  onClick={() => setSource(null)}
                >
                  <Icon name={icon} size={16} />
                  {name}
                </a>
              ))}
          </nav>
        )}
      </header>
      <main className={signedIn ? "workspace" : "login"}>
        {error && (
          <p role="alert" className="notice error">
            {error}
          </p>
        )}
        {signedIn === null ? (
          <p>{tr("Comprobando sesión…")}</p>
        ) : !signedIn ? (
          <div className="login-card">
            <span className="login-icon">
              <Icon name="board" size={28} />
            </span>
            <h1>{tr("Acceso al panel")}</h1>
            <p>
              {tr(
                "Entra para consultar los tableros y las solicitudes de tus proyectos.",
              )}
            </p>
            <a className="primary" href={api + "/auth/discord"}>
              {tr("Continuar con Discord")}
              <Icon name="right" size={17} />
            </a>
          </div>
        ) : (view === "nuevo" && owner) || (owner && projects?.length === 0) ? (
          <NewProject
            call={call}
            open={(k) => {
              const url = new URL(location.href);
              url.searchParams.set("proyecto", k);
              url.hash = "ajustes";
              history.replaceState(null, "", url);
              setView("ajustes");
              refreshProjects((n) => n + 1);
            }}
          />
        ) : !selected ? (
          <p>
            {!projects
              ? tr("Cargando proyectos…")
              : tr("No tienes proyectos asignados.")}
          </p>
        ) : view === "global" ? (
          <Overview
            call={call}
            projects={projects ?? []}
            navigate={(p, m) => {
              setSource(null);
              setKey(p);
              const url = new URL(location.href);
              url.searchParams.set("proyecto", p);
              history.replaceState(null, "", url);
              location.hash =
                (
                  { kanban: "tablero", requests: "solicitudes" } as Record<
                    string,
                    string
                  >
                )[m] ?? m;
            }}
          />
        ) : view === "ajustes" ? (
          selected.canManage ? (
            <SettingsView
              key={key}
              project={selected}
              call={call}
              updated={() => refreshProjects((n) => n + 1)}
              deleted={projectDeleted}
            />
          ) : (
            <p>{tr("Se requiere administración del proyecto.")}</p>
          )
        ) : view === "feedback" ? (
          selected.feedback ? (
            <Feedback key={key} project={selected} call={call} />
          ) : (
            <p>{tr("Feedback deshabilitado.")}</p>
          )
        ) : view === "roadmap" ? (
          selected.roadmap ? (
            <Roadmap key={key} project={selected} call={call} />
          ) : (
            <p>{tr("Roadmap deshabilitado.")}</p>
          )
        ) : view === "publico" && selected.kanban ? (
          <PublicBoardPreview key={key} project={selected} call={call} />
        ) : view !== "solicitudes" ? (
          selected.kanban ? (
            <Kanban
              key={key}
              project={key}
              editable={selected.canModerate}
              call={call}
              source={source}
            />
          ) : (
            <p>{tr("Kanban deshabilitado.")}</p>
          )
        ) : (
          <Requests
            key={key}
            project={selected}
            call={call}
            onBoard={(r) => {
              setSource(r);
              location.hash = "tablero";
            }}
          />
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Panel />);
