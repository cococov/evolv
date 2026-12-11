import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "./i18n.ts";

export type ImageTarget = {
  project: string;
  cardId?: string;
  columnId: string;
  field: "description" | "plan";
};

function endpoint(
  { project, field, cardId, columnId }: ImageTarget,
  id?: string,
) {
  const params = new URLSearchParams();
  if (cardId) params.set("cardId", cardId);
  if (!id) params.set("columnId", columnId);
  return (
    "/v1/admin/projects/" +
    project +
    "/board/images/" +
    field +
    (id ? "/" + id : "") +
    (params.size ? "?" + params : "")
  );
}

export function MarkdownImage({
  target,
  src,
  alt,
}: {
  target: ImageTarget;
  src?: string;
  alt?: string;
}) {
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (expanded) dialog.current?.showModal();
  }, [expanded]);
  const id =
    /^\/evolv-image\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(
      src ?? "",
    )?.[1];
  if (!id || failed) return alt;
  const url = endpoint(target, id);
  const label = alt || tr("Imagen");
  return (
    <>
      <button
        type="button"
        className="markdown-image"
        aria-label={tr("Ampliar imagen") + " · " + label}
        onClick={(event) => {
          event.preventDefault();
          setExpanded(true);
        }}
      >
        <img
          loading="lazy"
          src={url}
          alt={label}
          onError={() => setFailed(true)}
        />
      </button>
      {expanded &&
        createPortal(
          <dialog
            className="image-viewer"
            ref={dialog}
            aria-label={label}
            onCancel={(e) => e.stopPropagation()}
            onClose={() => setExpanded(false)}
          >
            <button type="button" onClick={() => dialog.current?.close()}>
              {tr("Cerrar imagen")}
            </button>
            <img src={url} alt={label} />
          </dialog>,
          document.body,
        )}
    </>
  );
}

export const acceptedImages = "image/png,image/jpeg,image/webp";
const invalidFile = "Elige una imagen PNG, JPEG o WebP de hasta 5 MiB.";
export function ImageUpload({
  target,
  file,
  insert,
  cancel,
  space,
}: {
  target: ImageTarget;
  file: File;
  insert: (reference: string) => void;
  cancel: () => void;
  space: number;
}) {
  const [alt, setAlt] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const request = useRef<XMLHttpRequest | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const busy = progress !== null;
  const valid =
    acceptedImages.split(",").includes(file.type) &&
    file.size > 0 &&
    file.size <= 5 * 1024 * 1024;
  const reference = (id: string) =>
    "![" +
    alt.trim().replace(/[\\[\]_*~`<>!&]/g, "\\$&") +
    "](/evolv-image/" +
    id +
    ")";
  const fits = reference("x".repeat(36)).length <= space;
  function upload() {
    if (!valid || !fits || busy || !alt.trim()) return;
    setError("");
    setProgress(0);
    const xhr = new XMLHttpRequest();
    request.current = xhr;
    xhr.open("POST", endpoint(target));
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable)
        setProgress(Math.round((100 * event.loaded) / event.total));
    };
    xhr.onloadend = () => {
      if (request.current !== xhr) return;
      request.current = null;
      if (xhr.status === 201 && typeof xhr.response?.id === "string") {
        insert(reference(xhr.response.id));
        return;
      }
      setProgress(null);
      setError(
        xhr.status === 413
          ? invalidFile
          : xhr.response?.message || "No se pudo subir la imagen.",
      );
    };
    xhr.send(file);
  }
  return (
    <div className="image-upload">
      {valid && (
        <label>
          {tr("Texto alternativo")}
          <input
            autoFocus
            value={alt}
            maxLength={180}
            disabled={busy}
            onChange={(event) => setAlt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                upload();
              }
            }}
          />
        </label>
      )}
      {!valid || !fits || error ? (
        <span role="alert">
          {tr(
            !valid
              ? invalidFile
              : !fits
                ? "La imagen supera el límite de texto del campo."
                : error,
          )}
        </span>
      ) : null}
      <div>
        {busy ? (
          <span role="status">
            {tr("Subiendo imagen…")} {progress}%
          </span>
        ) : (
          valid && (
            <button
              type="button"
              disabled={!alt.trim() || !fits}
              onClick={upload}
            >
              {error ? tr("Reintentar") : tr("Subir imagen")}
            </button>
          )
        )}
        <button
          type="button"
          onClick={() => {
            const xhr = request.current;
            request.current = null;
            xhr?.abort();
            cancel();
          }}
        >
          {tr("Cancelar imagen")}
        </button>
      </div>
    </div>
  );
}
