# SemWebAct Phased Implementation Plan

## Milestone 1: End-to-End Runnable MVP

### Phase 1.0 — Fix `main` Baseline
- Fix hardcoded `/home/runner/work/SemWebAct/SemWebAct/...` paths in unit tests to resolve relative to `import.meta.url`.
- Require non-empty `url` on `navigate` steps in `packages/adapter-schema/src/schema.ts`.
- Fix secret redaction in `apps/studio/recorder/src/recorder.ts` to key off field identity (`semanticLabel`, `candidateLocators`) instead of typed value text.
- Fix WebMCP default risk/approval in `packages/webmcp/src/bridge.ts` (`risk: "sensitive"`, `approval: "required"`).
- Align `docker-compose.yml` Playwright image (`v1.63.0-jammy`) with `package-lock.json` (`1.63.0`).
- Verify `npm run lint`, `npm run build`, and `npm test` pass cleanly.

### Phase 1.1 — Browser Worker Step-Batch Execution
- Add `POST /sessions/:id/execute` to `apps/browser-worker/src/http/api-server.ts` and `BrowserWorkerApi`.
- Wire `PlaywrightBrowserRuntime` session pages to `PlaywrightAdapterDriver` + `AdapterExecutor`.
- Add `executeSteps` to `BrowserWorkerClient` in `apps/server`.

### Phase 1.2 — Adapter Schema v1: Structured Extraction & Per-Action Risk
- Extend `packages/adapter-schema` and `PlaywrightAdapterDriver.extract` to support declarative field mapping (`text`, `attr`, `href`) for list and object extraction.
- Support per-action `risk` and `approval` overrides in `adapterJsonSchema` and `SemWebActRuntime`.
- Add safe URL/parameter encoding for `{{variable}}` interpolation in `AdapterExecutor`.

### Phase 1.3 — Multi-Adapter Loading & MCP Server (`stdio` + Streamable HTTP)
- Add `@modelcontextprotocol/sdk` to `apps/server`.
- Load all YAML adapters from `adapters/` on startup into `AdapterRegistry` and `SemWebActRuntime`.
- Implement `apps/server/src/index.ts` exposing `SecureMcpGatewayService` over both `stdio` and Streamable HTTP.
- Update `docker-compose.yml` so `semwebact-server` runs the MCP + HTTP server.

### Phase 1.4 — Minimal HTTP Web UI (Interactive Login & Approvals)
- Serve a minimal Web UI from `apps/server` for:
  - Viewing active browser sessions, triggering screenshots, and forwarding click/fill events for interactive site login.
  - Viewing pending `approval: "required"` action requests and approving/denying them.

---

## Milestone 2: Live WebMCP Discovery & Adapter Test Runner
- Implement live `navigator.modelContext` tool discovery and invocation inside `apps/browser-worker` (`WebMcpRuntime`).
- Build a CLI/runner for `adapters/*/tests/*.yaml` semantic replay tests.
- Add real-world reference adapters (e.g. Wikipedia, GitHub public search).

---

## Milestone 3: Adapter Studio & Registry Ecosystem
- Full Adapter Studio recorder/editor UI for capturing interactions and generating validated YAML adapters.
- Git/registry adapter installation, version pinning, and publisher trust verification.
