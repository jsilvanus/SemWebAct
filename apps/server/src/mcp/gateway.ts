import type { SemanticAction } from "../../../../packages/semantic-actions/src/model.js";

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

function normalizeInputSchema(input: Record<string, unknown>): Record<string, unknown> {
  if (input.type === "object") {
    return input;
  }

  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const [key, value] of Object.entries(input)) {
    if (typeof value === "object" && value !== null) {
      const def = value as Record<string, unknown>;
      const propSchema: Record<string, unknown> = {
        type: typeof def.type === "string" ? def.type : "string",
      };
      if (typeof def.description === "string") {
        propSchema.description = def.description;
      }
      properties[key] = propSchema;
      if (def.required === true) {
        required.push(key);
      }
    }
  }

  return {
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

export function toMcpToolDescriptors(actions: SemanticAction[]): McpToolDescriptor[] {
  return actions.map((action) => ({
    name: action.id,
    description: action.description,
    inputSchema: normalizeInputSchema(action.inputSchema),
  }));
}
