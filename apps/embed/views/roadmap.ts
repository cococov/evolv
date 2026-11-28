import { hosted } from "../hosted.ts";
import { mountRoadmap } from "../../../packages/widgets/src/roadmap.ts";
export const mountEvolv = hosted(import.meta.url, mountRoadmap);
