import type {
  AgentWorkflow,
  AgentWorkflowRunOutput,
  AgentWorkflowRunner,
  FileLockOptions,
} from "@future-agi/omega-core";
import type { RunLogger } from "../logging/run-logger.js";
import type { ExecutionStore } from "../storage/execution-store.js";
import {
  listIncompleteCheckpoints,
  loadWorkflowCheckpoint,
  withRunLock,
  type PersistedCheckpointEnvelope,
} from "./checkpoint.js";

export interface ResumeWorkflowOptions {
  readonly runId: string;
  readonly checkpointsDir: string;
  readonly runner: AgentWorkflowRunner;
  readonly workflow: AgentWorkflow;
  readonly logger: RunLogger;
  readonly store: ExecutionStore;
  readonly lockOptions?: FileLockOptions;
}

/**
 * Detects incomplete runs at startup by scanning persisted checkpoints.
 */
export function detectInterruptedRuns(
  checkpointsDir: string,
  onInvalid?: (runId: string, error: Error) => void
): PersistedCheckpointEnvelope[] {
  return listIncompleteCheckpoints(checkpointsDir, onInvalid);
}

/**
 * Acquires an exclusive run lock, validates the last checkpoint, and resumes via Omega's runner.resume().
 */
export async function resumeFromCheckpoint(
  options: ResumeWorkflowOptions
): Promise<AgentWorkflowRunOutput> {
  return withRunLock(
    options.checkpointsDir,
    options.runId,
    async () => {
      const envelope = loadWorkflowCheckpoint(options.checkpointsDir, options.runId);
      if (!envelope) {
        throw new Error(`No checkpoint found for run '${options.runId}'.`);
      }

      if (envelope.checkpoint.phase === "finished") {
        throw new Error(`Run '${options.runId}' is already finished and does not need recovery.`);
      }

      options.logger.log({
        event: "recovery.resumed",
        step: envelope.checkpoint.nextNodeIds.join(",") || "resume",
        data: {
          runId: options.runId,
          workflowRunId: envelope.workflowRunId,
          phase: envelope.checkpoint.phase,
          superstep: envelope.checkpoint.superstep,
          completedNodeIds: envelope.checkpoint.completedNodeIds,
          nextNodeIds: envelope.checkpoint.nextNodeIds,
        },
      });

      const resumed = await options.runner.resume(
        options.workflow,
        { input: envelope.input },
        { checkpoint: envelope.checkpoint }
      );

      if (resumed.status === "failed") {
        options.logger.log({
          level: "error",
          event: "recovery.failed",
          data: { runId: options.runId, statusReason: resumed.statusReason ?? "failed" },
        });
      }

      return resumed;
    },
    options.lockOptions
  );
}
