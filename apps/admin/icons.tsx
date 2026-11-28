import React from "react";
const paths = {
  board: "M3 4h18v16H3z M9 4v16 M15 4v16",
  inbox: "m3 14 3-9h12l3 9v5H3z M3 14h5l2 3h4l2-3h5",
  plus: "M12 5v14 M5 12h14",
  search: "M17 17l4 4 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0",
  filter: "M3 7h8m4 0h6M3 17h3m4 0h11 M11 4v6 M6 14v6",
  chevron: "m7 10 5 5 5-5",
  logout: "M11 4H4v16h7 M9 12h12m-5-5 5 5-5 5",
  close: "m6 6 12 12 M18 6 6 18",
  refresh: "M20 8a8 8 0 1 0 0 8 M20 3v5h-5",
  more: "M4 12h1 M11.5 12h1 M19 12h1",
  project: "m3 7 8-4 10 4-9 5z M3 7v10l9 5 9-5V7 M12 12v10",
  column: "M14 4H3v16h11z M19 9v8 M15 13h8",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21v-2a8 8 0 0 1 16 0v2",
  link: "m10 13 4-4 M8 15l-1 1a3 3 0 0 1-4-4l5-5a3 3 0 0 1 4 0 M16 9l1-1a3 3 0 0 1 4 4l-5 5a3 3 0 0 1-4 0",
  left: "M20 12H4m6-6-6 6 6 6",
  right: "M4 12h16m-6-6 6 6-6 6",
  trash: "M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7",
  grip: "M9 6h.1M15 6h.1M9 12h.1M15 12h.1M9 18h.1M15 18h.1",
  check: "m5 12 4 4L19 6",
};
export function Icon({
  name,
  size = 18,
}: {
  name: keyof typeof paths;
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "grip" || name === "more" ? 3 : 1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      Evolv
    </span>
  );
}
