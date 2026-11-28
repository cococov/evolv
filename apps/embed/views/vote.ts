import { hosted } from "../hosted.ts";
import { mountVote } from "../../../packages/widgets/src/vote.ts";
export const mountEvolv = hosted(import.meta.url, mountVote);
