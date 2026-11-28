import React, { useEffect, useRef } from "react";
import type { BoardPreview } from "../api/content.ts";
import { boardView } from "../../packages/widgets/src/kanban.ts";
import { tr } from "./i18n.ts";
import { Icon } from "./icons.tsx";
import { Notice, useResource, type Context } from "./resources.tsx";

export function PublicBoardPreview({ project, call }: Context) {
  const { data, loading, error, reload } = useResource<BoardPreview>(
    call,
    "/projects/" + project.key + "/board/preview",
  );
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!data || !container.current) return;
    const board = boardView(data.columns, data.locale, data.accent);
    container.current.replaceChildren(board);
    return () => board.remove();
  }, [data]);
  return (
    <>
      <a className="back-link" href="#tablero">
        <Icon name="left" size={16} />
        {tr("Volver al tablero")}
      </a>
      <div className="page-heading">
        <div>
          <h1>{tr("Vista previa pública")}</h1>
          {data && (
            <p className="summary">
              {!data.boardShared
                ? tr("El tablero es privado. Así se verá cuando lo compartas.")
                : data.publicRead
                  ? tr("Cualquier visitante puede ver este tablero.")
                  : tr(
                      "Solo los participantes con sesión pueden ver este tablero.",
                    )}
            </p>
          )}
        </div>
      </div>
      <Notice {...{ loading, error, reload }} />
      {data && <div className="public-preview" ref={container} />}
    </>
  );
}
