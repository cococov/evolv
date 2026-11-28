import { mountRoadmap } from "@evolv/widgets/roadmap";

mountRoadmap(document.querySelector("#roadmap"), {
  apiUrl: document.querySelector('meta[name="evolv-api"]').content,
  projectKey: "gamma",
  getAccessToken: async () => null,
  locale: "es",
  theme: { mode: "system" },
});
