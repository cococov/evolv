import { execFileSync } from "node:child_process";
import { mkdir, readFile, copyFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { build } from "esbuild";
import type { AddressInfo } from "node:net";

// Build the independent consumer from the same tarballs a consumer installs.
export async function startConsumer(work: string, apiPort: number) {
  const dir = join(work, "gamma");
  await mkdir(dir);
  for (const name of ["sdk", "widgets"]) {
    const archive = join(dir, name + ".tgz"),
      target = join(dir, "node_modules", "@evolv", name);
    await mkdir(target, { recursive: true });
    execFileSync(
      "pnpm",
      ["--dir", resolve("packages", name), "pack", "--out", archive],
      { stdio: "ignore" },
    );
    execFileSync("tar", [
      "-xzf",
      archive,
      "--strip-components",
      "1",
      "-C",
      target,
    ]);
  }
  await copyFile("examples/demo-gamma/main.js", join(dir, "main.js"));
  await build({
    absWorkingDir: dir,
    entryPoints: ["main.js"],
    outfile: "app.js",
    bundle: true,
    format: "esm",
  });
  const html = (
    await readFile("examples/demo-gamma/index.html", "utf8")
  ).replace("http://localhost:4099", "http://localhost:" + apiPort);
  const script = await readFile(join(dir, "app.js"));
  const server = createServer((r, res) => {
    if (r.url === "/")
      res
        .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        .end(html);
    else if (r.url === "/app.js")
      res
        .writeHead(200, { "Content-Type": "application/javascript" })
        .end(script);
    else res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    server,
    origin: "http://127.0.0.1:" + (server.address() as AddressInfo).port,
  };
}
