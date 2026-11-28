import { hosted } from "../hosted.ts";
import { mountFeedback } from "../../../packages/widgets/src/feedback.ts";
export const mountEvolv = hosted(import.meta.url, mountFeedback);
