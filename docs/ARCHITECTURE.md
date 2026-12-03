# SemWebAct Architecture

**Core Principle:** *Turn the Web into semantic actions.*

AI agents interact only with semantic capabilities (e.g. `example.search`, `github.search`) via MCP. Low-level browser automation (Playwright, CSS selectors, DOM snapshots, cookies, passwords) remains isolated inside `apps/browser-worker`.

## System Topology

```
AI Agent (MCP Client)
   │
   │ MCP (stdio or Streamable HTTP)
   ▼
apps/server (MCP Gateway + Security Policy + Registry + Minimal Web UI)
   │
   ├──► WebMCP Bridge (packages/webmcp) — preferred when available
   │
   └──► YAML Adapter Runtime (packages/adapter-runtime)
           │
           │ HTTP (POST /sessions/:id/execute)
           ▼
apps/browser-worker (Isolated Playwright + Chromium)
   │
   ▼
Target Website
```

## Key Architectural Decisions

1. **Dual MCP Transport:** `apps/server` supports both `stdio` (local CLI/desktop MCP) and Streamable HTTP (Docker / remote deployments) via `@modelcontextprotocol/sdk`.
2. **Step-Batch Worker Execution:** `apps/server` dispatches validated YAML step batches to `apps/browser-worker` via `POST /sessions/:id/execute`. Element handles (`LocatedElement`) stay inside the worker process and never cross the HTTP boundary.
3. **Declarative Adapter Schema v1:**
   - Supports structured list/object extraction (`text`, `attr`, `href`) so actions return typed records rather than flat string arrays.
   - Supports per-action `risk` (`read` | `write` | `sensitive` | `destructive`) and `approval` (`none` | `required`) overrides.
   - Rejects invalid adapters before execution via Ajv 2020 JSON Schema validation.
4. **Security & Trust Boundaries:**
   - Adapter YAML is treated as untrusted configuration (no arbitrary JS, no AI-supplied selectors).
   - Domain policy is enforced before navigation and after execution completes.
   - Unknown WebMCP tools default to `risk: "sensitive"` and `approval: "required"` unless explicitly annotated as read-only.
5. **Minimal Human-in-the-Loop Web UI:** `apps/server` serves a lightweight HTTP Web UI for interactive site login (live session screenshot + click/input forwarding) and pending action approval buttons.
6. **Multi-Adapter Loading:** On startup, `apps/server` loads YAML adapters from `adapters/` into `AdapterRegistry` and binds them in `SemWebActRuntime`.
