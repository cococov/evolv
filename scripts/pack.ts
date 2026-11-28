import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const scratch = await mkdtemp(join(tmpdir(), "evolv-pack-"));
try {
  for (const name of ["sdk", "server", "widgets"]) {
    const dir = join(scratch, name);
    await mkdir(dir);
    const archive = join(dir, "package.tgz");
    execFileSync(
      "pnpm",
      ["--dir", "packages/" + name, "pack", "--out", archive],
      { stdio: "ignore" },
    );
    const entries = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" })
      .trim()
      .split("\n");
    for (const entry of entries) {
      if (
        !/^package\/(?:package\.json|LICENSE|dist\/[a-z]+(?:\.d\.ts|\.js))$/.test(
          entry,
        )
      )
        throw Error("Unexpected package entry: " + entry);
    }
    execFileSync("tar", ["-xzf", archive, "-C", dir]);
    execFileSync(
      "node_modules/.bin/secretlint",
      ["--maskSecrets", join(dir, "package/**/*")],
      { stdio: "inherit" },
    );
    if (name !== "server")
      for (const file of await readdir(join(dir, "package/dist"))) {
        const data = await readFile(join(dir, "package/dist", file), "utf8");
        if (
          /node:crypto|alphaCredential|betaCredential|DATABASE_URL/.test(data)
        )
          throw Error("Unexpected server reference");
      }
    console.log("Verified @evolv/" + name);
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
