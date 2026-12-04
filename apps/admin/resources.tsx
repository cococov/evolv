import { tr } from "./i18n.ts";
import React, { useEffect, useState } from "react";
import type { Call } from "./board.tsx";
export type AdminSuggestion = import("@evolv/sdk").Suggestion & {
  version: number;
  author: string | null;
  authorBlocked: boolean;
};
export type Project = {
  key: string;
  name: string;
  requests: boolean;
  comments: boolean;
  kanban: boolean;
  roadmap: boolean;
  feedback: boolean;
  canModerate: boolean;
  canManage: boolean;
};
export type Context = { project: Project; call: Call };
export function useResource<T>(call: Call, path: string | null) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState(""),
    [tick, setTick] = useState(0),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    setLoading(!!path);
    if (path)
      call<T>(path)
        .then((result) => {
          if (active) setData(result);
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
  }, [call, path, tick]);
  const reload = () => setTick((n) => n + 1);
  async function run(work: () => Promise<unknown>) {
    setError("");
    setBusy(true);
    try {
      await work();
      reload();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { data, error, busy, loading, run, reload };
}
export function Notice({
  error,
  loading,
  reload,
}: {
  error: string;
  loading: boolean;
  reload?: () => void;
}) {
  return error ? (
    <p role="alert" className="notice error">
      {error}{" "}
      {reload && (
        <button type="button" onClick={reload}>
          {tr("Actualizar")}
        </button>
      )}
    </p>
  ) : loading ? (
    <p role="status">{tr("Cargando…")}</p>
  ) : null;
}
export function Pager({
  offset,
  count,
  setOffset,
}: {
  offset: number;
  count: number;
  setOffset: (n: number) => void;
}) {
  return offset || count >= 25 ? (
    <footer>
      <button disabled={!offset} onClick={() => setOffset(offset - 25)}>
        {tr("Anterior")}
      </button>
      <button disabled={count < 25} onClick={() => setOffset(offset + 25)}>
        {tr("Siguiente")}
      </button>
    </footer>
  ) : null;
}
export function formData(e: React.FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<
    string,
    string
  >;
}
export async function allRows<T>(call: Call, path: string) {
  const rows: T[] = [];
  for (let offset = 0; ; offset += 100) {
    const result = await call<T[]>(path + "?limit=100&offset=" + offset);
    rows.push(...result);
    if (result.length < 100) return rows;
  }
}
export const horizons = {
  now: tr("Ahora"),
  next: tr("Después"),
  later: tr("Más adelante"),
};
export const development = {
  backlog: tr("Pendiente"),
  planned: tr("Planificada"),
  in_progress: tr("En desarrollo"),
  in_review: tr("En validación"),
  done: tr("Terminada"),
};
export const labels: Record<string, string> = {
  new: tr("Nuevo"),
  reviewed: tr("Revisado"),
  archived: tr("Archivado"),
  draft: tr("Borrador"),
  published: tr("Publicado"),
  problem: tr("Problema"),
  idea: tr("Mejora"),
  comment: tr("Comentario"),
  pending: tr("En revisión"),
  approved: tr("Aprobada"),
  rejected: tr("Rechazada"),
  feedback: "Feedback",
  requests: tr("Solicitudes"),
  kanban: tr("Tablero"),
  roadmap: "Roadmap",
};
