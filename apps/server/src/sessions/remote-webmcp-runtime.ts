import type { SemanticActionResult } from "../../../../packages/semantic-actions/src/model.js";
import type { DiscoveredWebMcpTool } from "../../../../packages/webmcp/src/bridge.js";
import type { WebMcpRuntime } from "../../../../packages/webmcp/src/runtime.js";
import type { BrowserWorkerClient } from "./browser-worker-client.js";

export class RemoteWebMcpRuntime implements WebMcpRuntime {
  private readonly toolSessionMap = new Map<string, string>();

  constructor(private readonly client: BrowserWorkerClient) {}

  async discoverTools(): Promise<DiscoveredWebMcpTool[]> {
    let sessions: Array<{ sessionId: string; site: string; allowedDomains: string[] }> = [];
    try {
      const res = await this.client.listSessions();
      sessions = res.sessions;
    } catch {
      return [];
    }

    const discovered: DiscoveredWebMcpTool[] = [];
    this.toolSessionMap.clear();

    for (const session of sessions) {
      try {
        const res = await this.client.discoverWebMcp(session.sessionId);
        for (const tool of res.tools) {
          if (!this.toolSessionMap.has(tool.id)) {
            this.toolSessionMap.set(tool.id, session.sessionId);
            discovered.push(tool);
          }
        }
      } catch {
        // Ignore individual session discovery failures
      }
    }

    return discovered;
  }

  async invoke(toolId: string, input: Record<string, unknown>): Promise<SemanticActionResult> {
    const sessionId = this.toolSessionMap.get(toolId);
    if (!sessionId) {
      throw new Error(`No active browser session found for WebMCP tool ${toolId}`);
    }
    return this.client.invokeWebMcp(sessionId, toolId, input);
  }
}
