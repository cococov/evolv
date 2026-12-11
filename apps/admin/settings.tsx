import { CodexSettings } from "./codex.tsx";
import { EmbedSettings } from "./embed.tsx";
import { tr } from "./i18n.ts";
import React, { useState } from "react";
import type { ProjectSettings, Settings } from "../api/settings.ts";
import { Notice, formData, useResource, type Context } from "./resources.tsx";
import type { Call } from "./board.tsx";
import { TagBadge, tagColors } from "./tags.tsx";
const flags = {
  requests: tr("Solicitudes"),
  voting: tr("Votos"),
  comments: tr("Comentarios"),
  feedback: "Feedback",
  kanban: "Kanban",
  roadmap: "Roadmap",
  submissions: tr("Aceptar nuevas solicitudes"),
  public_read: tr("Permitir lectura sin sesión"),
  board_shared: tr("Compartir columnas y títulos públicos del tablero"),
  anonymous_feedback: tr("Permitir feedback anónimo"),
  review_requests: tr("Revisar solicitudes antes de publicarlas"),
  review_comments: tr("Revisar comentarios antes de publicarlos"),
};
const roles = {
  reader: tr("Lector"),
  collaborator: tr("Colaborador"),
  admin: tr("Administrador"),
};
const tagColorOptions = Object.entries(tagColors).map(([value, name]) => (
  <option key={value} value={value}>
    {name}
  </option>
));
function Credential({ secret, done }: { secret: string; done: () => void }) {
  return (
    <div className="secret-box">
      <label>
        {tr("Credencial de integración")}
        <input readOnly value={secret} onFocus={(e) => e.target.select()} />
      </label>
      <p>
        {tr("Guárdala en el backend del consumidor. Solo se muestra una vez.")}
      </p>
      <button onClick={done}>{tr("Ya la guardé")}</button>
    </div>
  );
}
export function NewProject({
  call,
  open,
}: {
  call: Call;
  open: (key: string) => void;
}) {
  const [result, setResult] = useState<{
      key: string;
      credential: string;
    } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <>
      <div className="page-heading">
        <h1>{tr("Nuevo proyecto")}</h1>
      </div>
      <Notice error={error} loading={false} />
      {result ? (
        <Credential secret={result.credential} done={() => open(result.key)} />
      ) : (
        <form
          className="settings-form"
          onSubmit={async (e) => {
            const b = formData(e);
            setBusy(true);
            setError("");
            try {
              setResult(await call("/projects", "POST", b));
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={busy}>
            <label>
              {tr("Nombre")}
              <input name="name" required maxLength={80} />
            </label>
            <label>
              {tr("Identificador del proyecto")}
              <input
                name="key"
                required
                minLength={2}
                maxLength={48}
                pattern="[a-z][a-z0-9\-]+"
              />
            </label>
            <label>
              {tr("Origen del consumidor")}
              <input
                name="origin"
                type="url"
                placeholder="https://demo.example.org"
                required
              />
            </label>
            <button className="primary">{tr("Crear proyecto")}</button>
          </fieldset>
        </form>
      )}
    </>
  );
}
export function SettingsView({
  call,
  project,
  updated,
  deleted,
}: Context & { updated: () => void; deleted: (key: string) => void }) {
  const base = "/projects/" + project.key;
  const resource = useResource<ProjectSettings>(call, base + "/settings");
  const [secret, setSecret] = useState("");
  const data = resource.data,
    s = data?.settings;
  async function removeProject() {
    if (!data || resource.busy) return;
    const message = tr(
      "¿Eliminar «{name}» ({key}) y todos sus datos? Esta acción es permanente.",
    )
      .replace("{key}", () => project.key)
      .replace("{name}", () => data.settings.name);
    if (!confirm(message)) return;
    if (
      await resource.run(() =>
        call(base, "DELETE", {
          instanceId: data.instanceId,
          version: data.settings.version,
        }),
      )
    )
      deleted(project.key);
  }
  async function change(path: string, method: string, fields: object = {}) {
    if (!s) return;
    await resource.run(async () => {
      await call(base + path, method, { version: s.version, ...fields });
      updated();
    });
  }
  async function issue(replace?: string) {
    if (!s) return;
    await resource.run(async () => {
      const next = await call<{ credential: string }>(
        base + "/credentials",
        "POST",
        { version: s.version, ...(replace ? { replace } : {}) },
      );
      setSecret(next.credential);
    });
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{tr("Configuración")}</h1>
          <p className="summary">{project.name}</p>
        </div>
        <button onClick={resource.reload} disabled={resource.busy}>
          {tr("Actualizar")}
        </button>
      </div>
      <Notice {...resource} />
      {secret && <Credential secret={secret} done={() => setSecret("")} />}
      {s && data && (
        <div className="settings-grid">
          <form
            className="settings-form"
            key={s.version}
            onSubmit={(e) => {
              const f = formData(e);
              const next: Settings = {
                ...s,
                name: f.name,
                locale: f.locale as Settings["locale"],
                accent: f.accent,
                origins: f.origins.split(/\s+/).filter(Boolean),
                participation_limit: Number(f.limit),
                board_column_limit: Number(f.board_column_limit),
              };
              for (const k of Object.keys(flags) as (keyof typeof flags)[])
                next[k] = f[k] === "on";
              void change("/settings", "PUT", next);
            }}
          >
            <fieldset disabled={resource.busy}>
              <h2>{tr("Proyecto y participación")}</h2>
              <label>
                {tr("Nombre")}
                <input
                  name="name"
                  defaultValue={s.name}
                  required
                  maxLength={80}
                />
              </label>
              <label>
                {tr("Orígenes permitidos")}
                <textarea
                  name="origins"
                  rows={2}
                  defaultValue={s.origins.join("\n")}
                  required
                />
              </label>
              <div className="form-pair">
                <label>
                  {tr("Idioma del widget")}
                  <select name="locale" defaultValue={s.locale}>
                    <option value="es">Español</option>
                    <option value="en">English</option>
                  </select>
                </label>
                <label>
                  {tr("Color de acento")}
                  <input type="color" name="accent" defaultValue={s.accent} />
                </label>
              </div>
              <label>
                {tr("Acciones por participante y minuto")}
                <input
                  type="number"
                  min="1"
                  max="120"
                  name="limit"
                  defaultValue={s.participation_limit}
                  required
                />
              </label>
              <label>
                {tr("Máximo de tarjetas visibles por columna")}
                <input
                  type="number"
                  min="1"
                  max="2147483647"
                  name="board_column_limit"
                  defaultValue={s.board_column_limit}
                  required
                />
              </label>
              <h3>{tr("Módulos y políticas")}</h3>
              {(Object.keys(flags) as (keyof typeof flags)[]).map((k) => (
                <label key={k} className="check-label">
                  <input type="checkbox" name={k} defaultChecked={s[k]} />
                  {flags[k]}
                </label>
              ))}
              <button className="primary">{tr("Guardar configuración")}</button>
            </fieldset>
          </form>
          <div>
            <EmbedSettings settings={s} projectKey={project.key} />
            <CodexSettings {...{ call, project }} />
            <section className="settings-form">
              <h2>{tr("Etiquetas")}</h2>
              {data.tags.map((tag) => (
                <div className="member-row tag-settings-row" key={tag.id}>
                  <TagBadge name={tag.name} color={tag.color} />
                  <select
                    aria-label={tr("Color de {name}").replace(
                      "{name}",
                      () => tag.name,
                    )}
                    value={tag.color}
                    disabled={resource.busy}
                    onChange={(e) =>
                      void change("/tags/" + tag.id, "PUT", {
                        color: e.target.value,
                      })
                    }
                  >
                    {tagColorOptions}
                  </select>
                  <button
                    type="button"
                    aria-label={tr("Eliminar etiqueta {name}").replace(
                      "{name}",
                      () => tag.name,
                    )}
                    disabled={resource.busy}
                    onClick={() => {
                      const message = tr(
                        "¿Eliminar «{name}» del proyecto? Se quitará de las tarjetas y solicitudes que la usan.",
                      ).replace("{name}", () => tag.name);
                      if (confirm(message))
                        void change("/tags/" + tag.id, "DELETE");
                    }}
                  >
                    {tr("Eliminar")}
                  </button>
                </div>
              ))}
              <form
                onSubmit={(e) => {
                  const { name, color } = formData(e);
                  if (name.trim())
                    void change("/tags", "POST", { name, color });
                }}
              >
                <fieldset disabled={resource.busy}>
                  <div className="form-pair">
                    <label>
                      {tr("Nombre de la etiqueta")}
                      <input name="name" required maxLength={32} />
                    </label>
                    <label>
                      {tr("Color")}
                      <select name="color" aria-label={tr("Color")}>
                        {tagColorOptions}
                      </select>
                    </label>
                  </div>
                  <button>{tr("Crear etiqueta")}</button>
                </fieldset>
              </form>
            </section>
            <section className="settings-form">
              <h2>{tr("Miembros")}</h2>
              {data.members.map((m) => (
                <div className="member-row" key={m.id}>
                  <strong>{m.name}</strong>
                  <select
                    aria-label={tr("Rol de") + " " + m.name}
                    value={m.role}
                    disabled={resource.busy}
                    onChange={(e) =>
                      void change("/members/" + m.id, "PUT", {
                        role: e.target.value,
                      })
                    }
                  >
                    {Object.entries(roles).map(([v, n]) => (
                      <option key={v} value={v}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <button
                    disabled={resource.busy}
                    onClick={() => {
                      if (
                        confirm(
                          tr("¿Quitar a") +
                            " " +
                            m.name +
                            " " +
                            tr("del proyecto?"),
                        )
                      )
                        void change("/members/" + m.id, "DELETE");
                    }}
                  >
                    {tr("Quitar")}
                  </button>
                </div>
              ))}
              <form
                onSubmit={(e) => {
                  const f = formData(e);
                  void change("/members", "POST", f);
                }}
              >
                <fieldset disabled={resource.busy}>
                  <label>
                    {tr("Nombre del miembro")}
                    <input name="name" required maxLength={60} />
                  </label>
                  <label>
                    {tr("ID de Discord")}
                    <input
                      name="discordId"
                      inputMode="numeric"
                      pattern="[1-9][0-9]{16,19}"
                      required
                    />
                  </label>
                  <label>
                    {tr("Rol")}
                    <select name="role">
                      {Object.entries(roles).map(([v, n]) => (
                        <option value={v} key={v}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button>{tr("Añadir miembro")}</button>
                </fieldset>
              </form>
            </section>
            <section className="settings-form">
              <h2>{tr("Credenciales")}</h2>
              {data.credentials.map((c) => (
                <div key={c.id} className="member-row">
                  <code>{c.id.slice(0, 8)}</code>
                  {c.revoked ? (
                    <small>{tr("Revocada")}</small>
                  ) : (
                    <>
                      <button
                        disabled={resource.busy}
                        onClick={() => {
                          if (
                            confirm(
                              tr(
                                "¿Rotar esta credencial e invalidar sus sesiones?",
                              ),
                            )
                          )
                            void issue(c.id);
                        }}
                      >
                        {tr("Rotar")}
                      </button>
                      <button
                        disabled={resource.busy}
                        onClick={() => {
                          if (
                            confirm(
                              tr("¿Revocar esta credencial y sus sesiones?"),
                            )
                          )
                            void change("/credentials/" + c.id, "DELETE");
                        }}
                      >
                        {tr("Revocar")}
                      </button>
                    </>
                  )}
                </div>
              ))}
              <button disabled={resource.busy} onClick={() => void issue()}>
                {tr("Generar credencial")}
              </button>
            </section>
            <section className="settings-form">
              <h2>{tr("Eliminar proyecto")}</h2>
              <p>
                {tr(
                  "Se borrarán los datos del proyecto y sus integraciones dejarán de funcionar.",
                )}
              </p>
              <button
                className="danger"
                disabled={resource.busy}
                onClick={() => void removeProject()}
              >
                {tr("Eliminar proyecto")}
              </button>
            </section>
          </div>
        </div>
      )}
    </>
  );
}
