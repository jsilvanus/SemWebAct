import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserDriver, LocatedElement } from "../../packages/adapter-runtime/src/types.js";
import { AdapterInstaller } from "../../apps/server/src/adapters/installer.js";
import { AdapterRegistry } from "../../apps/server/src/adapters/registry.js";
import {
  computeAdapterSha256,
  signAdapterHmac,
  verifyAdapterTrust,
} from "../../apps/server/src/adapters/trust.js";
import { McpGatewayService } from "../../apps/server/src/mcp/gateway-service.js";
import { SecureMcpGatewayService } from "../../apps/server/src/mcp/secure-gateway-service.js";
import { SemWebActRuntime } from "../../apps/server/src/mcp/semantic-runtime.js";
import {
  ActionAuthorization,
  ApprovalStore,
  PendingApprovalQueue,
} from "../../apps/server/src/security/policy.js";
import { ActivityLog } from "../../apps/server/src/sessions/activity-log.js";
import { StudioService } from "../../apps/server/src/studio/studio-service.js";
import { createSemWebActHttpServer } from "../../apps/server/src/web/http-server.js";

const sampleYamlV1 = `id: demo.search
name: Demo Search
version: 1.0.0
site:
  domains:
    - example.com
objects:
  search_box:
    locator:
      strategies:
        - label: Search
actions:
  search:
    description: Search demo
    input: {}
    steps:
      - find: search_box
      - fill:
          value: "hi"
`;

const sampleYamlV2 = sampleYamlV1.replace("version: 1.0.0", "version: 2.0.0");

test("trust verification enforces SHA-256, HMAC signature, and trusted publishers", () => {
  const sha = computeAdapterSha256(sampleYamlV1);
  const sig = signAdapterHmac(sampleYamlV1, "top-secret");

  const ok = verifyAdapterTrust(
    sampleYamlV1,
    { sha256: sha, signature: sig, publisher: "semwebact-community" },
    {
      hmacSecret: "top-secret",
      trustedPublishers: ["semwebact-community"],
      requireTrustedPublisher: true,
    },
  );
  assert.equal(ok.verified, true);
  assert.equal(ok.trustedPublisher, true);

  const badSha = verifyAdapterTrust(sampleYamlV1, { sha256: "0000" });
  assert.equal(badSha.verified, false);
  assert.match(badSha.reason ?? "", /SHA-256 mismatch/);

  const untrusted = verifyAdapterTrust(
    sampleYamlV1,
    { publisher: "random" },
    { trustedPublishers: ["semwebact-community"], requireTrustedPublisher: true },
  );
  assert.equal(untrusted.verified, false);
  assert.match(untrusted.reason ?? "", /Untrusted publisher/);
});

test("registry version pinning and AdapterInstaller URL install work end-to-end", async () => {
  const registry = new AdapterRegistry();
  const installer = new AdapterInstaller(registry);

  await installer.installFromYaml(sampleYamlV1, { source: "registry", pin: true });
  await installer.installFromYaml(sampleYamlV2, { source: "registry" });

  assert.equal(registry.resolveLatest("demo.search")?.version, "2.0.0");
  assert.equal(registry.resolveActive("demo.search")?.version, "1.0.0");

  registry.pin("demo.search", "2.0.0");
  assert.equal(registry.resolveActive("demo.search")?.version, "2.0.0");

  const yamlServer = createServer((_req, res) => {
    res.setHeader("content-type", "text/yaml");
    res.end(sampleYamlV1.replace("demo.search", "remote.search"));
  });
  await new Promise<void>((resolve) => yamlServer.listen(0, "127.0.0.1", () => resolve()));
  const addr = yamlServer.address();
  assert.ok(addr && typeof addr === "object");

  try {
    const res = await installer.installFromUrl(`http://127.0.0.1:${addr.port}/adapter.yaml`, {
      trust: { publisher: "verified-org", trustedPublisher: true },
    });
    assert.equal(res.adapter.id, "remote.search");
    assert.equal(res.trustedPublisher, true);
  } finally {
    await new Promise<void>((resolve) => yamlServer.close(() => resolve()));
  }
});

test("StudioService and HTTP API record, generate valid YAML, save, and hot-reload tools", async () => {
  const tempAdaptersDir = mkdtempSync(join(tmpdir(), "semwebact-studio-"));

  try {
    const fakeDriver: BrowserDriver = {
      getCurrentUrl: async () => "https://example.com",
      navigate: async () => {},
      find: async (): Promise<LocatedElement> => ({ id: "el1" }),
      click: async () => {},
      fill: async () => {},
      press: async () => {},
      waitForElement: async () => {},
      extract: async () => [],
    };

    const registry = new AdapterRegistry();
    const runtime = new SemWebActRuntime([], fakeDriver);
    await runtime.refreshActions();

    const installer = new AdapterInstaller(registry, async (adapter) => {
      runtime.addAdapter(adapter);
      await runtime.refreshActions();
    });
    const studio = new StudioService(installer, tempAdaptersDir);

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

    const httpServer = createSemWebActHttpServer({
      runtime,
      gateway: secureGateway,
      registry,
      activityLog,
      approvalQueue,
      installer,
      studio,
    });

    await new Promise<void>((resolve) => httpServer.server.listen(0, "127.0.0.1", () => resolve()));
    const addr = httpServer.server.address();
    assert.ok(addr && typeof addr === "object");
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const recRes = await fetch(`${base}/api/studio/recordings`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ site: "example.com" }),
      });
      assert.equal(recRes.status, 201);
      const rec = (await recRes.json()) as { id: string };

      await fetch(`${base}/api/studio/recordings/${rec.id}/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "fill",
          url: "https://example.com",
          semanticLabel: "search_box",
          candidateLocators: ["label:Search"],
          value: "hello",
        }),
      });

      await fetch(`${base}/api/studio/recordings/${rec.id}/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "press",
          url: "https://example.com",
          semanticLabel: "search_box",
          value: "Enter",
        }),
      });

      const genRes = await fetch(`${base}/api/studio/recordings/${rec.id}/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "studio.example",
          name: "Studio Example",
          domains: ["example.com"],
          actionName: "search",
        }),
      });
      assert.equal(genRes.status, 200);
      const gen = (await genRes.json()) as { valid: boolean; adapterYaml: string; replayTestYaml: string };
      assert.equal(gen.valid, true);

      const saveRes = await fetch(`${base}/api/studio/adapters/save`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          adapterYaml: gen.adapterYaml,
          replayTestYaml: gen.replayTestYaml,
          testName: "search",
        }),
      });
      assert.equal(saveRes.status, 201);
      const saved = (await saveRes.json()) as { id: string; filePath: string };
      assert.equal(saved.id, "studio.example");
      assert.match(readFileSync(saved.filePath, "utf8"), /id: studio\.example/);

      const toolsRes = await fetch(`${base}/api/tools`);
      const toolsJson = (await toolsRes.json()) as { tools: Array<{ name: string }> };
      assert.equal(toolsJson.tools.some((t) => t.name === "studio.example.search"), true);
    } finally {
      await httpServer.close();
    }
  } finally {
    rmSync(tempAdaptersDir, { recursive: true, force: true });
  }
});
