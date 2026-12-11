import type {
  Config,
  KanbanItem,
  KanbanQuery,
  FeedbackSubmission,
  RoadmapEntry,
  SharedBoard,
  Comment,
  Suggestion,
  Submission,
} from "./contracts.js";
export type {
  Config,
  KanbanItem,
  KanbanQuery,
  FeedbackSubmission,
  RoadmapEntry,
  SharedBoard,
  Comment,
  Suggestion,
  Submission,
  Session,
} from "./contracts.js";
export interface Options {
  apiUrl: string;
  projectKey: string;
  getAccessToken: () => Promise<string | null>;
  onAuthRequired?: () => void;
}
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function createClient(options: Options) {
  const controller = new AbortController();
  async function call<T>(
    path: string,
    method = "GET",
    body?: unknown,
  ): Promise<T> {
    controller.signal.throwIfAborted();
    const token = await options.getAccessToken();
    controller.signal.throwIfAborted();
    const response = await fetch(
      options.apiUrl +
        "/v1/projects/" +
        encodeURIComponent(options.projectKey) +
        path,
      {
        method,
        signal: controller.signal,
        credentials: "omit",
        headers: {
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      },
    );
    if (!response.ok) {
      if (!controller.signal.aborted && response.status === 401)
        options.onAuthRequired?.();
      throw new ApiError(response.status, (await response.json()).message);
    }
    return response.status === 204 ? (undefined as T) : response.json();
  }
  return {
    config: () => call<Config>("/config"),
    list: (
      offset = 0,
      filters: {
        q?: string;
        tag?: string;
        moderation?: Suggestion["moderation"];
        sort?: "votes" | "recent";
      } = {},
    ) => {
      const query = new URLSearchParams({
        limit: "25",
        offset: String(offset),
      });
      for (const [key, value] of Object.entries(filters))
        if (value) query.set(key, value);
      return call<Suggestion[]>("/requests?" + query);
    },
    feedback: (data: FeedbackSubmission) =>
      call<{ id: string }>("/feedback", "POST", data),
    comments: (id: string, offset = 0) =>
      call<Comment[]>(
        "/requests/" + encodeURIComponent(id) + "/comments?offset=" + offset,
      ),
    comment: (id: string, body: string, clientId: string) =>
      call<{ id: string }>(
        "/requests/" + encodeURIComponent(id) + "/comments",
        "POST",
        { body, clientId },
      ),
    requestKanban: (filters: KanbanQuery) => {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(filters))
        if (value !== undefined) query.set(key, String(value));
      return call<KanbanItem[]>("/request-kanban?" + query);
    },
    board: () => call<SharedBoard>("/board"),
    roadmap: (offset = 0) => call<RoadmapEntry[]>("/roadmap?offset=" + offset),
    detail: (id: string) =>
      call<Suggestion>("/requests/" + encodeURIComponent(id)),
    submit: (data: Submission) =>
      call<{ id: string }>("/requests", "POST", data),
    vote: (id: string, active: boolean) =>
      call<void>(
        "/requests/" + encodeURIComponent(id) + "/vote",
        active ? "PUT" : "DELETE",
      ),
    logout: () => call<void>("/session", "DELETE"),
    dispose: () => controller.abort(),
  };
}
