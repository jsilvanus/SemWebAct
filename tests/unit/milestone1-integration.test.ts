import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateAdapter } from "../../packages/adapter-schema/src/validate.js";
import { AdapterExecutor } from "../../packages/adapter-runtime/src/executor.js";
import type { BrowserDriver, LocatedElement } from "../../packages/adapter-runtime/src/types.js";
import { mapWebMcpToSemanticActions } from "../../packages/webmcp/src/bridge.js";
import { PlaywrightAdapterDriver } from "../../apps/browser-worker/src/playwright/adapter-driver.js";
import { DeterministicRecorder } from "../../apps/studio/recorder/src/recorder.js";
import { loadAdaptersFromDirectory } from "../../apps/server/src/adapters/loader.js";
import { AdapterRegistry } from "../../apps/server/src/adapters/registry.js";
import { McpGatewayService } from "../../apps/server/src/mcp/gateway-service.js";
import { SecureMcpGatewayService } from "../../apps/server/src/mcp/secure-gateway-service.js";
import { SemWebActRuntime } from "../../apps/server/src/mcp/semantic-runtime.js";
import {
  ActionAuthorization,
  ApprovalStore,
  PendingApprovalQueue,
} from "../../apps/server/src/security/policy.js";
import { ActivityLog } from "../../apps/server/src/sessions/activity-log.js";
import { createSemWebActHttpServer } from "../../apps/server/src/web/http-server.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const adaptersDir = join(__dirname, "../../adapters");

test("Phase 1.0 regressions: navigate.url required, field-identity redaction, WebMCP defaults", () => {
  assert.throws(
    () =>
      validateAdapter({
        id: "bad.nav",
        name: "Bad Nav",
        version: "1.0.0",
        site: { domains: ["example.com"] },
        objects: { box: { locator: { strategies: [{ css: "#box" }] } } },
        actions: {
          go: {
            description: "Go",
            input: {},
            steps: [{ navigate: {} }],
          },
        },
      }),
    /validation failed/i,
  );

  const recorder = new DeterministicRecorder();
  recorder.recordFill("https://example.com/login", ["label:Password"], "hunter2", "user_secret_field");
  const pkg = recorder.export("example.com", "Login");
  assert.equal(pkg.interactions[0]?.value, "[REDACTED]");

  const actions = mapWebMcpToSemanticActions([
    { id: "site.delete", description: "Delete item", inputSchema: {}, outputSchema: {} },
    { id: "site.list", description: "List items", inputSchema: {}, outputSchema: {}, readOnlyHint: true },
  ]);
  assert.equal(actions[0]?.risk, "sensitive");
  assert.equal(actions[0]?.approval, "required");
  assert.equal(actions[1]?.risk, "read");
  assert.equal(actions[1]?.approval, "none");
});

test("Phase 1.2: structured list extraction, per-action risk, and URL encoding", async () => {
  const item1 = {
    click: async () => {},
    fill: async () => {},
    waitFor: async () => {},
    allTextContents: async () => [],
    locator: (sel: string) => ({
      click: async () => {},
      fill: async () => {},
      waitFor: async () => {},
      allTextContents: async () => [sel === "h2" ? "First Title" : ""],
      textContent: async () => (sel === "h2" ? "First Title" : null),
      getAttribute: async (attr: string) => (sel === "a" && attr === "href" ? "/item/1" : null),
    }),
  };

  const page = {
    url: () => "https://example.com/search?q=a%20b",
    goto: async () => {},
    getByRole: () => ({
      click: async () => {},
      fill: async () => {},
      waitFor: async () => {},
      allTextContents: async () => [],
      all: async () => [item1],
    }),
    getByLabel: () => item1,
    getByPlaceholder: () => item1,
    getByText: () => item1,
    locator: () => item1,
    keyboard: { press: async () => {} },
  };

  const driver = new PlaywrightAdapterDriver(page);
  const adapter = validateAdapter({
    id: "example.structured",
    name: "Structured",
    version: "1.0.0",
    site: { domains: ["example.com"] },
    objects: {
      results: { locator: { strategies: [{ role: { role: "listitem" } }] } },
    },
    actions: {
      search: {
        description: "Search",
        risk: "write",
        approval: "required",
        input: { query: { type: "string", required: true } },
        steps: [
          { navigate: { url: "https://example.com/search?q={{query}}" } },
          {
            extract: {
              object: "results",
              as: "items",
              mode: "list",
              fields: {
                title: { css: "h2" },
                url: { css: "a", type: "href" },
              },
            },
          },
        ],
      },
    },
  });

  const out = await new AdapterExecutor(adapter, driver).execute("search", { query: "hello world" });
  assert.deepEqual(out.items, [{ title: "First Title", url: "/item/1" }]);

  const runtime = new SemWebActRuntime(adapter, driver);
  await runtime.refreshActions();
  const action = runtime.getAction("example.structured.search");
  assert.equal(action?.risk, "write");
  assert.equal(action?.approval, "required");
});

test("Phase 1.3 & 1.4: directory loader, HTTP /mcp Streamable HTTP, Web UI, and approval queue", async () => {
  const registry = new AdapterRegistry();
  const loaded = loadAdaptersFromDirectory(adaptersDir, registry);
  assert.equal(loaded.length >= 1, true);
  assert.equal(registry.resolveLatest("example.search")?.version, "1.0.0");

  const fakeDriver: BrowserDriver = {
    getCurrentUrl: async () => "https://example.com",
    navigate: async () => {},
    find: async (): Promise<LocatedElement> => ({ id: "el1" }),
    click: async () => {},
    fill: async () => {},
    press: async () => {},
    waitForElement: async () => {},
    extract: async () => [{ name: "Example Result" }],
  };

  const runtime = new SemWebActRuntime(
    loaded.map((l) => l.adapter),
    fakeDriver,
  );
  await runtime.refreshActions();

  const gateway = new McpGatewayService(runtime);
  const authz = new ActionAuthorization(new ApprovalStore());
  const approvalQueue = new PendingApprovalQueue(authz);
  const activityLog = new ActivityLog();
  const secureGateway = new SecureMcpGatewayService(runtime, gateway, authz, activityLog, approvalQueue);

  const httpServer = createSemWebActHttpServer({
    runtime,
    gateway: secureGateway,
    registry,
    activityLog,
    approvalQueue,
  });

  await new Promise<void>((resolve) => httpServer.server.listen(0, "127.0.0.1", () => resolve()));
  const address = httpServer.server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;

  const uiRes = await fetch(`${base}/`);
  assert.equal(uiRes.status, 200);
  const uiText = await uiRes.text();
  assert.match(uiText, /SemWebAct Console/);

  const toolsApi = await fetch(`${base}/api/tools`);
  const toolsJson = (await toolsApi.json()) as { tools: Array<{ name: string }> };
  assert.equal(toolsJson.tools.some((t) => t.name === "example.search"), true);

  const mcpListRes = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    }),
  });
  assert.equal(mcpListRes.status, 200);
  const mcpListText = await mcpListRes.text();
  assert.match(mcpListText, /example\.search/);

  const mcpCallRes = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "example.search", arguments: { query: "test" } },
    }),
  });
  assert.equal(mcpCallRes.status, 200);
  const mcpCallText = await mcpCallRes.text();
  assert.match(mcpCallText, /Example Result/);

  await httpServer.close();
});
