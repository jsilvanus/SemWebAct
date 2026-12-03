import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { AdapterExecutor } from "../../../../packages/adapter-runtime/src/executor.js";
import { validateAdapter } from "../../../../packages/adapter-schema/src/validate.js";
import type { SemanticActionResult } from "../../../../packages/semantic-actions/src/model.js";
import type { DiscoveredWebMcpTool } from "../../../../packages/webmcp/src/bridge.js";
import { PlaywrightAdapterDriver } from "./adapter-driver.js";
import { isAllowedOrigin } from "./domain-guard.js";
import { PlaywrightWebMcpDriver } from "./webmcp-driver.js";

export interface InteractEvent {
  type: "click" | "type" | "press";
  x?: number;
  y?: number;
  text?: string;
  key?: string;
}

interface SessionState {
  id: string;
  site: string;
  allowedDomains: string[];
  context: BrowserContext;
  page: Page;
}

export class PlaywrightBrowserRuntime {
  private browser: Browser | undefined;
  private readonly sessions = new Map<string, SessionState>();

  async start(): Promise<void> {
    if (!this.browser) {
      this.browser = await chromium.launch({ headless: true });
    }
  }

  async stop(): Promise<void> {
    for (const session of this.sessions.values()) {
      await session.context.close();
    }
    this.sessions.clear();
    await this.browser?.close();
    this.browser = undefined;
  }

  listSessions(): Array<{ sessionId: string; site: string; allowedDomains: string[] }> {
    return [...this.sessions.values()].map((s) => ({
      sessionId: s.id,
      site: s.site,
      allowedDomains: s.allowedDomains,
    }));
  }

  async createSession(site: string, allowedDomains: string[]): Promise<{ sessionId: string; site: string }> {
    await this.start();

    const context = await this.browser!.newContext();
    const page = await context.newPage();
    const sessionId = crypto.randomUUID();

    this.sessions.set(sessionId, {
      id: sessionId,
      site,
      allowedDomains,
      context,
      page,
    });

    return { sessionId, site };
  }

  async destroySession(sessionId: string): Promise<void> {
    const session = this.requireSession(sessionId);
    await session.context.close();
    this.sessions.delete(sessionId);
  }

  async navigate(sessionId: string, url: string): Promise<{ url: string }> {
    const session = this.requireSession(sessionId);
    this.assertAllowed(url, session.allowedDomains);

    await session.page.goto(url, { waitUntil: "domcontentloaded" });
    const currentUrl = session.page.url();
    this.assertAllowed(currentUrl, session.allowedDomains);

    return { url: currentUrl };
  }

  async screenshot(sessionId: string, fullPage?: boolean): Promise<Buffer> {
    const session = this.requireSession(sessionId);
    const bytes = await session.page.screenshot({ type: "png", fullPage: Boolean(fullPage) });
    return Buffer.from(bytes);
  }

  async execute(
    sessionId: string,
    rawAdapter: unknown,
    actionName: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const session = this.requireSession(sessionId);
    const adapter = validateAdapter(rawAdapter);

    for (const domain of adapter.site.domains) {
      const allowed = session.allowedDomains.some(
        (d) => domain === d || domain.endsWith(`.${d}`),
      );
      if (!allowed) {
        throw new Error(`Adapter domain ${domain} is not permitted in session ${sessionId}`);
      }
    }

    const driver = new PlaywrightAdapterDriver(session.page);
    const executor = new AdapterExecutor(adapter, driver);
    const output = await executor.execute(actionName, input);

    const currentUrl = session.page.url();
    if (currentUrl && currentUrl !== "about:blank") {
      this.assertAllowed(currentUrl, session.allowedDomains);
    }

    return output;
  }

  async interact(sessionId: string, event: InteractEvent): Promise<{ url: string }> {
    const session = this.requireSession(sessionId);

    if (event.type === "click") {
      if (typeof event.x !== "number" || typeof event.y !== "number") {
        throw new Error("click interaction requires numeric x and y coordinates");
      }
      await session.page.mouse.click(event.x, event.y);
    } else if (event.type === "type") {
      if (typeof event.text !== "string") {
        throw new Error("type interaction requires text");
      }
      await session.page.keyboard.type(event.text);
    } else if (event.type === "press") {
      if (typeof event.key !== "string" || !event.key) {
        throw new Error("press interaction requires key");
      }
      await session.page.keyboard.press(event.key);
    } else {
      throw new Error(`Unsupported interaction type: ${String((event as { type?: unknown }).type)}`);
    }

    const currentUrl = session.page.url();
    if (currentUrl && currentUrl !== "about:blank") {
      this.assertAllowed(currentUrl, session.allowedDomains);
    }

    return { url: currentUrl };
  }

  async discoverWebMcpTools(sessionId: string): Promise<DiscoveredWebMcpTool[]> {
    const session = this.requireSession(sessionId);
    const driver = new PlaywrightWebMcpDriver(session.page);
    return driver.discoverTools();
  }

  async invokeWebMcpTool(
    sessionId: string,
    toolId: string,
    input: Record<string, unknown>,
  ): Promise<SemanticActionResult> {
    const session = this.requireSession(sessionId);
    const driver = new PlaywrightWebMcpDriver(session.page);
    const result = await driver.invoke(toolId, input);

    const currentUrl = session.page.url();
    if (currentUrl && currentUrl !== "about:blank") {
      this.assertAllowed(currentUrl, session.allowedDomains);
    }

    return result;
  }

  private requireSession(sessionId: string): SessionState {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Unknown browser session: ${sessionId}`);
    }
    return session;
  }

  private assertAllowed(url: string, domains: string[]): void {
    if (!isAllowedOrigin(url, domains)) {
      throw new Error(`Navigation blocked by domain policy: ${url}`);
    }
  }
}
