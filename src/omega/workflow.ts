import {
  agentStep,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
  type AgentWorkflow,
  type ToolDefinition,
} from "@future-agi/omega-core";
import {
  createIssueAnalystSpec,
  parseAnalystProposals,
  type IssueProposal,
} from "../agents/issue-analyst.js";
import {
  createQualityGuardianSpec,
  enforceGuardianPolicies,
  parseGuardianReviews,
  type GuardianReview,
} from "../agents/quality-guardian.js";
import type { GitHubContext } from "../github/client.js";
import { createDuplicateFinder, type DuplicateCandidate } from "../github/duplicates.js";
import { discoverIssues, type GitHubIssue } from "../github/issues.js";
import {
  applyLabelsSafe,
  fetchRepositoryLabels,
  reconcileIssueLabels,
  type LabelApplicationResult,
  type RepositoryLabel,
} from "../github/labels.js";
import type { RunLogger } from "../logging/run-logger.js";
import { buildMorningReport, saveMorningReport } from "../reports/morning-report.js";
import { ExecutionStore } from "../storage/execution-store.js";

export interface TriageWorkflowDeps {
  readonly runId: string;
  readonly github: GitHubContext;
  readonly logger: RunLogger;
  readonly store: ExecutionStore;
  readonly maxIssues?: number;
  /** When set, generate_morning_report also writes `<runId>-morning-report.{json,md}` here. */
  readonly reportDir?: string;
}

export interface DiscoveredPayload {
  readonly issues: readonly GitHubIssue[];
  readonly availableLabels: readonly RepositoryLabel[];
  readonly duplicateCandidatesByIssue: Readonly<Record<number, readonly DuplicateCandidate[]>>;
}

export interface MorningReportSummary {
  readonly runId: string;
  readonly repository: string;
  readonly dryRun: boolean;
  readonly generatedAt: string;
  readonly totalIssuesDiscovered: number;
  readonly approvedCount: number;
  readonly rejectedCount: number;
  readonly humanReviewCount: number;
  readonly actions: readonly LabelApplicationResult[];
  readonly reviews: readonly GuardianReview[];
}

