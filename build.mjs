// 静态站构建：与 Space SDK buildClient 同配置（Bun.build + tailwind，
// production、minify、assets 命名），输出到 ../site-themusicwall-space。
import tailwindPlugin from "bun-plugin-tailwind";
import { cp, readFile, writeFile } from "node:fs/promises";

const OUTDIR = "../site-themusicwall-space";
const result = await Bun.build({
  entrypoints: ["./index.html"],
  outdir: OUTDIR,
  minify: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  naming: {
    asset: "assets/[name]-[hash].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    entry: "[name].[ext]",
  },
  plugins: [tailwindPlugin],
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  throw new Error("build failed");
}
// Bun 导入资产 URL 是裸 ./<file>，文件却在 assets/ 下（SDK 同款修正）
const assetFiles = result.outputs
  .filter((o) => o.path.includes("/assets/") && !/\.(js|css)$/.test(o.path))
  .map((o) => o.path.split("/").pop());
for (const out of result.outputs) {
  if (!/\.(js|css)$/.test(out.path)) continue;
  let text = await readFile(out.path, "utf8");
  const before = text;
  for (const f of assetFiles) text = text.split(`./${f}`).join(`./assets/${f}`);
  if (text !== before) await writeFile(out.path, text);
}
await cp("/home/hatch/workspace/ts-spaces/yin-le-qiang/icon.webp", `${OUTDIR}/icon.webp`);
await cp("./_worker.js", `${OUTDIR}/_worker.js`);
console.log("outputs:", result.outputs.length, "assets:", assetFiles.length);
