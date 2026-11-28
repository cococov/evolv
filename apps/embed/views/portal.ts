import { hosted } from "../hosted.ts";
import { mountPortal } from "../../../packages/widgets/src/portal.ts";
export const mountEvolv = hosted(import.meta.url, mountPortal);
