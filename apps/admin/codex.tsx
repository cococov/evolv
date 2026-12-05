import React, { useState } from "react";
import type { CodexCredential } from "../api/codex.ts";
import { tr } from "./i18n.ts";
import { Notice, formData, useResource, type Context } from "./resources.tsx";

export function CodexSettings({ call, project }: Context) {
  const base = "/projects/" + project.key;
  const credentials = useResource<CodexCredential[]>(
    call,
    base + "/codex-credentials",
  );
  const repository = useResource<{ repository: string | null }>(
    call,
    base + "/codex-repository",
  );
  const [secret, setSecret] = useState("");

  return (
    <section className="settings-form">
      <h2>Codex</h2>
      <Notice {...repository} />
      {repository.data && (
        <form
          key={repository.data.repository}
          onSubmit={(event) => {
            const { remote } = formData(event);
            void repository.run(() =>
              call(base + "/codex-repository", "PUT", {
                repository: remote.trim() || null,
              }),
            );
          }}
        >
          <fieldset disabled={repository.busy}>
            <label>
              {tr("Repositorio Git de Codex")}
              <input
                name="remote"
                defaultValue={repository.data.repository ?? ""}
                maxLength={300}
              />
            </label>
            <button>{tr("Guardar repositorio")}</button>
          </fieldset>
        </form>
      )}
      <Notice {...credentials} />
      {secret && (
        <div className="secret-box">
          <label>
            {tr("Credencial de Codex")}
            <input
              readOnly
              value={secret}
              onFocus={(event) => event.target.select()}
            />
          </label>
          <p>{tr("Guárdala fuera de Git. Solo se muestra una vez.")}</p>
          <button onClick={() => setSecret("")}>{tr("Ya la guardé")}</button>
        </div>
      )}
      {credentials.data?.map((entry) => (
        <div className="member-row" key={entry.id}>
          <strong>{entry.name}</strong>
          <small>
            {entry.canWrite ? tr("Lectura y escritura") : tr("Solo lectura")}
          </small>
          <button
            disabled={credentials.busy}
            onClick={() => {
              if (confirm(tr("¿Revocar esta credencial de Codex?")))
                void credentials.run(() =>
                  call(base + "/codex-credentials/" + entry.id, "DELETE"),
                );
            }}
          >
            {tr("Revocar")}
          </button>
        </div>
      ))}
      {credentials.data && (
        <form
          onSubmit={(event) => {
            const { name, write } = formData(event);
            const form = event.currentTarget;
            void credentials.run(async () => {
              const result = await call<{ credential: string }>(
                base + "/codex-credentials",
                "POST",
                {
                  name: name.trim(),
                  canWrite: write === "on",
                },
              );
              setSecret(result.credential);
              form.reset();
            });
          }}
        >
          <fieldset disabled={credentials.busy || !!secret}>
            <label>
              {tr("Nombre de la credencial")}
              <input name="name" required maxLength={80} />
            </label>
            <label className="check-label">
              <input name="write" type="checkbox" />
              {tr("Permitir crear y mover tarjetas")}
            </label>
            <button>{tr("Generar credencial de Codex")}</button>
          </fieldset>
        </form>
      )}
    </section>
  );
}
