import type { Config } from "@evolv/sdk";

export const portalViews = [
  "requests",
  "feedback",
  "kanban",
  "roadmap",
] as const;
export type PortalView = (typeof portalViews)[number];
type Visibility = Pick<
  Config,
  PortalView | "boardShared" | "anonymousFeedback" | "publicRead"
>;
export function availableViews(
  config: Visibility,
  visitor: boolean,
  views: readonly PortalView[] = portalViews,
) {
  return views.filter(
    (view) =>
      config[view] &&
      (view !== "kanban" || config.boardShared) &&
      (!visitor ||
        (view === "feedback" ? config.anonymousFeedback : config.publicRead)),
  );
}
