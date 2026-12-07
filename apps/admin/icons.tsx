import React from "react";
const paths = {
  sun: "M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8 M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.5 1.5 M17.5 17.5 19 19 M5 19l1.5-1.5 M17.5 6.5 19 5",
  moon: "M20.5 14A8.7 8.7 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z",
  system: "M3 4h18v13H3z M12 17v3 M8 21h8",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  feedback: "M3 4h18v12H9l-5 4v-4H3z M7 8h10 M7 12h6",
  roadmap: "M5 21V3m0 1c5-3 9 3 14 0v10c-5 3-9-3-14 0",
  overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  settings:
    "M4 6h7m4 0h5 M4 12h2m4 0h10 M4 18h11m4 0h1 M11 3v6 M7 9v6 M16 15v6",
  board: "M3 4h18v16H3z M9 4v16 M15 4v16",
  inbox: "m3 14 3-9h12l3 9v5H3z M3 14h5l2 3h4l2-3h5",
  plus: "M12 5v14 M5 12h14",
  search: "M17 17l4 4 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0",
  filter: "M3 7h8m4 0h6M3 17h3m4 0h11 M11 4v6 M6 14v6",
  chevron: "m7 10 5 5 5-5",
  logout: "M11 4H4v16h7 M9 12h12m-5-5 5 5-5 5",
  close: "m6 6 12 12 M18 6 6 18",
  maximize: "M8 3H3v5 M16 3h5v5 M21 16v5h-5 M3 16v5h5",
  minimize: "M3 8h5V3 M21 8h-5V3 M21 16h-5v5 M3 16h5v5",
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
      <img src="/favicon.svg" width="34" height="34" alt="" />
      Evolv
    </span>
  );
}
