export async function exchangeSession(
  config: { apiUrl: string; projectKey: string; credential: string },
  verifiedSubject: string,
): Promise<{ accessToken: string; expiresIn: number }> {
  const response = await fetch(
    config.apiUrl +
      "/v1/projects/" +
      encodeURIComponent(config.projectKey) +
      "/session",
    {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + config.credential,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ subject: verifiedSubject }),
    },
  );
  if (!response.ok)
    throw new Error("Session exchange failed (" + response.status + ")");
  return response.json();
}
