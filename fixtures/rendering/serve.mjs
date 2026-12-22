// Static server for the built fixture (dist/) used by Playwright's webServer.
import { createReadStream, existsSync, statSync } from "node:fs"
import { createServer } from "node:http"
import { extname, join, normalize } from "node:path"

const root = join(import.meta.dirname, "dist")
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".ico": "image/x-icon" }

createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1")
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^(?:\.\.[/\\])+/, "")
  let file = join(root, path)
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html")
  if (!existsSync(file)) {
    response.writeHead(404, { "content-type": "text/plain" })
    response.end("not found")
    return
  }
  response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" })
  createReadStream(file).pipe(response)
}).listen(4137, "127.0.0.1")
