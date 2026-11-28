import type { WidgetOptions } from "../../packages/widgets/src/surface.ts";
import { ApiError } from "@evolv/sdk";

type HostedOptions = Pick<
  WidgetOptions,
  "locale" | "theme" | "onAuthRequired" | "styleNonce"
> & {
  sessionEndpoint?: string;
  getAccessToken?: WidgetOptions["getAccessToken"];
};

export function hosted<Extra extends object = Record<never, never>>(
  moduleUrl: string,
  mount: (
    target: Element,
    options: WidgetOptions & Extra,
  ) => { unmount(): void },
) {
  const url = new URL(moduleUrl);
  // Module URLs have the shape /v1/projects/{key}/embed/v1/{view}.js.
  const [, , , projectKey] = url.pathname.split("/");
  return function mountEvolv(target: Element, options: HostedOptions & Extra) {
    const { sessionEndpoint, getAccessToken } = options;
    const controller = new AbortController();
    let provider = getAccessToken;
    if (sessionEndpoint !== undefined) {
      const endpoint = new URL(sessionEndpoint, location.href);
      if (
        getAccessToken ||
        endpoint.origin !== location.origin ||
        endpoint.username ||
        endpoint.password ||
        !["http:", "https:"].includes(endpoint.protocol)
      )
        throw new TypeError(
          "Use one session provider on the application origin",
        );
      provider = async () => {
        const response = await fetch(endpoint, {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal: controller.signal,
        });
        if (response.status === 401) {
          if (!controller.signal.aborted) options.onAuthRequired?.();
          throw new ApiError(401, "Participant session required");
        }
        if (!response.ok) throw new Error("Session unavailable");
        const session = await response.json();
        if (typeof session?.accessToken !== "string" || !session.accessToken)
          throw new Error("Session unavailable");
        return session.accessToken;
      };
    }
    const widget = mount(target, {
      ...options,
      apiUrl: url.origin,
      projectKey,
      visitor: !provider,
      getAccessToken: provider ?? (async () => null),
    });
    function unmount() {
      controller.abort();
      widget.unmount();
    }
    return {
      unmount,
      update(next: HostedOptions & Extra) {
        unmount();
        return mountEvolv(target, next);
      },
    };
  };
}
