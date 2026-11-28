import { hosted } from "../hosted.ts";
import { mount } from "../../../packages/widgets/src/index.ts";
export const mountEvolv = hosted(import.meta.url, mount);
