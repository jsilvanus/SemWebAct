import type { SemanticActionResult } from "../../../../packages/semantic-actions/src/model.js";
import { ActivityLog } from "../sessions/activity-log.js";
import { ActionAuthorization, PendingApprovalQueue, type InvocationContext } from "../security/policy.js";
import { McpGatewayService } from "./gateway-service.js";
import { SemWebActRuntime } from "./semantic-runtime.js";

export class SecureMcpGatewayService {
  constructor(
    private readonly runtime: SemWebActRuntime,
    private readonly gateway: McpGatewayService,
    private readonly authorization: ActionAuthorization,
    private readonly activityLog: ActivityLog,
    private readonly approvalQueue?: PendingApprovalQueue,
  ) {}

  async invoke(context: InvocationContext, toolName: string, input: Record<string, unknown>): Promise<SemanticActionResult> {
    const action = this.runtime.getAction(toolName);
    if (!action) {
      throw new Error(`Unknown semantic action: ${toolName}`);
    }

    try {
      this.authorization.assertCanInvoke(action, context);
      const result = await this.gateway.invoke(toolName, input);
      this.activityLog.push({
        timestamp: new Date().toISOString(),
        actionId: toolName,
        source: result.source,
        result: "ok",
        risk: action.risk,
        actorId: context.actorId,
      });
      return result;
    } catch (error) {
      if (
        this.approvalQueue &&
        error instanceof Error &&
        error.message.startsWith("Approval required for action")
      ) {
        const pending = this.approvalQueue.enqueue(context.actorId, toolName, action.risk, input);
        this.activityLog.push({
          timestamp: new Date().toISOString(),
          actionId: toolName,
          source: action.source,
          result: "error",
          risk: action.risk,
          actorId: context.actorId,
        });
        throw new Error(`${error.message} (approvalRequestId=${pending.id})`);
      }

      this.activityLog.push({
        timestamp: new Date().toISOString(),
        actionId: toolName,
        source: action.source,
        result: "error",
        risk: action.risk,
        actorId: context.actorId,
      });
      throw error;
    }
  }

  requestApproval(actorId: string, actionId: string, ttlMs?: number): string {
    return this.authorization.requestApproval(actorId, actionId, ttlMs);
  }
}
