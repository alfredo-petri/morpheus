// HTTPS origins of a real domain served on loopback: a local CONNECT proxy sends each host:port to
// its own server on a free port, with a certificate made for this run. Nothing leaves the machine
// and the system hosts file is not touched.
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createServer as createHttpServer, type RequestListener } from "node:http"
import { createServer as createHttpsServer } from "node:https"
import { connect, type AddressInfo, type Server, type Socket } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

export interface Origins {
  /** Proxy URL for the browser context. */
  readonly proxy: string
  close(): Promise<void>
}

function certificate(hosts: readonly string[]): { key: Buffer; cert: Buffer } {
  const dir = mkdtempSync(join(tmpdir(), "morpheus-preview-cert-"))
  try {
    const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")]
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2",
      "-subj", "/CN=morpheus-preview-fixture", "-addext", `subjectAltName=${hosts.map(host => `DNS:${host}`).join(",")}`,
      "-keyout", key, "-out", cert,
    ], { stdio: "ignore" })
    return { key: readFileSync(key), cert: readFileSync(cert) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const listen = (server: Server): Promise<number> => new Promise((resolve, reject) => {
  server.once("error", reject)
  server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port))
})

export async function startOrigins(handlers: Readonly<Record<string, RequestListener>>): Promise<Origins> {
  const origins = Object.keys(handlers).map(origin => new URL(origin))
  const tls = certificate([...new Set(origins.map(url => url.hostname))])
  const ports = new Map<string, number>()
  const servers: Server[] = []
  const sockets = new Set<Socket>()
  const track = (server: Server) => {
    servers.push(server)
    server.on("connection", socket => {
      sockets.add(socket)
      socket.on("close", () => sockets.delete(socket))
    })
    return server
  }
  for (const [origin, handler] of Object.entries(handlers)) {
    const url = new URL(origin)
    ports.set(`${url.hostname}:${url.port || "443"}`, await listen(track(createHttpsServer(tls, handler))))
  }
  const proxy = createHttpServer((_request, response) => { response.writeHead(403).end() })
  proxy.on("connect", (request, client: Socket, head) => {
    const port = ports.get(request.url ?? "")
    client.on("error", () => client.destroy())
    if (port === undefined) { client.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return }
    const upstream = connect(port, "127.0.0.1", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n")
      upstream.write(head)
      upstream.pipe(client).pipe(upstream)
    })
    upstream.on("error", () => client.destroy())
  })
  const port = await listen(track(proxy))
  return {
    proxy: `http://127.0.0.1:${port}`,
    async close() {
      const closed = servers.map(server => new Promise<void>(resolve => { server.close(() => resolve()) }))
      for (const socket of sockets) socket.destroy()
      await Promise.all(closed)
    },
  }
}
