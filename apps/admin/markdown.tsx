import React, { useId, useLayoutEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { tr } from "./i18n.ts";

import {
  acceptedImages,
  ImageUpload,
  MarkdownImage,
  type ImageTarget,
} from "./markdown-images.tsx";

const formats = [
  { label: "Encabezado", symbol: "H", prefix: "## ", suffix: "", line: true },
  { label: "Negrita", symbol: "B", prefix: "**", suffix: "**" },
  { label: "Cursiva", symbol: "I", prefix: "_", suffix: "_" },
  { label: "Lista", symbol: "•", prefix: "- ", suffix: "", line: true },
  { label: "Código", symbol: "</>", prefix: "`", suffix: "`" },
] as const;

export function MarkdownField({
  label,
  value,
  change,
  editable,
  busy,
  maxLength,
  rows,
  placeholder,
  previewFirst = false,
  target,
  setPending,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  editable: boolean;
  busy: boolean;
  maxLength: number;
  rows: number;
  placeholder?: string;
  previewFirst?: boolean;
  target: ImageTarget;
  setPending: (pending: boolean) => void;
}) {
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(previewFirst);
  const viewing = preview || !editable;

  const picker = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<{
    file: File;
    start: number;
    end: number;
  } | null>(null);
  const restore = useRef<[number, number] | null>(null);
  useLayoutEffect(() => {
    if (upload || !restore.current) return;
    input.current?.focus();
    input.current?.setSelectionRange(...restore.current);
    restore.current = null;
  }, [upload]);
  function choose(file?: File) {
    const editor = input.current;
    if (!file || !editor || busy) return;
    setUpload({ file, start: editor.selectionStart, end: editor.selectionEnd });
    setPending(true);
  }
  function finish(reference?: string) {
    if (!upload) return;
    const { start, end } = upload;
    if (reference) change(value.slice(0, start) + reference + value.slice(end));
    setPending(false);
    setUpload(null);
    const cursor = start + (reference?.length ?? 0);
    restore.current = [cursor, reference ? cursor : end];
  }
  function format(action: (typeof formats)[number]) {
    const editor = input.current;
    if (!editor) return;
    const { selectionStart, selectionEnd } = editor;
    const start =
      "line" in action
        ? value.slice(0, selectionStart).lastIndexOf("\n") + 1
        : selectionStart;
    const selected = value.slice(start, selectionEnd);
    const replacement =
      action.label === "Lista"
        ? selected.replace(/^/gm, action.prefix)
        : action.prefix + selected + action.suffix;
    const next =
      value.slice(0, start) + replacement + value.slice(selectionEnd);
    if (next.length > maxLength) return;
    change(next);
    requestAnimationFrame(() => {
      editor.focus();
      editor.setSelectionRange(
        start + action.prefix.length,
        start + replacement.length - action.suffix.length,
      );
    });
  }

  return (
    <div className="markdown-field">
      <div className="markdown-heading">
        <span id={id}>{label}</span>
        {editable && (
          <div className="markdown-modes">
            <button
              type="button"
              aria-pressed={!viewing}
              onClick={() => setPreview(false)}
            >
              {tr("Editar")}
            </button>
            <button
              type="button"
              aria-pressed={viewing}
              disabled={!!upload}
              onClick={() => setPreview(true)}
            >
              {tr("Vista previa")}
            </button>
          </div>
        )}
      </div>
      <div
        className="markdown-surface"
        style={{ "--markdown-rows": rows } as React.CSSProperties}
      >
        {viewing ? (
          <div className="markdown-preview">
            {value.trim() ? (
              <Markdown
                remarkPlugins={[remarkGfm]}
                components={{
                  a: ({ href, children }) =>
                    href ? (
                      <a href={href} target="_blank" rel="noreferrer">
                        {children}
                      </a>
                    ) : (
                      children
                    ),
                  img: ({ alt, src }) => (
                    <MarkdownImage
                      key={src}
                      target={target}
                      src={src}
                      alt={alt}
                    />
                  ),
                }}
              >
                {value}
              </Markdown>
            ) : (
              <p className="markdown-empty">{tr("Sin contenido")}</p>
            )}
          </div>
        ) : (
          <>
            <fieldset
              className="markdown-tools"
              aria-label={tr("Formato Markdown")}
              disabled={busy}
            >
              {formats.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  aria-label={tr(action.label)}
                  title={tr(action.label)}
                  onClick={() => format(action)}
                >
                  {action.symbol}
                </button>
              ))}
              <button
                type="button"
                title={tr("Elige una imagen PNG, JPEG o WebP de hasta 5 MiB.")}
                onClick={() => picker.current?.click()}
              >
                {tr("Insertar imagen")}
              </button>
              <input
                type="file"
                hidden
                ref={picker}
                accept={acceptedImages}
                onChange={(event) => {
                  choose(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </fieldset>
            {upload && (
              <ImageUpload
                target={target}
                file={upload.file}
                space={maxLength - value.length + upload.end - upload.start}
                insert={finish}
                cancel={() => finish()}
              />
            )}
            <textarea
              ref={input}
              aria-labelledby={id}
              rows={rows}
              maxLength={maxLength}
              value={value}
              disabled={busy}
              placeholder={placeholder}
              onPaste={(event) => {
                const file = event.clipboardData.files[0];
                if (file) {
                  event.preventDefault();
                  choose(file);
                }
              }}
              onChange={(e) => change(e.target.value)}
            />
          </>
        )}
      </div>
    </div>
  );
}
