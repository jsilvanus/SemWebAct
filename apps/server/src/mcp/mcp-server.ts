import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Capability, InvocationContext } from "../security/policy.js";
import type { SecureMcpGatewayService } from "./secure-gateway-service.js";
import type { SemWebActRuntime } from "./semantic-runtime.js";

export interface McpServerOptions {
  actorId?: string;
  capabilities?: Capability[];
}

export function createSemWebActMcpServer(
  gateway: SecureMcpGatewayService,
  runtime: SemWebActRuntime,
  options?: McpServerOptions,
): Server {
  const server = new Server(
    { name: "semwebact", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  const defaultActorId = options?.actorId ?? "mcp-client";
  const defaultCapabilities: Capability[] = options?.capabilities ?? [
    "READ",
    "WRITE",
    "SENSITIVE",
    "DESTRUCTIVE",
  ];

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = runtime.mcpTools();
    return {
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const rawArgs = (request.params.arguments ?? {}) as Record<string, unknown>;
    const approvalToken =
      typeof rawArgs._approvalToken === "string" ? rawArgs._approvalToken : undefined;
    const input = { ...rawArgs };
    delete input._approvalToken;

    const context: InvocationContext = {
      actorId: defaultActorId,
      capabilities: defaultCapabilities,
      approvalToken,
    };

    try {
      const result = await gateway.invoke(context, toolName, input);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result.data, null, 2),
          },
        ],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: message,
          },
        ],
      };
    }
  });

  return server;
}
