import { defineWorkflow, inputStep, outputStep, tool, toolStep } from "@future-agi/omega-core";
import { liveOrScripted } from "@future-agi/omega-core/testing";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { RunLogger } from "../../src/logging/run-logger.js";
import { createTriageRunner } from "../../src/omega/runtime.js";
import { ExecutionStore } from "../../src/storage/execution-store.js";

export function buildCrashTestWorkflow() {
  return defineWorkflow({
    id: "crash-recovery-test",
    name: "Crash Recovery Test Workflow",
    steps: [
      inputStep(),
      toolStep("step_one", "step_one", { arguments: { runId: "{{input.runId}}" } }),
      toolStep("step_two_hangs", "step_two_hangs", { arguments: { runId: "{{input.runId}}" } }),
      outputStep("final", { inputFrom: "nodes.step_two_hangs.content" }),
    ],
  }).workflow;
}

export function createCrashTestTools(dir: string, hangStepTwo: boolean) {
  const effectsPath = join(dir, "effects.jsonl");

  const stepOne = tool({
    name: "step_one",
    description: "First durable step.",
    inputSchema: { runId: { type: "string" } },
    execute: async ({ runId }) => {
      appendFileSync(effectsPath, `${JSON.stringify({ step: "step_one", runId })}\n`, "utf8");
      return "step-one-done";
    },
  });

  const stepTwo = tool({
    name: "step_two_hangs",
    description: "Second step that hangs before completion when hangStepTwo is true.",
    annotations: { idempotent: true },
    inputSchema: { runId: { type: "string" } },
    execute: async ({ runId }) => {
      appendFileSync(effectsPath, `${JSON.stringify({ step: "step_two_hangs", runId })}\n`, "utf8");
      if (hangStepTwo) {
        await new Promise(() => setInterval(() => {}, 1_000));
      }
      return "step-two-done";
    },
  });

  return [stepOne, stepTwo];
}

// Entry point when spawned as a child process for SIGKILL testing
if (process.argv[2] === "--hang-child") {
  const dir = process.argv[3];
  const runId = process.argv[4];
  const model = liveOrScripted({
    scripted: { id: "scripted-crash-model", turns: ["ok"] },
    maxCalls: 1,
  });
  const logger = new RunLogger({ runId, logDir: join(dir, "runs") });
  const store = new ExecutionStore(join(dir, "data"));
  const runner = createTriageRunner({
    runId,
    model,
    tools: createCrashTestTools(dir, true),
    logger,
    store,
    workflowInput: { runId },
  });

  await runner.run(buildCrashTestWorkflow(), { input: { runId } });
}
