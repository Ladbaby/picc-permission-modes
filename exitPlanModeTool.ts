import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AllowedPrompt, PermissionMode } from "./types.ts";
import {
  buildMarkdownTheme,
  createExitPlanModeDialogFactory,
  type ExitPlanModeDialogResult,
} from "./exitPlanModeDialog.ts";
import { getPlanFilePath } from "./utils.ts";
import type { PlanHostDecision } from "./headlessPlanHost.ts";
export interface ExitPlanModeState {
  canUseHeadless?: (ctx: ExtensionContext) => boolean;
  requestHeadless?: (toolCallId: string, input: Record<string, unknown>, signal?: AbortSignal) => Promise<PlanHostDecision>;
  headlessExitMode?: (decision: PlanHostDecision) => PermissionMode;
  planText: (ctx: ExtensionContext) => Promise<string>;
  applyExit: (
    ctx: ExtensionContext,
    params: { mode: PermissionMode; plan: string; allowedPrompts?: AllowedPrompt[] },
  ) => Promise<void>;
  applyRefine: (ctx: ExtensionContext, notes: string) => Promise<void>;
}
export interface ExitPlanModeChoice {
  action: "acceptEdits" | "bypassPermissions" | "no" | "refine";
  feedback?: string;
}
const OPTIONS_TUI: string[] = [
  "Yes, auto-accept edits on plan exit",
  "Yes, bypass permissions on plan exit",
  "No, stay in plan mode",
  "No, and let me refine the plan",
];
const OPTIONS_HEADLESS: string[] = [
  "Yes, auto-accept edits on plan exit",
  "Yes, bypass permissions on plan exit",
  "No, stay in plan mode",
];
const EXIT_PLAN_MODE_PROMPT = `Use this tool when you are in plan mode and have finished writing your plan to the plan file and are ready for user approval.
## How This Tool Works
- You should have already written your plan to the plan file specified in the plan mode system message
- This tool does NOT take the plan content as a parameter - it will read the plan from the file you wrote
- This tool simply signals that you're done planning and ready for the user to review and approve
- The user will see the contents of your plan file when they review it
## When This Tool Returns
- The user has approved your plan. The plan is echoed back to you in the tool result.
- Continue implementing the plan directly. Do not ask the user to confirm or restate the plan.
## When to Use This Tool
IMPORTANT: Only use this tool when the task requires planning the implementation steps of a task that requires writing code. For research tasks where you're gathering information, searching files, reading files or in general trying to understand the codebase - do NOT use this tool.
## Before Using This Tool
Ensure your plan is complete and unambiguous:
- If you have unresolved questions about requirements or approach, use AskUserQuestion first (in earlier phases)
- Once your plan is finalized, use THIS tool to request approval
**Important:** Do NOT use AskUserQuestion to ask "Is this plan okay?" or "Should I proceed?" - that's exactly what THIS tool does. ExitPlanMode inherently requests user approval of your plan.
## Examples
1. Initial task: "Search for and understand the implementation of vim mode in the codebase" - Do not use the exit plan mode tool because you are not planning the implementation steps of a task.
2. Initial task: "Help me implement yank mode for vim" - Use the exit plan mode tool after you have finished planning the implementation steps of the task.
3. Initial task: "Add a new feature to handle user authentication" - If unsure about auth method (OAuth, JWT, etc.), use AskUserQuestion first, then use exit plan mode tool after clarifying the approach.`;
const allowedPromptSchema = Type.Object({
  tool: Type.Literal("Bash"),
  prompt: Type.String({
    description:
      'Semantic description of the action, e.g. "run tests", "install dependencies"',
  }),
});
export function makeExitPlanModeTool(state: ExitPlanModeState) {
  return defineTool({
    name: "ExitPlanMode",
    label: "Exit plan mode",
    description: EXIT_PLAN_MODE_PROMPT,
    promptSnippet: "Exit plan mode after writing a plan file.",
    parameters: Type.Object({
      allowedPrompts: Type.Optional(
        Type.Array(allowedPromptSchema, {
          description:
            "Prompt-based permissions needed to implement the plan. These describe categories of actions rather than specific commands.",
        }),
      ),
    }),
    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      if (!ctx.hasUI && !state.canUseHeadless?.(ctx)) {
        return {
          content: [{ type: "text", text: "ExitPlanMode requires an interactive UI or a connected host control channel; subagents cannot use this tool." }],
          details: { exited: false, choice: "stay" },
        };
      }
      let planText = "";
      try {
        planText = await state.planText(ctx);
      } catch {
        planText = "(no plan file found)";
      }
      if (!ctx.hasUI && state.requestHeadless) {
        const decision = await state.requestHeadless(toolCallId, {
          ...params,
          plan: planText,
          filePath: getPlanFilePath(ctx.sessionManager.getSessionId()),
        }, signal);
        if (decision.behavior === "deny" || signal?.aborted) {
          return {
            content: [{ type: "text", text: decision.behavior === "deny" ? decision.message : "cancelled by client" }],
            details: { exited: false, choice: "stay" },
          };
        }
        const editedPlan = decision.updatedInput?.plan;
        const echo = typeof editedPlan === "string" ? editedPlan : planText;
        const mode = state.headlessExitMode?.(decision) ?? "default";
        await state.applyExit(ctx, { mode, plan: echo, allowedPrompts: params.allowedPrompts });
        return {
          content: [{ type: "text", text: buildPlanApprovalToolResult(echo) }],
          details: { exited: true, mode },
        };
      }
      let result: ExitPlanModeDialogResult;
      if (ctx.hasUI && ctx.mode === "tui") {
        const planPath = getPlanFilePath(ctx.sessionManager.getSessionId());
        const factory = createExitPlanModeDialogFactory(
          planText,
          planPath,
          {
            title: (t) => ctx.ui.theme.fg("accent", t),
            sectionLabel: (t) => ctx.ui.theme.fg("muted", t),
            optionSelected: (t) => ctx.ui.theme.fg("accent", t),
            optionDefault: (t) => ctx.ui.theme.fg("text", t),
            optionHint: (t) => ctx.ui.theme.fg("dim", t),
            hint: (t) => ctx.ui.theme.fg("dim", t),
            hintDim: (t) => ctx.ui.theme.fg("muted", t),
            border: (t) => {
              try {
                return ctx.ui.theme.fg("borderAccent", t);
              } catch {
                try {
                  return ctx.ui.theme.fg("border", t);
                } catch {
                  return t;
                }
              }
            },
            emptyPlan: (t) => ctx.ui.theme.fg("warning", t),
          },
          buildMarkdownTheme(ctx.ui.theme),
          { ctx },
        );
        result = await ctx.ui.custom<ExitPlanModeDialogResult>(factory, {
          overlay: true,
          overlayOptions: {
            anchor: "bottom-center",
            width: "100%",
          },
        });
      } else {
        // rpc/json/print UI contexts cannot host a custom component
        // (`ui.custom()` resolves `undefined`), so ask through `ui.select`,
        // which the host renders as a question card.
        const choice = await ctx.ui.select(
          "Plan ready — what next?",
          OPTIONS_HEADLESS,
        );
        result = mapLegacyHeadlessChoiceToResult(choice);
      }
      if (!result || !result.action) {
        return {
          content: [{ type: "text", text: "User dismissed ExitPlanMode dialog" }],
          details: { exited: false },
        };
      }
      switch (result.action) {
        case "acceptEdits": {
          const echo = result.updatedPlan ?? planText;
          await state.applyExit(ctx, {
            mode: "acceptEdits",
            plan: echo,
            allowedPrompts: params.allowedPrompts,
          });
          return {
            content: [
              {
                type: "text",
                text: buildPlanApprovalToolResult(echo),
              },
            ],
            details: {
              exited: true,
              mode: "acceptEdits" as PermissionMode,
            },
          };
        }
        case "bypassPermissions": {
          const echo = result.updatedPlan ?? planText;
          await state.applyExit(ctx, {
            mode: "bypassPermissions",
            plan: echo,
            allowedPrompts: params.allowedPrompts,
          });
          return {
            content: [
              {
                type: "text",
                text: buildPlanApprovalToolResult(echo),
              },
            ],
            details: {
              exited: true,
              mode: "bypassPermissions" as PermissionMode,
            },
          };
        }
        case "no":
          return {
            content: [{ type: "text", text: "User chose to stay in plan mode" }],
            details: { exited: false, choice: "stay" },
          };
        case "refine": {
          const notes = (result.updatedPlan ?? "").trim();
          if (!notes) {
            return {
              content: [{ type: "text", text: "Plan refine cancelled" }],
              details: { exited: false, choice: "refine-cancelled" },
            };
          }
          await state.applyRefine(ctx, notes);
          return {
            content: [{ type: "text", text: "Plan refine sent back" }],
            details: { exited: false, choice: "refine" },
          };
        }
        default:
          return {
            content: [{ type: "text", text: `Unknown action: ${String((result as { action: string }).action)}` }],
            details: { exited: false },
          };
      }
    },
  });
}
function mapLegacyHeadlessChoiceToResult(
  choice: string | undefined,
): ExitPlanModeDialogResult {
  switch (choice) {
    case "Yes, auto-accept edits on plan exit":
      return { action: "acceptEdits" };
    case "Yes, bypass permissions on plan exit":
      return { action: "bypassPermissions" };
    default:
      return { action: "no" };
  }
}
function buildPlanApprovalToolResult(plan: string): string {
  if (!plan || plan.trim() === "") {
    return "User has approved exiting plan mode. You can now proceed.";
  }
  return `User has approved your plan. You can now start coding. Start with updating your todo list if applicable.
## Approved Plan:
${plan}`;
}
export { OPTIONS_TUI, OPTIONS_HEADLESS };
