import type { InteractEvent } from "../playwright/browser-runtime.js";

export interface CreateSessionRequest {
  site: string;
  allowedDomains: string[];
}

export interface CreateSessionResponse {
  sessionId: string;
  site: string;
}

export interface SessionSummary {
  sessionId: string;
  site: string;
  allowedDomains: string[];
}

export interface NavigateRequest {
  sessionId: string;
  url: string;
}

export interface ScreenshotRequest {
  sessionId: string;
  fullPage?: boolean;
}

export interface ScreenshotResponse {
  contentType: "image/png";
  dataBase64: string;
}

export interface ExecuteStepsRequest {
  sessionId: string;
  adapter: unknown;
  action: string;
  input: Record<string, unknown>;
}

export interface ExecuteStepsResponse {
  data: Record<string, unknown>;
}

export interface InteractRequest extends InteractEvent {
  sessionId: string;
}

export interface BrowserRuntime {
  listSessions?(): SessionSummary[];
  createSession(site: string, allowedDomains: string[]): Promise<{ sessionId: string; site: string }>;
  destroySession(sessionId: string): Promise<void>;
  navigate(sessionId: string, url: string): Promise<{ url: string }>;
  screenshot(sessionId: string, fullPage?: boolean): Promise<Buffer>;
  execute(
    sessionId: string,
    adapter: unknown,
    action: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  interact?(sessionId: string, event: InteractEvent): Promise<{ url: string }>;
  discoverWebMcpTools?(sessionId: string): Promise<import("../../../../packages/webmcp/src/bridge.js").DiscoveredWebMcpTool[]>;
  invokeWebMcpTool?(
    sessionId: string,
    toolId: string,
    input: Record<string, unknown>,
  ): Promise<import("../../../../packages/semantic-actions/src/model.js").SemanticActionResult>;
}

export class BrowserWorkerApi {
  constructor(private readonly runtime: BrowserRuntime) {}

  listSessions(): SessionSummary[] {
    return this.runtime.listSessions ? this.runtime.listSessions() : [];
  }

  async createSession(request: CreateSessionRequest): Promise<CreateSessionResponse> {
    if (!request.site) {
      throw new Error("site is required");
    }
    if (!request.allowedDomains.length) {
      throw new Error("allowedDomains must not be empty");
    }

    return this.runtime.createSession(request.site, request.allowedDomains);
  }

  async destroySession(sessionId: string): Promise<void> {
    await this.runtime.destroySession(sessionId);
  }

  async navigate(request: NavigateRequest): Promise<{ url: string }> {
    return this.runtime.navigate(request.sessionId, request.url);
  }

  async screenshot(request: ScreenshotRequest): Promise<ScreenshotResponse> {
    const buffer = await this.runtime.screenshot(request.sessionId, request.fullPage);
    return {
      contentType: "image/png",
      dataBase64: buffer.toString("base64"),
    };
  }

  async executeSteps(request: ExecuteStepsRequest): Promise<ExecuteStepsResponse> {
    if (!request.action) {
      throw new Error("action is required");
    }
    const data = await this.runtime.execute(
      request.sessionId,
      request.adapter,
      request.action,
      request.input ?? {},
    );
    return { data };
  }

  async interact(request: InteractRequest): Promise<{ url: string }> {
    if (!this.runtime.interact) {
      throw new Error("Interactive input is not supported by this browser runtime");
    }
    const { sessionId, ...event } = request;
    return this.runtime.interact(sessionId, event);
  }

  async discoverWebMcpTools(sessionId: string) {
    if (!this.runtime.discoverWebMcpTools) {
      return [];
    }
    return this.runtime.discoverWebMcpTools(sessionId);
  }

  async invokeWebMcpTool(sessionId: string, toolId: string, input: Record<string, unknown>) {
    if (!this.runtime.invokeWebMcpTool) {
      throw new Error("WebMCP invocation is not supported by this browser runtime");
    }
    if (!toolId) {
      throw new Error("toolId is required");
    }
    return this.runtime.invokeWebMcpTool(sessionId, toolId, input ?? {});
  }
}
