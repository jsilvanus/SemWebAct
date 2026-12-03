import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { BrowserWorkerApi } from "../executor/worker.js";

export interface BrowserWorkerHttpServer {
  server: Server;
  close(): Promise<void>;
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return {} as T;
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
}

function sendJson(res: ServerResponse, code: number, payload: unknown): void {
  res.statusCode = code;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(payload));
}

export interface BrowserWorkerHttpOptions {
  apiKey?: string;
}

export function createBrowserWorkerHttpServer(
  api: BrowserWorkerApi,
  options?: BrowserWorkerHttpOptions,
): BrowserWorkerHttpServer {
  const server = createServer(async (req, res) => {
    try {
      const method = req.method ?? "GET";
      const path = (req.url ?? "/").split("?")[0] ?? "/";

      if (method === "GET" && path === "/health") {
        return sendJson(res, 200, { ok: true });
      }

      if (options?.apiKey && req.headers["x-api-key"] !== options.apiKey) {
        return sendJson(res, 401, { error: "unauthorized" });
      }

      if (method === "GET" && path === "/sessions") {
        return sendJson(res, 200, { sessions: api.listSessions() });
      }

      if (method === "POST" && path === "/sessions") {
        const body = await readJsonBody<{ site: string; allowedDomains: string[] }>(req);
        const session = await api.createSession(body);
        return sendJson(res, 201, session);
      }

      const executeMatch = method === "POST" ? path.match(/^\/sessions\/([^/]+)\/execute$/) : null;
      if (executeMatch) {
        const body = await readJsonBody<{
          adapter: unknown;
          action: string;
          input?: Record<string, unknown>;
        }>(req);
        const result = await api.executeSteps({
          sessionId: executeMatch[1] ?? "",
          adapter: body.adapter,
          action: body.action,
          input: body.input ?? {},
        });
        return sendJson(res, 200, result);
      }

      const interactMatch = method === "POST" ? path.match(/^\/sessions\/([^/]+)\/interact$/) : null;
      if (interactMatch) {
        const body = await readJsonBody<{
          type: "click" | "type" | "press";
          x?: number;
          y?: number;
          text?: string;
          key?: string;
        }>(req);
        const result = await api.interact({
          sessionId: interactMatch[1] ?? "",
          ...body,
        });
        return sendJson(res, 200, result);
      }

      const webmcpDiscoverMatch = method === "POST" ? path.match(/^\/sessions\/([^/]+)\/webmcp\/discover$/) : null;
      if (webmcpDiscoverMatch) {
        const tools = await api.discoverWebMcpTools(webmcpDiscoverMatch[1] ?? "");
        return sendJson(res, 200, { tools });
      }

      const webmcpInvokeMatch = method === "POST" ? path.match(/^\/sessions\/([^/]+)\/webmcp\/invoke$/) : null;
      if (webmcpInvokeMatch) {
        const body = await readJsonBody<{ toolId: string; input?: Record<string, unknown> }>(req);
        const result = await api.invokeWebMcpTool(
          webmcpInvokeMatch[1] ?? "",
          body.toolId,
          body.input ?? {},
        );
        return sendJson(res, 200, result);
      }

      const navigateMatch = method === "POST" ? path.match(/^\/sessions\/([^/]+)\/navigate$/) : null;
      if (navigateMatch) {
        const body = await readJsonBody<{ url: string }>(req);
        const result = await api.navigate({ sessionId: navigateMatch[1] ?? "", url: body.url });
        return sendJson(res, 200, result);
      }

      const screenshotMatch = method === "POST" ? path.match(/^\/sessions\/([^/]+)\/screenshot$/) : null;
      if (screenshotMatch) {
        const body = await readJsonBody<{ fullPage?: boolean }>(req);
        const result = await api.screenshot({ sessionId: screenshotMatch[1] ?? "", fullPage: body.fullPage });
        return sendJson(res, 200, result);
      }

      const destroyMatch = method === "DELETE" ? path.match(/^\/sessions\/([^/]+)$/) : null;
      if (destroyMatch) {
        await api.destroySession(destroyMatch[1] ?? "");
        return sendJson(res, 200, { ok: true });
      }

      return sendJson(res, 404, { error: "not_found" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      return sendJson(res, 400, { error: message });
    }
  });

  return {
    server,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}
