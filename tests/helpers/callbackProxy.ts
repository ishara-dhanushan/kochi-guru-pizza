// helpers/callbackProxy.ts
import { createServer, request, type ServerResponse } from "node:http";
import { callbackProxyURL, payhereNotifyPath } from "../config/endpoints";

const listenURL = new URL(callbackProxyURL);

function fail(response: ServerResponse): void {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.writeHead(502, { "Content-Type": "text/plain" });
  response.end("Callback backend unavailable");
}

// Only the actual signed callback and its E2E readiness marker are public.
// Do not expose the remaining API, forward arbitrary destinations or log bodies.
createServer((incoming, outgoing) => {
  if (
    incoming.url !== payhereNotifyPath ||
    (incoming.method !== "GET" && incoming.method !== "POST")
  ) {
    outgoing.writeHead(404, { "Content-Type": "text/plain" });
    outgoing.end("Not found");
    return;
  }

  const headers: Record<string, string> = {};
  for (const name of ["content-type", "content-length"] as const) {
    const value = incoming.headers[name];
    if (typeof value === "string") headers[name] = value;
  }

  const upstream = request(
    {
      hostname: "127.0.0.1",
      port: 5005,
      path: payhereNotifyPath,
      method: incoming.method,
      headers,
      timeout: 30_000
    },
    (response) => {
      outgoing.writeHead(response.statusCode ?? 502, {
        "Content-Type": response.headers["content-type"] ?? "text/plain",
        "Cache-Control": "no-store"
      });
      response.on("error", () => outgoing.destroy());
      response.pipe(outgoing);
    }
  );
  upstream.on("timeout", () => upstream.destroy());
  upstream.on("error", () => fail(outgoing));
  incoming.on("error", () => upstream.destroy());
  outgoing.on("close", () => upstream.destroy());
  incoming.pipe(upstream);
}).listen(Number(listenURL.port), listenURL.hostname);
