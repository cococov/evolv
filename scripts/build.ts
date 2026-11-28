import { build } from "esbuild";
for (const [entry, out] of [
  ["apps/admin/main.tsx", "admin"],
  ["packages/widgets/src/portal.ts", "widget"],
])
  await build({
    entryPoints: [entry],
    outfile: "dist/" + out + ".js",
    bundle: true,
    format: "esm",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
  });

await build({
  entryPoints: ["apps/embed/views/*.ts"],
  outdir: "dist/embed/v1",
  bundle: true,
  format: "esm",
  minify: true,
});
