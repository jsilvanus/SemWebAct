import type { AdapterDefinition } from "../../../../packages/adapter-schema/src/schema.js";
import type { SessionManager } from "../auth/session-manager.js";
import type { BrowserWorkerClient } from "./browser-worker-client.js";

export interface AdapterExecutionBackend {
  execute(
    adapter: AdapterDefinition,
    actionName: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
}

export class RemoteBrowserWorkerBackend implements AdapterExecutionBackend {
  private readonly siteSessions = new Map<string, string>();

  constructor(
    private readonly client: BrowserWorkerClient,
    private readonly sessions?: SessionManager,
  ) {}

  async execute(
    adapter: AdapterDefinition,
    actionName: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    let browserSessionId = this.siteSessions.get(adapter.id);

    if (!browserSessionId) {
      const created = await this.client.createSession(adapter.id, adapter.site.domains);
      browserSessionId = created.sessionId;
      this.siteSessions.set(adapter.id, browserSessionId);
      if (this.sessions) {
        this.sessions.create(adapter.id, browserSessionId);
      }
    }

    const result = await this.client.executeSteps(browserSessionId, adapter, actionName, input);
    return result.data;
  }

  getSessionIdForSite(siteId: string): string | undefined {
    return this.siteSessions.get(siteId);
  }

  setSessionIdForSite(siteId: string, browserSessionId: string): void {
    this.siteSessions.set(siteId, browserSessionId);
  }
}