export function createTriageTools(deps: TriageWorkflowDeps): ToolDefinition[] {
  let lastDiscovered: DiscoveredPayload | undefined;

  const discoverTool = tool({
    name: "discover_issues",
    description: "Discover open GitHub issues, repository labels, and duplicate candidates.",
    annotations: { readOnly: true },
    inputSchema: {
      maxIssues: { type: "number" },
    },
    execute: async (args) => {
      const maxIssues = typeof args.maxIssues === "number" ? args.maxIssues : deps.maxIssues ?? 25;
      deps.logger.log({
        event: "step.started",
        step: "discover_issues",
        task: `${deps.github.owner}/${deps.github.repo}`,
      });

      const [issues, availableLabels] = await Promise.all([
        discoverIssues(deps.github, { state: "open", maxIssues }),
        fetchRepositoryLabels(deps.github),
      ]);

      const duplicateCandidatesByIssue: Record<number, DuplicateCandidate[]> = {};
      const findDuplicates = createDuplicateFinder(issues);
      for (const issue of issues) {
        duplicateCandidatesByIssue[issue.number] = findDuplicates(issue);
      }

      lastDiscovered = { issues, availableLabels, duplicateCandidatesByIssue };

      deps.store.saveRunState({
        runId: deps.runId,
        status: "running",
        taskIds: issues.map((i) => `issue-${i.number}`),
        completedSteps: ["discover_issues"],
        pendingSteps: [
          "issue_analyst",
          "quality_guardian",
          "execute_safe_actions",
          "generate_morning_report",
        ],
        agentState: { discoveredCount: issues.length },
        metadata: { dryRun: deps.github.dryRun },
      });

      deps.logger.log({
        event: "step.completed",
        step: "discover_issues",
        data: { issueCount: issues.length, labelCount: availableLabels.length },
      });

      return JSON.stringify(lastDiscovered);
    },
  });

  const executeActionsTool = tool({
    name: "execute_safe_actions",
    description: "Validate Quality Guardian decisions and execute only approved safe actions.",
    annotations: { idempotent: true },
    inputSchema: {
      discoveredJson: { type: "string" },
      analystJson: { type: "string" },
      guardianJson: { type: "string" },
    },
    execute: async (args) => {
      const discovered =
        lastDiscovered ?? (JSON.parse(String(args.discoveredJson)) as DiscoveredPayload);
      lastDiscovered = discovered;

      const proposals: IssueProposal[] = parseAnalystProposals(String(args.analystJson));
      const rawReviews: GuardianReview[] = parseGuardianReviews(String(args.guardianJson));

      const verifiedReviews = enforceGuardianPolicies({
        proposals,
        guardianReviews: rawReviews,
        issues: discovered.issues,
        availableLabels: discovered.availableLabels,
        duplicateCandidatesByIssue: discovered.duplicateCandidatesByIssue,
      });

      const actions: LabelApplicationResult[] = [];
      for (const review of verifiedReviews) {
        deps.logger.log({
          event: "verification.recorded",
          agent: "quality-guardian",
          step: "execute_safe_actions",
          task: `issue-${review.issueNumber}`,
          data: {
            decision: review.decision,
            approvedLabels: review.approvedLabels,
            rejectedReasons: review.rejectedReasons,
          },
        });

        if (review.decision !== "approve") {
          actions.push(
            await applyLabelsSafe(deps.github, review.issueNumber, [], false)
          );
          continue;
        }

        const idempotencyKey = ExecutionStore.buildIdempotencyKey({
          runId: deps.runId,
          owner: deps.github.owner,
          repo: deps.github.repo,
          issueNumber: review.issueNumber,
          action: "apply_labels",
          payload: review.approvedLabels,
        });

        const existingRecord = deps.store.getExecution(idempotencyKey);
        if (existingRecord?.status === "succeeded") {
          actions.push({
            issueNumber: review.issueNumber,
            status: deps.github.dryRun ? "dry_run" : "applied",
            labels: review.approvedLabels,
            reason: "Skipped duplicate execution via idempotency ledger.",
          });
          continue;
        }

        let labelsToApply = review.approvedLabels;
        if (existingRecord?.status === "started") {
          const reconciled = await reconcileIssueLabels(
            deps.github,
            review.issueNumber,
            review.approvedLabels
          );
          if (reconciled.alreadyApplied) {
            deps.store.recordExecution({
              key: idempotencyKey,
              runId: deps.runId,
              action: "apply_labels",
              target: `${deps.github.owner}/${deps.github.repo}#${review.issueNumber}`,
              result: { status: "applied", labels: review.approvedLabels, reconciled: true },
            });
            actions.push({
              issueNumber: review.issueNumber,
              status: "applied",
              labels: review.approvedLabels,
              reason: "Reconciled uncertain outcome: labels already present on GitHub.",
            });
            continue;
          }
          labelsToApply = reconciled.missingLabels;
        }

        deps.store.recordIntent({
          key: idempotencyKey,
          runId: deps.runId,
          action: "apply_labels",
          target: `${deps.github.owner}/${deps.github.repo}#${review.issueNumber}`,
        });

        try {
          const result = await applyLabelsSafe(
            deps.github,
            review.issueNumber,
            labelsToApply,
            true
          );
          deps.store.recordExecution({
            key: idempotencyKey,
            runId: deps.runId,
            action: "apply_labels",
            target: `${deps.github.owner}/${deps.github.repo}#${review.issueNumber}`,
            result: { status: result.status, labels: result.labels },
          });
          actions.push(result);
        } catch (error) {
          deps.store.markExecutionFailed(
            idempotencyKey,
            error instanceof Error ? error.message : String(error)
          );
          throw error;
        }
      }

      return JSON.stringify({ verifiedReviews, actions });
    },
  });

  const morningReportTool = tool({
    name: "generate_morning_report",
    description: "Generate structured morning report from verified reviews and actions.",
    annotations: { idempotent: true },
    inputSchema: {
      executionJson: { type: "string" },
      discoveredJson: { type: "string" },
      analystJson: { type: "string" },
    },
    execute: async (args) => {
      // After a restart this step may run in a fresh process: recover discovery data from its input.
      if (!lastDiscovered && typeof args.discoveredJson === "string") {
        lastDiscovered = JSON.parse(args.discoveredJson) as DiscoveredPayload;
      }
      const parsed = JSON.parse(String(args.executionJson)) as Partial<{
        verifiedReviews: GuardianReview[];
        actions: LabelApplicationResult[];
      }>;
      if (!Array.isArray(parsed.verifiedReviews) || !Array.isArray(parsed.actions)) {
        throw new Error("generate_morning_report received invalid executionJson payload.");
      }
      const verifiedReviews = parsed.verifiedReviews;
      const actions = parsed.actions;

      const report: MorningReportSummary = {
        runId: deps.runId,
        repository: `${deps.github.owner}/${deps.github.repo}`,
        dryRun: deps.github.dryRun,
        generatedAt: new Date().toISOString(),
        totalIssuesDiscovered: lastDiscovered?.issues.length ?? 0,
        approvedCount: verifiedReviews.filter((r) => r.decision === "approve").length,
        rejectedCount: verifiedReviews.filter((r) => r.decision === "reject").length,
        humanReviewCount: verifiedReviews.filter(
          (r) => r.decision === "needs_human_review"
        ).length,
        actions,
        reviews: verifiedReviews,
      };

      deps.store.saveRunState({
        runId: deps.runId,
        status: "completed",
        taskIds: (lastDiscovered?.issues ?? []).map((i) => `issue-${i.number}`),
        completedSteps: [
          "discover_issues",
          "issue_analyst",
          "quality_guardian",
          "execute_safe_actions",
          "generate_morning_report",
        ],
        pendingSteps: [],
        agentState: {
          approvedCount: report.approvedCount,
          rejectedCount: report.rejectedCount,
          humanReviewCount: report.humanReviewCount,
        },
        metadata: { dryRun: deps.github.dryRun },
      });

      if (deps.reportDir) {
        // The triage work is already done and saved: a report that cannot be written must not fail the run.
        try {
          const logRecords = deps.logger.readRecords();
          const saved = saveMorningReport(
            deps.reportDir,
            buildMorningReport({
              runId: deps.runId,
              repository: report.repository,
              dryRun: report.dryRun,
              startedAt: logRecords[0]?.timestamp ?? report.generatedAt,
              endedAt: report.generatedAt,
              proposals:
                typeof args.analystJson === "string" ? parseAnalystProposals(args.analystJson) : [],
              reviews: verifiedReviews,
              actions,
              duplicateCandidatesByIssue: lastDiscovered?.duplicateCandidatesByIssue ?? {},
              logRecords,
            })
          );
          deps.logger.log({
            event: "report.saved",
            step: "generate_morning_report",
            data: { markdownPath: saved.markdownPath, jsonPath: saved.jsonPath },
          });
        } catch (error) {
          deps.logger.log({
            level: "error",
            event: "report.failed",
            step: "generate_morning_report",
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      deps.logger.log({
        event: "run.end",
        step: "generate_morning_report",
        data: {
          approvedCount: report.approvedCount,
          rejectedCount: report.rejectedCount,
          humanReviewCount: report.humanReviewCount,
          dryRun: report.dryRun,
        },
      });

      return JSON.stringify(report);
    },
  });

  return [discoverTool, executeActionsTool, morningReportTool];
}

/**
 * Defines the two-agent DevNight AI triage workflow on Omega.
 */
export function buildTriageWorkflow(modelId: string): AgentWorkflow {
  return defineWorkflow({
    id: "devnight-issue-triage",
    name: "DevNight AI Autonomous Issue Triage",
    steps: [
      inputStep(),
      toolStep("discover_issues", "discover_issues", {
        arguments: { maxIssues: "{{input.maxIssues}}" },
      }),
      agentStep("issue_analyst", createIssueAnalystSpec(modelId), {
        input: "Analyze discovered GitHub issues and labels:\n{{nodes.discover_issues.content}}",
      }),
      agentStep("quality_guardian", createQualityGuardianSpec(modelId), {
        input:
          "Independently verify Analyst proposals:\n{{nodes.issue_analyst.content}}\n\nAgainst discovered data:\n{{nodes.discover_issues.content}}",
      }),
      toolStep("execute_safe_actions", "execute_safe_actions", {
        arguments: {
          discoveredJson: "{{nodes.discover_issues.content}}",
          analystJson: "{{nodes.issue_analyst.content}}",
          guardianJson: "{{nodes.quality_guardian.content}}",
        },
      }),
      toolStep("generate_morning_report", "generate_morning_report", {
        arguments: {
          executionJson: "{{nodes.execute_safe_actions.content}}",
          discoveredJson: "{{nodes.discover_issues.content}}",
          analystJson: "{{nodes.issue_analyst.content}}",
        },
      }),
      outputStep("final", { inputFrom: "nodes.generate_morning_report.content" }),
    ],
  }).workflow;
}
