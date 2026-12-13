import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, "dist");
fs.mkdirSync(outDir, { recursive: true });

const result = await esbuild.build({
  entryPoints: [path.join(__dirname, "src", "app.js")],
  bundle: true,
  minify: true,
  format: "iife",
  write: false,
});

const bundledJs = result.outputFiles[0].text;
const templateHtml = fs.readFileSync(path.join(__dirname, "src", "index.html"), "utf8");
const finalHtml = templateHtml.replace("<!--APP_SCRIPT-->", () => `<script>${bundledJs}</script>`);

fs.writeFileSync(path.join(outDir, "app.html"), finalHtml, "utf8");
console.log(`Built dist/app.html (${(finalHtml.length / 1024).toFixed(1)} KB)`);
