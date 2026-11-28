import React, { useRef, useState } from "react";
import {
  availableViews,
  type PortalView,
} from "../../packages/widgets/src/views.ts";
import type { Settings } from "../api/settings.ts";
import { tr } from "./i18n.ts";

type View = PortalView | "portal";
const names: Record<View, string> = {
  portal: "Portal",
  requests: tr("Solicitudes"),
  feedback: "Feedback",
  kanban: tr("Tablero Kanban"),
  roadmap: "Roadmap",
};

export function EmbedSettings({
  projectKey,
  settings,
}: {
  projectKey: string;
  settings: Settings;
}) {
  const [access, setAccess] = useState("session");
  const [selected, setSelected] = useState<View>("portal");
  const [copied, setCopied] = useState("");
  const code = useRef<HTMLTextAreaElement>(null);
  const policy = {
    ...settings,
    publicRead: settings.public_read,
    boardShared: settings.board_shared,
    anonymousFeedback: settings.anonymous_feedback,
  };
  const hasVisitors = availableViews(policy, true).length > 0;
  const visitor = access === "visitor" && hasVisitors;
  const available = availableViews(policy, visitor);
  const views: View[] = available.length ? ["portal", ...available] : [];
  const view = views.includes(selected) ? selected : "portal";
  const api = location.origin + "/v1/projects/" + projectKey;
  const url = api + "/embed/v1/" + view + ".js";
  const id = "evolv-" + projectKey + "-" + view;
  const snippet = [
    '<div id="' + id + '"></div>',
    '<script type="module">',
    '  import { mountEvolv } from "' + url + '";',
    '  mountEvolv(document.getElementById("' +
      id +
      '"), ' +
      (visitor ? "{}" : '{ sessionEndpoint: "/session" }') +
      ");",
    "</script>",
  ].join("\n");
  return (
    <section className="settings-form embed-settings">
      <h2>{tr("Integrar en mi sitio")}</h2>
      {views.length ? (
        <>
          <div className="form-pair">
            <label>
              {tr("Acceso del visitante")}
              <select
                value={visitor ? "visitor" : "session"}
                onChange={(e) => setAccess(e.target.value)}
              >
                <option value="session">{tr("Con sesión")}</option>
                <option value="visitor" disabled={!hasVisitors}>
                  {tr("Sin sesión")}
                </option>
              </select>
            </label>
            <label>
              {tr("Componente")}
              <select
                value={view}
                onChange={(e) => setSelected(e.target.value as View)}
              >
                {views.map((v) => (
                  <option key={v} value={v}>
                    {names[v]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="summary">
            {visitor
              ? tr("Pega este HTML en una página de un origen permitido.")
              : tr(
                  "Pega este HTML en tu sitio. Su backend debe exponer POST /session y devolver la sesión de participante.",
                )}
          </p>
          {!hasVisitors && (
            <p className="summary">
              {tr(
                "Para admitir visitantes, permite la lectura sin sesión o el feedback anónimo en la configuración del proyecto.",
              )}
            </p>
          )}
          <label>
            {tr("Código HTML")}
            <textarea
              ref={code}
              readOnly
              spellCheck={false}
              rows={6}
              value={snippet}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(snippet);
                setCopied(snippet);
              } catch {
                code.current?.focus();
                code.current?.select();
                setCopied("manual" + snippet);
              }
            }}
          >
            {tr("Copiar código")}
          </button>
          <span role="status">
            {copied === snippet
              ? tr("Copiado")
              : copied === "manual" + snippet
                ? tr("Código seleccionado para copiar.")
                : ""}
          </span>
          {!visitor && (
            <details className="embed-backend">
              <summary>{tr("Conectar el backend")}</summary>
              <p>
                {tr(
                  "En POST /session, verifica el origen y la sesión de tu aplicación. Usa el ID estable de esa cuenta como subject al llamar a Evolv desde tu servidor.",
                )}
              </p>
              <pre>{`POST ${api}/session
Authorization: Bearer ${tr("CREDENCIAL_DEL_PROYECTO")}
Content-Type: application/json

{"subject":"demo-account-1"}`}</pre>
              <p>
                {tr(
                  "Devuelve el JSON del intercambio con Cache-Control: no-store. Si la sesión de tu aplicación venció, responde 401.",
                )}
              </p>
            </details>
          )}
        </>
      ) : (
        <p>{tr("Activa un módulo para obtener el código de integración.")}</p>
      )}
    </section>
  );
}
