import type { Suggestion, Submission } from "./contracts.js";
export type { Suggestion, Submission, Session } from "./contracts.js";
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
    const token = await options.getAccessToken();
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
      if (response.status === 401) options.onAuthRequired?.();
      throw new ApiError(response.status, (await response.json()).message);
    }
    return response.status === 204 ? (undefined as T) : response.json();
  }
  return {
    config: () =>
      call<{ requests: boolean; voting: boolean; publicRead: boolean }>(
        "/config",
      ),
    list: (offset = 0) =>
      call<Suggestion[]>("/requests?limit=25&offset=" + offset),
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
