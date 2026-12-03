import type { SemanticActionResult } from "../../../../packages/semantic-actions/src/model.js";
import type { DiscoveredWebMcpTool } from "../../../../packages/webmcp/src/bridge.js";

export interface WebMcpPageLike {
  evaluate<R, Arg = unknown>(pageFunction: (arg: Arg) => R | Promise<R>, arg?: Arg): Promise<R>;
}

interface RawWebMcpTool {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  inputSchema?: unknown;
  outputSchema?: unknown;
  readOnlyHint?: unknown;
  annotations?: { readOnlyHint?: unknown };
}

export class PlaywrightWebMcpDriver {
  constructor(private readonly page: WebMcpPageLike) {}

  async discoverTools(): Promise<DiscoveredWebMcpTool[]> {
    const rawTools = await this.page.evaluate(async () => {
      const nav = navigator as unknown as {
        modelContext?: {
          listTools?: () => Promise<unknown> | unknown;
          getTools?: () => Promise<unknown> | unknown;
          tools?: unknown;
        };
      };
      const ctx = nav.modelContext;
      if (!ctx) {
        return [];
      }
      if (typeof ctx.listTools === "function") {
        const res = await ctx.listTools();
        return Array.isArray(res) ? res : [];
      }
      if (typeof ctx.getTools === "function") {
        const res = await ctx.getTools();
        return Array.isArray(res) ? res : [];
      }
      if (Array.isArray(ctx.tools)) {
        return ctx.tools;
      }
      return [];
    });

    if (!Array.isArray(rawTools)) {
      return [];
    }

    return rawTools
      .filter((entry): entry is RawWebMcpTool => typeof entry === "object" && entry !== null)
      .map((entry): DiscoveredWebMcpTool | null => {
        const id =
          typeof entry.id === "string" && entry.id
            ? entry.id
            : typeof entry.name === "string" && entry.name
              ? entry.name
              : "";
        if (!id) {
          return null;
        }
        const readOnlyHint =
          entry.readOnlyHint === true || entry.annotations?.readOnlyHint === true;

        return {
          id,
          description: typeof entry.description === "string" ? entry.description : `WebMCP tool ${id}`,
          inputSchema:
            typeof entry.inputSchema === "object" && entry.inputSchema !== null
              ? (entry.inputSchema as Record<string, unknown>)
              : { type: "object", properties: {} },
          outputSchema:
            typeof entry.outputSchema === "object" && entry.outputSchema !== null
              ? (entry.outputSchema as Record<string, unknown>)
              : {},
          readOnlyHint,
        };
      })
      .filter((tool): tool is DiscoveredWebMcpTool => tool !== null);
  }

  async invoke(toolId: string, input: Record<string, unknown>): Promise<SemanticActionResult> {
    const data = await this.page.evaluate(
      async (payload: { toolId: string; input: Record<string, unknown> }) => {
        const nav = navigator as unknown as {
          modelContext?: {
            executeTool?: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown;
            callTool?: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown;
            invoke?: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown;
            tools?: Array<{
              id?: string;
              name?: string;
              execute?: (args: Record<string, unknown>) => Promise<unknown> | unknown;
            }>;
          };
        };
        const ctx = nav.modelContext;
        if (!ctx) {
          throw new Error("navigator.modelContext is not available on the current page");
        }
        if (typeof ctx.executeTool === "function") {
          return await ctx.executeTool(payload.toolId, payload.input);
        }
        if (typeof ctx.callTool === "function") {
          return await ctx.callTool(payload.toolId, payload.input);
        }
        if (typeof ctx.invoke === "function") {
          return await ctx.invoke(payload.toolId, payload.input);
        }
        if (Array.isArray(ctx.tools)) {
          const match = ctx.tools.find(
            (t) => t.id === payload.toolId || t.name === payload.toolId,
          );
          if (match && typeof match.execute === "function") {
            return await match.execute(payload.input);
          }
        }
        throw new Error(`WebMCP tool invocation is not supported for ${payload.toolId}`);
      },
      { toolId, input },
    );

    return {
      actionId: toolId,
      source: "webmcp",
      data,
    };
  }
}
