export function demoPorts(base = process.env.EVOLV_DEMO_PORT ?? "4099") {
  const api = Number(base);
  if (!Number.isInteger(api) || api < 1024 || api > 65532)
    throw Error("Invalid EVOLV_DEMO_PORT");
  return { api, panel: api + 1, alpha: api + 2, beta: api + 3 };
}
