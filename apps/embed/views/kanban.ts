import { hosted } from "../hosted.ts";
import { mountKanban } from "../../../packages/widgets/src/kanban.ts";
export const mountEvolv = hosted(import.meta.url, mountKanban);
