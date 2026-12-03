import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { AdapterInstaller } from "./adapters/installer.js";
import { loadAdaptersFromDirectory } from "./adapters/loader.js";
import { AdapterRegistry } from "./adapters/registry.js";
import { SessionManager } from "./auth/session-manager.js";
import { McpGatewayService } from "./mcp/gateway-service.js";
import { createSemWebActMcpServer } from "./mcp/mcp-server.js";
import { SecureMcpGatewayService } from "./mcp/secure-gateway-service.js";
import { SemWebActRuntime } from "./mcp/semantic-runtime.js";
import { ActionAuthorization, ApprovalStore, PendingApprovalQueue } from "./security/policy.js";
import { ActivityLog } from "./sessions/activity-log.js";
import { BrowserWorkerClient } from "./sessions/browser-worker-client.js";
import { RemoteBrowserWorkerBackend } from "./sessions/remote-backend.js";
import { RemoteWebMcpRuntime } from "./sessions/remote-webmcp-runtime.js";
import { StudioService } from "./studio/studio-service.js";
import { createSemWebActHttpServer } from "./web/http-server.js";

async function main(): Promise<void> {
  const adaptersDir = process.env.SEMWEBACT_ADAPTERS_DIR ?? "./adapters";
  const browserWorkerUrl = process.env.BROWSER_WORKER_URL ?? "http://127.0.0.1:3800";
  const browserWorkerApiKey = process.env.BROWSER_WORKER_API_KEY;
  const transportMode = process.argv.includes("--stdio")
    ? "stdio"
    : (process.env.MCP_TRANSPORT ?? "http");

  const registry = new AdapterRegistry();
  const loaded = loadAdaptersFromDirectory(adaptersDir, registry);

  const client = new BrowserWorkerClient({
    baseUrl: browserWorkerUrl,
    apiKey: browserWorkerApiKey,
  });
  const sessions = new SessionManager();
  const backend = new RemoteBrowserWorkerBackend(client, sessions);
  const webMcpRuntime = new RemoteWebMcpRuntime(client);

  const runtime = new SemWebActRuntime(
    loaded.map((entry) => entry.adapter),
    backend,
    webMcpRuntime,
  );
  await runtime.refreshActions();

  const installer = new AdapterInstaller(registry, async (adapter) => {
    runtime.addAdapter(adapter);
    await runtime.refreshActions();
  });
  const studio = new StudioService(installer, adaptersDir);

  const gateway = new McpGatewayService(runtime);
  const authz = new ActionAuthorization(new ApprovalStore());
  const approvalQueue = new PendingApprovalQueue(authz);
  const activityLog = new ActivityLog();
  const secureGateway = new SecureMcpGatewayService(
    runtime,
    gateway,
    authz,
    activityLog,
    approvalQueue,
  );

  if (transportMode === "stdio") {
    const mcpServer = createSemWebActMcpServer(secureGateway, runtime);
    const transport = new StdioServerTransport();
    await mcpServer.connect(transport);
    return;
  }

  const port = Number(process.env.PORT ?? 3000);
  const { server } = createSemWebActHttpServer({
    runtime,
    gateway: secureGateway,
    registry,
    activityLog,
    approvalQueue,
    browserWorker: client,
    installer,
    studio,
  });

  server.listen(port, "0.0.0.0", () => {
    console.log(`semwebact-server listening on ${port} (adapters: ${loaded.length})`);
  });
}

main().catch((error) => {
  console.error("Failed to start semwebact-server:", error);
  process.exit(1);
});
