import {
  AgentWorkflowRunner,
  FileOmegaDurableTaskJournalStore,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  type JsonObject,
  type ModelProvider,
  type ToolDefinition,
} from "@future-agi/omega-core";
import { join } from "node:path";
import { createIssueAnalystSpec } from "../agents/issue-analyst.js";
import { createQualityGuardianSpec } from "../agents/quality-guardian.js";
import { RunLogger } from "../logging/run-logger.js";
import { ExecutionStore } from "../storage/execution-store.js";
import { saveWorkflowCheckpoint } from "./checkpoint.js";

export type TriageWorkflowEventHandler = NonNullable<
  NonNullable<ConstructorParameters<typeof AgentWorkflowRunner>[0]>["onEvent"]
>;

export interface TriageRuntimeOptions {
  readonly runId: string;
  readonly model: ModelProvider;
  readonly tools: readonly ToolDefinition[];
  readonly logger: RunLogger;
  readonly store: ExecutionStore;
  readonly workflowInput?: JsonObject;
  readonly onWorkflowEvent?: TriageWorkflowEventHandler;
}

/**
 * Builds an OmegaRuntime and AgentWorkflowRunner wired with DevNight AI agents,
 * a file-backed Omega tool journal, atomic checkpointing, and secret-redacted logging.
 */
export function createTriageRunner(options: TriageRuntimeOptions): AgentWorkflowRunner {
  const toolRegistry = new ToolRegistry({ validateInput: true });
  for (const definition of options.tools) {
    toolRegistry.register(definition);
  }

  const providerRegistry = new ProviderRegistry().register(options.model);
  const runtime = new OmegaRuntime({
    tools: toolRegistry,
    providers: providerRegistry,
  });

  const agents = [
    createIssueAnalystSpec(options.model.id),
    createQualityGuardianSpec(options.model.id),
  ];

  const journal = {
    store: new FileOmegaDurableTaskJournalStore(
      join(options.store.dataDir, "tool-journal.jsonl")
    ),
    runId: options.runId,
  };

  return new AgentWorkflowRunner({
    runtime,
    agents,
    journal,
    onEvent: async (event) => {
      if (event.kind === "workflow.checkpointed" && event.checkpoint) {
        saveWorkflowCheckpoint({
          checkpointsDir: options.store.checkpointsDir,
          runId: options.runId,
          workflowRunId: event.workflowRunId,
          input: options.workflowInput ?? {},
          checkpoint: event.checkpoint,
        });

        options.logger.log({
          event: "checkpoint.created",
          step: event.checkpoint.nextNodeIds.join(",") || "terminal",
          data: {
            workflowRunId: event.workflowRunId,
            phase: event.checkpoint.phase,
            superstep: event.checkpoint.superstep,
            completedNodeIds: event.checkpoint.completedNodeIds,
          },
        });
      }
      if (options.onWorkflowEvent) {
        await options.onWorkflowEvent(event);
      }
    },
  });
}
