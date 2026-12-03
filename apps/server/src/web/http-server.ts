import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AdapterInstaller } from "../adapters/installer.js";
import type { AdapterRegistry } from "../adapters/registry.js";
import { createSemWebActMcpServer } from "../mcp/mcp-server.js";
import type { SecureMcpGatewayService } from "../mcp/secure-gateway-service.js";
import type { SemWebActRuntime } from "../mcp/semantic-runtime.js";
import type { PendingApprovalQueue } from "../security/policy.js";
import type { ActivityLog } from "../sessions/activity-log.js";
import type { BrowserWorkerClient } from "../sessions/browser-worker-client.js";
import type { GenerateAdapterOptions, StudioEventInput, StudioService } from "../studio/studio-service.js";
import { webUiHtml } from "./ui-html.js";

export interface SemWebActServerDependencies {
  runtime: SemWebActRuntime;
  gateway: SecureMcpGatewayService;
  registry: AdapterRegistry;
  activityLog: ActivityLog;
  approvalQueue: PendingApprovalQueue;
  browserWorker?: BrowserWorkerClient;
  installer?: AdapterInstaller;
  studio?: StudioService;
}

export interface SemWebActHttpServer {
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

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(payload));
}

export function createSemWebActHttpServer(deps: SemWebActServerDependencies): SemWebActHttpServer {
  const server = createServer(async (req, res) => {
    try {
      const method = req.method ?? "GET";
      const path = (req.url ?? "/").split("?")[0] ?? "/";

      if (method === "GET" && path === "/health") {
        return sendJson(res, 200, { ok: true });
      }

      if (method === "GET" && path === "/") {
        res.statusCode = 200;
        res.setHeader("content-type", "text/html; charset=utf-8");
        res.end(webUiHtml);
        return;
      }

      if (path === "/mcp") {
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        const mcpServer = createSemWebActMcpServer(deps.gateway, deps.runtime);
        await mcpServer.connect(transport);
        const body = method === "POST" ? await readJsonBody<unknown>(req) : undefined;
        await transport.handleRequest(req, res, body);
        return;
      }

      if (method === "GET" && path === "/api/tools") {
        return sendJson(res, 200, { tools: deps.runtime.mcpTools() });
      }

      if (method === "POST" && path === "/api/tools/refresh") {
        const body = await readJsonBody<{ forceAdapter?: boolean }>(req);
        await deps.runtime.refreshActions({ forceAdapter: body.forceAdapter });
        return sendJson(res, 200, { tools: deps.runtime.mcpTools() });
      }

      if (method === "GET" && path === "/api/adapters") {
        return sendJson(res, 200, { adapters: deps.registry.list() });
      }

      if (method === "POST" && path === "/api/adapters/install" && deps.installer) {
        const body = await readJsonBody<{
          yamlContent?: string;
          url?: string;
          gitUrl?: string;
          ref?: string;
          adapterPath?: string;
          source?: "git" | "local" | "registry";
          pin?: boolean;
          expectedSha256?: string;
          publisher?: string;
          trustedPublisher?: boolean;
        }>(req);

        const opts = {
          source: body.source,
          pin: body.pin,
          trust: {
            sha256: body.expectedSha256,
            publisher: body.publisher,
            trustedPublisher: body.trustedPublisher,
          },
        };

        const result = body.url
          ? await deps.installer.installFromUrl(body.url, opts)
          : body.gitUrl
            ? await deps.installer.installFromGit(body.gitUrl, {
                ...opts,
                ref: body.ref,
                adapterPath: body.adapterPath,
              })
            : await deps.installer.installFromYaml(body.yamlContent ?? "", opts);

        return sendJson(res, 201, result);
      }

      const pinMatch = method === "POST" ? path.match(/^\/api\/adapters\/([^/]+)\/pin$/) : null;
      if (pinMatch) {
        const body = await readJsonBody<{ version: string }>(req);
        const pinned = deps.registry.pin(decodeURIComponent(pinMatch[1] ?? ""), body.version);
        return sendJson(res, 200, { adapter: pinned });
      }

      const delAdapterMatch = method === "DELETE" ? path.match(/^\/api\/adapters\/([^/]+)\/([^/]+)$/) : null;
      if (delAdapterMatch) {
        deps.registry.remove(
          decodeURIComponent(delAdapterMatch[1] ?? ""),
          decodeURIComponent(delAdapterMatch[2] ?? ""),
        );
        return sendJson(res, 200, { ok: true });
      }

      if (deps.studio) {
        if (method === "GET" && path === "/api/studio/recordings") {
          return sendJson(res, 200, { recordings: deps.studio.listRecordings() });
        }

        if (method === "POST" && path === "/api/studio/recordings") {
          const body = await readJsonBody<{ site: string; pageTitle?: string }>(req);
          return sendJson(res, 201, deps.studio.startRecording(body.site, body.pageTitle));
        }

        const recEventsMatch =
          method === "POST" ? path.match(/^\/api\/studio\/recordings\/([^/]+)\/events$/) : null;
        if (recEventsMatch) {
          const body = await readJsonBody<StudioEventInput>(req);
          return sendJson(
            res,
            200,
            { recording: deps.studio.recordEvent(recEventsMatch[1] ?? "", body) },
          );
        }

        const recGenMatch =
          method === "POST" ? path.match(/^\/api\/studio\/recordings\/([^/]+)\/generate$/) : null;
        if (recGenMatch) {
          const body = await readJsonBody<GenerateAdapterOptions>(req);
          return sendJson(res, 200, deps.studio.generate(recGenMatch[1] ?? "", body));
        }

        if (method === "POST" && path === "/api/studio/adapters/save") {
          const body = await readJsonBody<{
            adapterYaml: string;
            replayTestYaml?: string;
            testName?: string;
          }>(req);
          return sendJson(
            res,
            201,
            await deps.studio.saveAdapter(body.adapterYaml, body.replayTestYaml, body.testName),
          );
        }
      }

      if (method === "GET" && path === "/api/activity") {
        return sendJson(res, 200, { entries: deps.activityLog.all() });
      }

      if (method === "GET" && path === "/api/approvals") {
        return sendJson(res, 200, { approvals: deps.approvalQueue.list() });
      }

      const approveMatch = method === "POST" ? path.match(/^\/api\/approvals\/([^/]+)\/approve$/) : null;
      if (approveMatch) {
        const updated = deps.approvalQueue.approve(approveMatch[1] ?? "");
        return sendJson(res, 200, { approval: updated });
      }

      const denyMatch = method === "POST" ? path.match(/^\/api\/approvals\/([^/]+)\/deny$/) : null;
      if (denyMatch) {
        const updated = deps.approvalQueue.deny(denyMatch[1] ?? "");
        return sendJson(res, 200, { approval: updated });
      }

      if (deps.browserWorker) {
        if (method === "GET" && path === "/api/sessions") {
          return sendJson(res, 200, await deps.browserWorker.listSessions());
        }
        if (method === "POST" && path === "/api/sessions") {
          const body = await readJsonBody<{ site: string; allowedDomains: string[] }>(req);
          return sendJson(res, 201, await deps.browserWorker.createSession(body.site, body.allowedDomains));
        }
        const navMatch = method === "POST" ? path.match(/^\/api\/sessions\/([^/]+)\/navigate$/) : null;
        if (navMatch) {
          const body = await readJsonBody<{ url: string }>(req);
          return sendJson(res, 200, await deps.browserWorker.navigate(navMatch[1] ?? "", body.url));
        }
        const shotMatch = method === "POST" ? path.match(/^\/api\/sessions\/([^/]+)\/screenshot$/) : null;
        if (shotMatch) {
          const body = await readJsonBody<{ fullPage?: boolean }>(req);
          return sendJson(res, 200, await deps.browserWorker.screenshot(shotMatch[1] ?? "", body.fullPage));
        }
        const interactMatch = method === "POST" ? path.match(/^\/api\/sessions\/([^/]+)\/interact$/) : null;
        if (interactMatch) {
          const body = await readJsonBody<{
            type: "click" | "type" | "press";
            x?: number;
            y?: number;
            text?: string;
            key?: string;
          }>(req);
          return sendJson(res, 200, await deps.browserWorker.interact(interactMatch[1] ?? "", body));
        }
        const delMatch = method === "DELETE" ? path.match(/^\/api\/sessions\/([^/]+)$/) : null;
        if (delMatch) {
          return sendJson(res, 200, await deps.browserWorker.destroySession(delMatch[1] ?? ""));
        }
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
