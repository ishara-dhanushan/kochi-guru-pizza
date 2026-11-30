// tests/unit/paymentCallbackProxy.test.ts
import { once } from "node:events";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { afterEach, describe, expect, it } from "@jest/globals";
import { payhereNotifyPath } from "@config/payhere";
import { createPaymentCallbackProxy } from "@utils/paymentCallbackProxy";

const servers: Server[] = [];

// Use real local HTTP connections and ephemeral ports, without ngrok or PayHere.
async function listen(server: Server): Promise<number> {
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected a TCP listening address");
  }
  return address.port;
}

async function proxyURL(backendPort: number, development = false) {
  const port = await listen(
    createPaymentCallbackProxy(backendPort, development)
  );
  return `http://127.0.0.1:${port}`;
}

afterEach(async () => {
  for (const server of servers.splice(0).reverse()) {
    if (!server.listening) continue;
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  }
});

describe("PayHere callback proxy", () => {
  it.each([
    ["GET", "/v1/menu"],
    ["POST", "/v1/auth/register"],
    ["PUT", payhereNotifyPath],
    ["GET", `${payhereNotifyPath}?unexpected=true`],
    ["GET", `${payhereNotifyPath}/`]
  ])(
    "should reject %s %s without contacting the backend",
    async (method, path) => {
      let calls = 0;
      const backendPort = await listen(
        createServer((_request, response) => {
          calls++;
          response.end("Unexpected request");
        })
      );
      const url = await proxyURL(backendPort);
      const response = await fetch(`${url}${path}`, { method });
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("Not found");
      expect(calls).toBe(0);
    }
  );

  it("should serve development readiness without contacting Express", async () => {
    let calls = 0;
    const backendPort = await listen(
      createServer((_request, response) => {
        calls++;
        response.end("Unexpected request");
      })
    );
    const url = await proxyURL(backendPort, true);
    const response = await fetch(`${url}${payhereNotifyPath}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("Development callback proxy ready");
    expect(calls).toBe(0);
  });

  it("should forward the E2E readiness marker from the backend", async () => {
    const received: IncomingMessage[] = [];
    const backendPort = await listen(
      createServer((request, response) => {
        received.push(request);
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ runId: "current-run" }));
      })
    );
    const url = await proxyURL(backendPort);
    const response = await fetch(`${url}${payhereNotifyPath}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ runId: "current-run" });
    expect(received).toHaveLength(1);
    expect(received[0].method).toBe("GET");
    expect(received[0].url).toBe(payhereNotifyPath);
  });

  it.each([true, false])(
    "should forward the exact notification body and backend status (development=%s)",
    async (development) => {
      const body = "order_id=test%2Border&status_code=2&md5sig=test-signature";
      const contentType = "application/x-www-form-urlencoded";
      const status = development ? 200 : 400;
      const received: Buffer[] = [];
      const requests: IncomingMessage[] = [];
      const backendPort = await listen(
        createServer((request, response) => {
          requests.push(request);
          request.on("data", (chunk: Buffer) => received.push(chunk));
          request.on("end", () => {
            response.writeHead(status, {
              "Content-Type": "text/plain",
              "Set-Cookie": "internal=hidden"
            });
            response.end("Backend result");
          });
        })
      );
      const url = await proxyURL(backendPort, development);
      const response = await fetch(`${url}${payhereNotifyPath}`, {
        method: "POST",
        headers: {
          "Content-Type": contentType,
          Authorization: "Bearer ignored",
          Cookie: "ignored=value"
        },
        body
      });
      expect(response.status).toBe(status);
      expect(response.headers.get("content-type")).toBe("text/plain");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(await response.text()).toBe("Backend result");
      expect(Buffer.concat(received).toString()).toBe(body);
      expect(requests).toHaveLength(1);
      expect(requests[0].method).toBe("POST");
      expect(requests[0].url).toBe(payhereNotifyPath);
      expect(requests[0].headers["content-type"]).toBe(contentType);
      expect(requests[0].headers["content-length"]).toBe(
        String(Buffer.byteLength(body))
      );
      expect(requests[0].headers.authorization).toBeUndefined();
      expect(requests[0].headers.cookie).toBeUndefined();
    }
  );

  it("should return a generic 502 if the upstream connection fails", async () => {
    const backendPort = await listen(
      createServer((request) => request.socket.destroy())
    );
    const url = await proxyURL(backendPort);
    const response = await fetch(`${url}${payhereNotifyPath}`, {
      method: "POST",
      body: "status_code=2"
    });
    expect(response.status).toBe(502);
    expect(await response.text()).toBe("Callback backend unavailable");
  });
});
