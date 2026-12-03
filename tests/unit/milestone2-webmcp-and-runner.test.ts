import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserDriver, LocatedElement } from "../../packages/adapter-runtime/src/types.js";
import {
  discoverAdapterTests,
  runAdapterTestFile,
  verifyAdapterTestExpectations,
} from "../../packages/adapter-runtime/src/test-runner.js";
import { PlaywrightWebMcpDriver, type WebMcpPageLike } from "../../apps/browser-worker/src/playwright/webmcp-driver.js";
import { BrowserWorkerApi, type BrowserRuntime } from "../../apps/browser-worker/src/executor/worker.js";
import { createBrowserWorkerHttpServer } from "../../apps/browser-worker/src/http/api-server.js";
import { loadAdaptersFromDirectory } from "../../apps/server/src/adapters/loader.js";
import { AdapterRegistry } from "../../apps/server/src/adapters/registry.js";
import { SemWebActRuntime } from "../../apps/server/src/mcp/semantic-runtime.js";
import { BrowserWorkerClient } from "../../apps/server/src/sessions/browser-worker-client.js";
import { RemoteBrowserWorkerBackend } from "../../apps/server/src/sessions/remote-backend.js";
import { RemoteWebMcpRuntime } from "../../apps/server/src/sessions/remote-webmcp-runtime.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const adaptersDir = join(__dirname, "../../adapters");

test("PlaywrightWebMcpDriver discovers and invokes navigator.modelContext tools", async () => {
  const fakePage: WebMcpPageLike = {
    async evaluate<R, Arg = unknown>(fn: (arg: Arg) => R | Promise<R>, arg?: Arg): Promise<R> {
      const prevNavigator = globalThis.navigator;
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {
          modelContext: {
            listTools: async () => [
              {
                name: "wikipedia.search",
                description: "Native Wikipedia search",
                inputSchema: { type: "object", properties: { query: { type: "string" } } },
                annotations: { readOnlyHint: true },
              },
              {
                name: "account.delete",
                description: "Delete account",
                inputSchema: { type: "object" },
              },
            ],
            executeTool: async (name: string, input: Record<string, unknown>) => ({
              executed: name,
              input,
            }),
          },
        },
      });
      try {
        return await fn(arg as Arg);
      } finally {
        Object.defineProperty(globalThis, "navigator", {
          configurable: true,
          value: prevNavigator,
        });
      }
    },
  };

  const driver = new PlaywrightWebMcpDriver(fakePage);
  const tools = await driver.discoverTools();
  assert.equal(tools.length, 2);
  assert.equal(tools[0]?.id, "wikipedia.search");
  assert.equal(tools[0]?.readOnlyHint, true);
  assert.equal(tools[1]?.id, "account.delete");
  assert.equal(tools[1]?.readOnlyHint, false);

  const result = await driver.invoke("wikipedia.search", { query: "WebMCP" });
  assert.equal(result.source, "webmcp");
  assert.deepEqual(result.data, { executed: "wikipedia.search", input: { query: "WebMCP" } });
});

test("RemoteWebMcpRuntime discovers and invokes tools over browser-worker HTTP API", async () => {
  const fakeRuntime: BrowserRuntime = {
    listSessions: () => [{ sessionId: "s-wiki", site: "wikipedia", allowedDomains: ["wikipedia.org"] }],
    createSession: async (site) => ({ sessionId: `s-${site}`, site }),
    destroySession: async () => {},
    navigate: async (_id, url) => ({ url }),
    screenshot: async () => Buffer.from("png"),
    execute: async () => ({ results: [{ title: "Adapter Fallback" }] }),
    discoverWebMcpTools: async () => [
      {
        id: "wikipedia.search",
        description: "Native Wiki search",
        inputSchema: { type: "object" },
        outputSchema: {},
        readOnlyHint: true,
      },
    ],
    invokeWebMcpTool: async (_sessionId, toolId, input) => ({
      actionId: toolId,
      source: "webmcp",
      data: { native: true, input },
    }),
  };

  const httpServer = createBrowserWorkerHttpServer(new BrowserWorkerApi(fakeRuntime));
  await new Promise<void>((resolve) => httpServer.server.listen(0, "127.0.0.1", () => resolve()));
  const address = httpServer.server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const client = new BrowserWorkerClient({ baseUrl });
    const loaded = loadAdaptersFromDirectory(adaptersDir, new AdapterRegistry());
    const backend = new RemoteBrowserWorkerBackend(client);
    const webMcp = new RemoteWebMcpRuntime(client);

    const runtime = new SemWebActRuntime(
      loaded.map((l) => l.adapter),
      backend,
      webMcp,
    );
    await runtime.refreshActions();

    const wikiSearch = runtime.getAction("wikipedia.search");
    assert.equal(wikiSearch?.source, "webmcp");
    assert.equal(wikiSearch?.risk, "read");

    const res = await runtime.invoke("wikipedia.search", { query: "RDF" });
    assert.equal(res.source, "webmcp");
    assert.deepEqual(res.data, { native: true, input: { query: "RDF" } });
  } finally {
    await httpServer.close();
  }
});

test("Adapter test runner discovers suites, validates reference adapters, and verifies expectations", async () => {
  const registry = new AdapterRegistry();
  const loaded = loadAdaptersFromDirectory(adaptersDir, registry);
  const ids = loaded.map((l) => l.adapter.id);
  assert.equal(ids.includes("example.search"), true);
  assert.equal(ids.includes("wikipedia"), true);
  assert.equal(ids.includes("github"), true);

  const suites = discoverAdapterTests(adaptersDir);
  assert.equal(suites.length >= 3, true);

  const exampleSuite = suites.find((s) => s.adapterFile.includes("example"));
  assert.ok(exampleSuite);

  const fakeDriver: BrowserDriver = {
    getCurrentUrl: async () => "https://example.com",
    navigate: async () => {},
    find: async (): Promise<LocatedElement> => ({ id: "el1" }),
    click: async () => {},
    fill: async () => {},
    press: async () => {},
    waitForElement: async () => {},
    extract: async () => ["Result 1"],
  };

  const passResult = await runAdapterTestFile(exampleSuite.testFile, fakeDriver, exampleSuite.adapterFile);
  assert.equal(passResult.passed, true);
  assert.equal(passResult.errors.length, 0);

  const failErrors = verifyAdapterTestExpectations(
    { results: [] },
    { results: { type: "list", min_items: 1, required_fields: ["title"] } },
  );
  assert.equal(failErrors.length, 1);
  assert.match(failErrors[0] ?? "", /at least 1 items/);
});
