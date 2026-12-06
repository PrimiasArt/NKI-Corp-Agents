import type {
  AgentManifest,
  ApprovalGateCode,
  ApprovalRecord,
  BusinessKpiRecord,
  BusinessLine,
  DataSourceRecord,
  TaskMessageRecord,
  TaskPriority,
  TaskRecord,
} from "@nki/protocol";

export interface AgentDefinition extends AgentManifest {
  systemPrompt: string;
  sourceOrigin?: "code" | "ui";
}

export interface ToolExecutionContext {
  task: TaskRecord;
  agent: AgentDefinition;
  kpis: BusinessKpiRecord[];
  dataSources: DataSourceRecord[];
  resolvedApprovals: ApprovalRecord[];
  requestApproval: (params: {
    gateCode: ApprovalGateCode;
    severity: "medium" | "high" | "critical";
    title: string;
    summary: string;
    proposedAction: string;
    details?: Record<string, unknown>;
  }) => void;
  delegateSubtask: (params: {
    toAgentSlug: string;
    title: string;
    description: string;
    businessLine: BusinessLine;
    priority?: TaskPriority;
  }) => void;
}

export interface NkiToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
  execute: (
    args: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ) => Promise<unknown> | unknown;
}

export interface RunAgentTurnInput {
  agent: AgentDefinition;
  task: TaskRecord;
  messages: TaskMessageRecord[];
  resolvedApprovals: ApprovalRecord[];
  kpis: BusinessKpiRecord[];
  dataSources: DataSourceRecord[];
  onDelta: (chunk: string) => void;
  onToolEvent: (phase: "call" | "result", toolName: string, payload: unknown) => void;
  onRequestApproval: ToolExecutionContext["requestApproval"];
  onDelegateSubtask: ToolExecutionContext["delegateSubtask"];
}

export interface RunAgentTurnOutput {
  text: string;
  tokensUsed: number;
}
