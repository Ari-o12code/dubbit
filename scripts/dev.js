import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";

try { process.loadEnvFile(); } catch {} // .env is optional

const root = resolve("public");
const routes = ["status", "upload", "translate", "speak", "compress", "watch", "cleanup"];
const types = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".woff2": "font/woff2", ".ttf": "font/ttf",
};

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const name = url.pathname.match(/^\/api\/([a-z]+)$/)?.[1];
  if (name && routes.includes(name)) {
    const mod = await import(`../api/${name}.js`);
    return mod.default(req, res);
  }
  const path = normalize(join(root, url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname));
  if (!path.startsWith(root)) {
    res.statusCode = 404;
    return res.end();
  }
  try {
    const body = await readFile(path);
    res.setHeader("content-type", types[extname(path)] || "application/octet-stream");
    res.end(body);
  } catch {
    res.statusCode = 404;
    res.end("not found");
  }
}).listen(process.env.PORT || 3000, "localhost", () => console.log(`http://localhost:${process.env.PORT || 3000}`));
