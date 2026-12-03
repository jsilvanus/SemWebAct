import { AdapterExecutor } from "../../../../packages/adapter-runtime/src/executor.js";
import { validateAdapter } from "../../../../packages/adapter-schema/src/validate.js";
import type { AdapterDefinition } from "../../../../packages/adapter-schema/src/schema.js";
import type { BrowserDriver } from "../../../../packages/adapter-runtime/src/types.js";
import type { SemanticAction, SemanticActionResult } from "../../../../packages/semantic-actions/src/model.js";
import { mapWebMcpToSemanticActions, chooseImplementationSource } from "../../../../packages/webmcp/src/bridge.js";
import type { WebMcpRuntime } from "../../../../packages/webmcp/src/runtime.js";
import type { AdapterExecutionBackend } from "../sessions/remote-backend.js";
import { toMcpToolDescriptors, type McpToolDescriptor } from "./gateway.js";

interface BoundAction {
  action: SemanticAction;
  source: "webmcp" | "adapter";
  adapter?: AdapterDefinition;
  adapterActionName?: string;
}

function isExecutionBackend(value: BrowserDriver | AdapterExecutionBackend): value is AdapterExecutionBackend {
  return "execute" in value && !("find" in value);
}

export class SemWebActRuntime {
  private readonly rawAdapters: unknown[];
  private readonly backend: AdapterExecutionBackend;
  private readonly boundActions = new Map<string, BoundAction>();

  constructor(
    rawAdapters: unknown | unknown[],
    driverOrBackend: BrowserDriver | AdapterExecutionBackend,
    private readonly webMcpRuntime?: WebMcpRuntime,
  ) {
    this.rawAdapters = Array.isArray(rawAdapters) ? rawAdapters : [rawAdapters];
    this.backend = isExecutionBackend(driverOrBackend)
      ? driverOrBackend
      : {
          execute: (adapter, actionName, input) =>
            new AdapterExecutor(adapter, driverOrBackend).execute(actionName, input),
        };
  }

  addAdapter(rawAdapter: unknown): AdapterDefinition {
    const validated = validateAdapter(rawAdapter);
    const idx = this.rawAdapters.findIndex((existing) => {
      try {
        return validateAdapter(existing).id === validated.id;
      } catch {
        return false;
      }
    });
    if (idx >= 0) {
      this.rawAdapters[idx] = validated;
    } else {
      this.rawAdapters.push(validated);
    }
    return validated;
  }

  async refreshActions(options?: { forceAdapter?: boolean }): Promise<SemanticAction[]> {
    const validatedAdapters = this.rawAdapters.map((raw) => validateAdapter(raw));
    const adapterEntries: Array<{
      action: SemanticAction;
      adapter: AdapterDefinition;
      actionName: string;
    }> = [];

    for (const adapter of validatedAdapters) {
      for (const [actionName, definition] of Object.entries(adapter.actions)) {
        const id = this.semanticIdForAdapterAction(adapter.id, actionName);
        adapterEntries.push({
          adapter,
          actionName,
          action: {
            id,
            description: definition.description,
            inputSchema: definition.input,
            outputSchema: definition.output ?? {},
            source: "adapter",
            risk: definition.risk ?? adapter.risk ?? "read",
            approval: definition.approval ?? adapter.approval ?? "none",
          },
        });
      }
    }

    const discoveredWebMcp = this.webMcpRuntime ? await this.webMcpRuntime.discoverTools() : [];
    const webMcpActions = mapWebMcpToSemanticActions(discoveredWebMcp);

    this.boundActions.clear();

    const allIds = new Set([
      ...adapterEntries.map((entry) => entry.action.id),
      ...webMcpActions.map((a) => a.id),
    ]);

    for (const id of allIds) {
      const adapterEntry = adapterEntries.find((entry) => entry.action.id === id);
      const webMcpAction = webMcpActions.find((action) => action.id === id);

      const source = chooseImplementationSource({
        hasWebMcp: Boolean(webMcpAction),
        hasAdapter: Boolean(adapterEntry),
        forceAdapter: options?.forceAdapter,
      });

      if (source === "webmcp" && webMcpAction) {
        this.boundActions.set(id, { action: webMcpAction, source: "webmcp" });
      } else if (source === "adapter" && adapterEntry) {
        this.boundActions.set(id, {
          action: adapterEntry.action,
          source: "adapter",
          adapter: adapterEntry.adapter,
          adapterActionName: adapterEntry.actionName,
        });
      }
    }

    return [...this.boundActions.values()].map((entry) => entry.action);
  }

  mcpTools(): McpToolDescriptor[] {
    return toMcpToolDescriptors([...this.boundActions.values()].map((entry) => entry.action));
  }

  getAction(actionId: string): SemanticAction | undefined {
    return this.boundActions.get(actionId)?.action;
  }

  async invoke(actionId: string, input: Record<string, unknown>): Promise<SemanticActionResult> {
    const bound = this.boundActions.get(actionId);
    if (!bound) {
      throw new Error(`Unknown semantic action: ${actionId}`);
    }

    if (bound.source === "webmcp") {
      if (!this.webMcpRuntime) {
        throw new Error("WebMCP runtime is not configured");
      }
      return this.webMcpRuntime.invoke(actionId, input);
    }

    if (!bound.adapter || !bound.adapterActionName) {
      throw new Error(`Missing adapter action binding for ${actionId}`);
    }

    const data = await this.backend.execute(bound.adapter, bound.adapterActionName, input);
    return {
      actionId,
      source: "adapter",
      data,
    };
  }

  private semanticIdForAdapterAction(adapterId: string, actionName: string): string {
    const last = adapterId.split(".").at(-1);
    if (last === actionName) {
      return adapterId;
    }
    return `${adapterId}.${actionName}`;
  }
}
