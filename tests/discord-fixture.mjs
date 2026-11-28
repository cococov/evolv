// Loaded only by the browser test's child process. Production always contacts Discord.
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (url === "https://discord.com/api/oauth2/token") {
    if (init?.body?.get("code") !== "demo-browser-code")
      return new Response(null, { status: 400 });
    return Response.json({
      access_token: "demo-browser-session",
      token_type: "Bearer",
    });
  }
  if (url === "https://discord.com/api/v10/users/@me") {
    if (init?.headers?.Authorization !== "Bearer demo-browser-session")
      return new Response(null, { status: 401 });
    return Response.json({ id: process.env.DISCORD_OWNER_ID });
  }
  return originalFetch(url, init);
};
