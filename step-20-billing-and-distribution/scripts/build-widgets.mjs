import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const { outputFiles: [bundle] } = await build({
  entryPoints: ["widgets/main.tsx"],
  bundle: true,
  write: false,
  minify: true,
  format: "iife",
  platform: "browser",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  target: "es2022",
});
const css = await readFile("widgets/style.css", "utf8");
const script = bundle.text.replace(/<\/script/gi, "<\\/script");
const templates = Object.entries({
  orders: "Orders",
  sales: "Sales revenue",
  kpis: "Sales overview",
  billing: "Company plan",
  form: "New order",
  task: "Sales report progress",
}).map(([key, title]) => {
  const opening = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><style>${css}</style></head>
<body><main id="root" data-widget="${key}"></main><script>`;
  return `  ${key}: ${JSON.stringify(opening)} + script + "</script></body></html>",`;
});

await mkdir("dist", { recursive: true });
await writeFile("dist/widgets.ts", `const script = ${JSON.stringify(script)};\nexport const widgetHtml = {\n${templates.join("\n")}\n};\n`);
