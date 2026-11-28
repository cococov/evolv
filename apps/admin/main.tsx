import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Suggestion } from "@evolv/sdk";
type Project = {
  key: string;
  name: string;
  requests: boolean;
  canModerate: boolean;
};
const api =
  (document.querySelector<HTMLMetaElement>('meta[name="evolv-api"]')?.content ??
    "") + "/v1/admin";
const states = {
  pending: "En revisión",
  approved: "Aprobada",
  rejected: "Rechazada",
};
function Panel() {
  const [token, setToken] = useState(""),
    [projects, setProjects] = useState<Project[]>([]),
    [key, setKey] = useState(""),
    [rows, setRows] = useState<Suggestion[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [offset, page] = useState(0),
    [tick, reload] = useState(0),
    [loaded, setLoaded] = useState(false);
  function clear() {
    setToken("");
    setKey("");
    setRows([]);
    setProjects([]);
    setLoaded(false);
    page(0);
  }
  async function call(path: string, method = "GET", body?: unknown) {
    const r = await fetch(api + path, {
      method,
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) {
      if (r.status === 401) clear();
      throw Error((await r.json()).message);
    }
    return r.status === 204 ? null : r.json();
  }
  useEffect(() => {
    if (!token) return;
    let active = true;
    (async () => {
      const all: Project[] = [];
      while (active) {
        const batch: Project[] = await call(
          "/projects?limit=100&offset=" + all.length,
        );
        all.push(...batch);
        if (batch.length < 100) break;
      }
      return all;
    })()
      .then((p: Project[]) => {
        if (active) {
          setProjects(p);
          setKey(p[0]?.key ?? "");
        }
      })
      .catch((e) => active && setError(String(e)));
    return () => {
      active = false;
    };
  }, [token]);
  useEffect(() => {
    if (!key || !token) return;
    let active = true;
    setLoaded(false);
    setRows([]);
    setError("");
    call("/projects/" + key + "/requests?limit=25&offset=" + offset)
      .then((data) => {
        if (active) {
          setRows(data);
          setLoaded(true);
        }
      })
      .catch((e) => active && setError(String(e)));
    return () => {
      active = false;
    };
  }, [key, offset, tick, token]);
  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header>
        <strong>Evolv</strong>
        {token ? (
          <button
            onClick={() =>
              act(async () => {
                await call("/session", "DELETE");
                clear();
              })
            }
          >
            Cerrar sesión
          </button>
        ) : (
          <small>Administración</small>
        )}
      </header>
      <main className={token ? "" : "login"}>
        {!token ? (
          <>
            <h1>Acceso al panel</h1>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const b = Object.fromEntries(new FormData(e.currentTarget));
                void act(async () =>
                  setToken((await call("/session", "POST", b)).accessToken),
                );
              }}
            >
              <label>
                Usuario
                <input name="login" autoComplete="username" required />
              </label>
              <label>
                Contraseña
                <input
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                />
              </label>
              <button className="primary" disabled={busy}>
                Entrar
              </button>
            </form>
          </>
        ) : (
          <>
            <h1>Solicitudes</h1>
            <div className="tools">
              <label>
                Proyecto
                <select
                  disabled={busy}
                  value={key}
                  onChange={(e) => {
                    setRows([]);
                    setLoaded(false);
                    setKey(e.target.value);
                    page(0);
                  }}
                >
                  {projects.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={busy} onClick={() => reload((n) => n + 1)}>
                Actualizar
              </button>
            </div>
            {!error && !loaded && key && <p>Cargando…</p>}
            {loaded && !rows.length && (
              <p>No hay solicitudes en esta página.</p>
            )}
            {rows.map((r) => (
              <article key={r.id}>
                <small>
                  {projects.find((p) => p.key === r.project)?.name} · {r.votes}{" "}
                  {r.votes === 1 ? "voto" : "votos"}
                </small>
                <h2>{r.title}</h2>
                <span className="pill">{states[r.moderation]}</span>
                <p>{r.description}</p>
                {r.moderation === "pending" &&
                  projects.find((p) => p.key === r.project)?.canModerate && (
                    <footer>
                      {(["approved", "rejected"] as const).map((m) => (
                        <button
                          key={m}
                          className={m === "approved" ? "primary" : ""}
                          disabled={busy}
                          onClick={() =>
                            act(async () => {
                              await call(
                                "/projects/" +
                                  r.project +
                                  "/requests/" +
                                  r.id +
                                  "/moderation",
                                "PUT",
                                { moderation: m },
                              );
                              reload((n) => n + 1);
                            })
                          }
                        >
                          {m === "approved" ? "Aprobar" : "Rechazar"}
                        </button>
                      ))}
                    </footer>
                  )}
              </article>
            ))}
            <footer>
              <button
                disabled={!offset || busy}
                onClick={() => page(offset - 25)}
              >
                Anterior
              </button>
              <button
                disabled={rows.length < 25 || busy}
                onClick={() => page(offset + 25)}
              >
                Siguiente
              </button>
            </footer>
          </>
        )}
        <p role="alert">{error}</p>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Panel />);
