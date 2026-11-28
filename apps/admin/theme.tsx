import React, { useState } from "react";
import { tr } from "./i18n.ts";
import { Icon } from "./icons.tsx";

export function ThemePicker() {
  const [theme, setTheme] = useState(
    document.documentElement.dataset.theme ?? "system",
  );
  return (
    <label className="theme-picker">
      <Icon
        name={theme === "dark" ? "moon" : theme === "light" ? "sun" : "system"}
        size={16}
      />
      <select
        aria-label={tr("Tema")}
        title={tr("Tema")}
        value={theme}
        onChange={(e) => {
          const value = e.target.value;
          document.documentElement.dataset.theme = value;
          setTheme(value);
          try {
            localStorage.setItem("evolv-theme", value);
          } catch {
            /* Keep the current choice when storage is unavailable. */
          }
        }}
      >
        <option value="system">{tr("Sistema")}</option>
        <option value="light">{tr("Claro")}</option>
        <option value="dark">{tr("Oscuro")}</option>
      </select>
    </label>
  );
}
