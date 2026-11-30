// callbackProxy.ts
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { createServer, request, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "dotenv";
import {
  parsePayHereConfig,
  payhereNotifyPath,
  paymentCallbackPorts
} from "./src/config/payhere";

function fail(response: ServerResponse): void {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.writeHead(502, { "Content-Type": "text/plain" });
  response.end("Callback backend unavailable");
}

function startProxy(backendPort: number, development: boolean) {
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

function startDevelopment(): void {
  // Read the development token explicitly from backend/.env. Never change the
  // global ngrok config or inherit the E2E token from the shell.
  const local = parse(readFileSync(resolve(__dirname, ".env")));
  const environment = { ...local, ...process.env };
  if (
    environment.VERCEL ||
    local.NODE_ENV !== "development" ||
    environment.NODE_ENV !== "development" ||
    environment.PAYHERE_ENABLED !== "true" ||
    environment.PAYHERE_SANDBOX !== "true"
  ) {
    throw new Error(
      "dev:payments requires local development with sandbox payments enabled"
    );
  }
  const payments = parsePayHereConfig({
    NODE_ENV: environment.NODE_ENV,
    PAYHERE_ENABLED: environment.PAYHERE_ENABLED,
    PAYHERE_SANDBOX: environment.PAYHERE_SANDBOX,
    PAYHERE_MERCHANT_ID: environment.PAYHERE_MERCHANT_ID,
    PAYHERE_MERCHANT_SECRET: environment.PAYHERE_MERCHANT_SECRET,
    PAYHERE_NOTIFY_URL: environment.PAYHERE_NOTIFY_URL,
    PAYHERE_APP_ID: environment.PAYHERE_APP_ID,
    PAYHERE_APP_SECRET: environment.PAYHERE_APP_SECRET
  });
  const notify = new URL(payments.PAYHERE_NOTIFY_URL);
  if (
    !/^https:\/\/[a-z0-9-]+\.ngrok-free\.(dev|app)$/.test(notify.origin) ||
    notify.pathname !== payhereNotifyPath ||
    notify.search ||
    notify.hash
  ) {
    throw new Error("Set PAYHERE_NOTIFY_URL to the development ngrok callback");
  }
  const token = local.NGROK_AUTHTOKEN?.trim();
  if (!token) throw new Error("Set NGROK_AUTHTOKEN in backend/.env");

  // Reject accidental reuse of the local E2E domain or agent token.
  const e2eFile = resolve(__dirname, "../tests/.env");
  if (existsSync(e2eFile)) {
    const e2e = parse(readFileSync(e2eFile));
    if (
      token === e2e.NGROK_AUTHTOKEN?.trim() ||
      payments.PAYHERE_NOTIFY_URL === e2e.PAYHERE_NOTIFY_URL_E2E?.trim()
    ) {
      throw new Error(
        "Development and E2E require distinct ngrok domains and tokens"
      );
    }
  }
  const backendPort = Number(environment.PORT ?? 5000);
  if (backendPort !== 5000)
    throw new Error("Use development backend port 5000");
  const proxyPort = paymentCallbackPorts.development;
  const proxy = startProxy(backendPort, true);

  proxy.once("error", () => {
    console.error(`Could not bind development callback proxy on ${proxyPort}`);
    process.exitCode = 1;
  });
  proxy.listen(proxyPort, "127.0.0.1", () => {
    // Disable the local inspector without changing the global ngrok config.
    // The file contains no secrets and is removed when the agent exits.
    let directory: string | undefined;
    try {
      directory = mkdtempSync(join(tmpdir(), "payhere-ngrok-"));
      const agentConfig = join(directory, "ngrok.yml");
      writeFileSync(agentConfig, "version: 3\nagent:\n  web_addr: false\n");
      const agent = spawn(
        "ngrok",
        [
          "http",
          `http://127.0.0.1:${proxyPort}`,
          `--url=${notify.origin}`,
          `--config=${agentConfig}`,
          "--inspect=false",
          "--log=stdout"
        ],
        {
          env: { ...process.env, NGROK_AUTHTOKEN: token },
          stdio: "inherit",
          windowsHide: true
        }
      );
      console.log(
        `Development callback proxy listening on 127.0.0.1:${proxyPort}`
      );
      let stopping = false;
      const stop = () => {
        if (stopping) return;
        stopping = true;
        agent.kill();
        proxy.close();
        proxy.closeAllConnections();
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      agent.once("error", () => {
        console.error("Could not start ngrok. Check installation and PATH.");
        process.exitCode = 1;
        stop();
      });
      agent.once("close", (code) => {
        if (!stopping) process.exitCode = code ?? 1;
        stop();
        if (directory) rmSync(directory, { recursive: true, force: true });
      });
    } catch {
      if (directory) rmSync(directory, { recursive: true, force: true });
      console.error("Could not initialize development ngrok agent");
      proxy.close();
      process.exitCode = 1;
    }
  });
}

try {
  const mode = process.argv[2];
  if (mode === "e2e" && process.env.NODE_ENV === "e2e" && !process.env.VERCEL) {
    // Playwright still owns the E2E agent and its environment configuration.
    startProxy(5005, false).listen(paymentCallbackPorts.e2e, "127.0.0.1");
  } else if (mode === "development") {
    startDevelopment();
  } else {
    throw new Error("Callback proxy is available only for development or E2E");
  }
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Callback proxy setup failed"
  );
  process.exitCode = 1;
}
