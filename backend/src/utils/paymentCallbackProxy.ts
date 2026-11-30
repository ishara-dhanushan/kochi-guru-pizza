// src/utils/paymentCallbackProxy.ts
import { createServer, request, type ServerResponse } from "node:http";
import { payhereNotifyPath } from "../config/payhere";

function fail(response: ServerResponse): void {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.writeHead(502, { "Content-Type": "text/plain" });
  response.end("Callback backend unavailable");
}

export function createPaymentCallbackProxy(
  backendPort: number,
  development: boolean
) {
  // Only the actual signed callback and its readiness marker are public.
  // Do not expose the remaining API, forward arbitrary destinations or log bodies.
  return createServer((incoming, outgoing) => {
    if (
      incoming.url !== payhereNotifyPath ||
      (incoming.method !== "GET" && incoming.method !== "POST")
    ) {
      outgoing.writeHead(404, { "Content-Type": "text/plain" });
      outgoing.end("Not found");
      return;
    }

    // E2E forwards GET to the backend's existing run marker. Development has
    // no backend marker, so this response confirms the proxy is reachable only.
    if (development && incoming.method === "GET") {
      outgoing.writeHead(200, {
        "Content-Type": "text/plain",
        "Cache-Control": "no-store"
      });
      outgoing.end("Development callback proxy ready");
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
        port: backendPort,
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
  });
}
