// Minifica HTML, CSS e JS gerados pelo Jekyll.
// Uso: node scripts/minify.mjs _site
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, extname } from "node:path";
import { minify as minifyHtml } from "html-minifier-terser";
import { transform } from "esbuild";

const root = process.argv[2] ?? "_site";

// Relatórios do Gatling e outros arquivos de terceiros ficam como estão.
const ignorar = [/^public\/images\//];

const htmlOptions = {
  collapseWhitespace: true,
  removeComments: true,
  removeRedundantAttributes: true,
  removeScriptTypeAttributes: true,
  removeStyleLinkTypeAttributes: true,
  useShortDoctype: true,
  minifyCSS: true,
  minifyJS: true,
};

async function* arquivos(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* arquivos(p);
    else yield p;
  }
}

let antes = 0, depois = 0, total = 0;
for await (const arquivo of arquivos(root)) {
  const rel = relative(root, arquivo).split("\\").join("/");
  if (ignorar.some((r) => r.test(rel))) continue;
  const ext = extname(arquivo);
  if (![".html", ".css", ".js"].includes(ext)) continue;

  const src = await readFile(arquivo, "utf8");
  let out;
  if (ext === ".html") out = await minifyHtml(src, htmlOptions);
  else out = (await transform(src, { loader: ext.slice(1), minify: true })).code;

  await writeFile(arquivo, out);
  antes += Buffer.byteLength(src);
  depois += Buffer.byteLength(out);
  total++;
}

const kb = (n) => (n / 1024).toFixed(1) + " KB";
console.log(`${total} arquivos minificados: ${kb(antes)} → ${kb(depois)}`);
