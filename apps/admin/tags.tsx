import React, { useEffect, useId, useRef, useState } from "react";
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

export function TagFilter({
  catalog,
  selected,
  change,
}: {
  catalog: ProjectTag[];
  selected: ReadonlySet<string>;
  change: (tags: Set<string>) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const needle = fold(query.trim());
  const matches = catalog.filter((tag) => fold(tag.name).includes(needle));

  function close() {
    setOpen(false);
    setQuery("");
  }

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) close();
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  return (
    <div
      className="tag-filter"
      ref={root}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          close();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open || e.nativeEvent.isComposing) return;
        e.preventDefault();
        close();
        trigger.current?.focus();
      }}
    >
      <button
        className={"tag-filter-trigger" + (selected.size ? " selected" : "")}
        type="button"
        ref={trigger}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Icon name="filter" size={16} />
        <span>
          {tr("Etiquetas")}
          {selected.size > 0 && ` (${selected.size})`}
        </span>
        <Icon name="chevron" size={14} />
      </button>
      {open && (
        <div className="tag-filter-panel" id={id}>
          <div className="search-box">
            <Icon name="search" size={16} />
            <input
              type="search"
              aria-label={tr("Buscar etiquetas")}
              placeholder={tr("Buscar etiquetas") + "…"}
              autoComplete="off"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <fieldset className="tag-filter-options">
            <legend className="sr-only">{tr("Etiquetas")}</legend>
            {matches.map(({ id, name, color }) => {
              const key = tagKey(name);
              return (
                <label key={id}>
                  <input
                    type="checkbox"
                    checked={selected.has(key)}
                    onChange={(e) => {
                      const next = new Set(selected);
                      if (e.target.checked) next.add(key);
                      else next.delete(key);
                      change(next);
                    }}
                  />
                  <TagBadge name={name} color={color} />
                </label>
              );
            })}
          </fieldset>
          <p className="tag-filter-empty" role="status">
            {!matches.length && tr("Sin coincidencias")}
          </p>
        </div>
      )}
    </div>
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
