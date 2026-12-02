import React, { useId, useRef, useState } from "react";
import type { ProjectTag } from "../api/tags.ts";
import { Icon } from "./icons.tsx";
import { tr } from "./i18n.ts";

export const tagColors: Record<ProjectTag["color"], string> = {
  slate: tr("Pizarra"),
  amber: tr("Ámbar"),
  violet: tr("Violeta"),
  green: tr("Verde"),
  blue: tr("Azul"),
  red: tr("Rojo"),
};

export const tagKey = (name: string) => name.trim().toLowerCase();
export const fold = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");

function tagBadgeClass(color: ProjectTag["color"] = "slate") {
  return "tag-badge tone-" + color;
}

export function TagBadge({
  name,
  color,
}: {
  name: string;
  color?: ProjectTag["color"];
}) {
  return <span className={tagBadgeClass(color)}>{name}</span>;
}

export function TagBadges({
  names,
  catalog,
}: {
  names?: string[];
  catalog: ProjectTag[];
}) {
  if (!names?.length) return null;
  return (
    <span className="tags">
      {names.map((name) => (
        <TagBadge
          key={name}
          name={name}
          color={
            catalog.find((tag) => tagKey(tag.name) === tagKey(name))?.color
          }
        />
      ))}
    </span>
  );
}

export function TagPicker({
  catalog,
  selected,
  change,
  editable,
}: {
  catalog: ProjectTag[];
  selected: string[];
  change: (tags: string[]) => void;
  editable: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const name = query.trim();
  const exact = catalog.find((tag) => tagKey(tag.name) === tagKey(name));
  const selectedKeys = new Set(selected.map(tagKey));
  const matches = catalog.filter(
    (tag) =>
      !selectedKeys.has(tagKey(tag.name)) &&
      fold(tag.name).includes(fold(name)),
  );

  function add(value: string) {
    if (!value || selected.length >= 12 || selectedKeys.has(tagKey(value)))
      return;
    change([...selected, value]);
    setQuery("");
    input.current?.focus();
    setOpen(false);
  }

  return (
    <div className="tag-picker">
      {editable && selected.length < 12 ? (
        <label htmlFor={id}>{tr("Etiquetas")}</label>
      ) : (
        <strong>{tr("Etiquetas")}</strong>
      )}
      {editable ? (
        <div className="tags selected-tags">
          {selected.map((value) => (
            <button
              key={value}
              className={tagBadgeClass(
                catalog.find((tag) => tagKey(tag.name) === tagKey(value))
                  ?.color,
              )}
              type="button"
              aria-label={tr("Quitar etiqueta {name}").replace(
                "{name}",
                () => value,
              )}
              onClick={() => change(selected.filter((tag) => tag !== value))}
            >
              {value}
              <Icon name="close" size={14} />
            </button>
          ))}
        </div>
      ) : (
        <TagBadges names={selected} catalog={catalog} />
      )}
      {editable &&
        (selected.length >= 12 ? (
          <small>{tr("Puedes usar hasta 12 etiquetas.")}</small>
        ) : (
          <div className="tag-search">
            <input
              ref={input}
              id={id}
              type="search"
              placeholder={tr("Buscar o crear etiqueta")}
              autoComplete="off"
              maxLength={32}
              value={query}
              onFocus={() => setOpen(true)}
              onClick={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape" && open) {
                  e.preventDefault();
                  setOpen(false);
                }
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                add(exact?.name ?? name);
              }}
            />
            {open &&
              (matches.length > 0 ||
                (name && !exact && !selectedKeys.has(tagKey(name)))) && (
                <ul className="tag-options">
                  {matches.map((tag) => (
                    <li key={tag.id}>
                      <button type="button" onClick={() => add(tag.name)}>
                        <TagBadge name={tag.name} color={tag.color} />
                      </button>
                    </li>
                  ))}
                  {name && !exact && !selectedKeys.has(tagKey(name)) && (
                    <li>
                      <button type="button" onClick={() => add(name)}>
                        {tr("Crear «{name}»").replace("{name}", () => name)}
                      </button>
                    </li>
                  )}
                </ul>
              )}
          </div>
        ))}
    </div>
  );
}
