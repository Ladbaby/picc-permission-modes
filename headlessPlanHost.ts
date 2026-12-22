import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { PermissionMode } from "./types.ts";

export const HOST_MODE_REQUEST = "picc:permission-host:set-mode";
export interface HostModeRequest {
  mode: PermissionMode;
  ctx: ExtensionContext;
  signal?: AbortSignal;
  handled: boolean;
  respond: (error?: string) => void;
}

/** A host capability belongs to one session, never to its headless children. */
export const PLAN_HOST_CAPABILITY = "picc:plan-host:capability";
export function hasPlanHost(events: ExtensionAPI["events"], ctx: ExtensionContext): boolean {
  const probe = { sessionId: ctx.sessionManager.getSessionId(), available: false };
  events.emit(PLAN_HOST_CAPABILITY, probe);
  return probe.available;
}

/** In-process bridge only: callbacks and AbortSignal never go on the wire. */
export const PLAN_HOST_REQUEST = "picc:plan-host:request";
export type PlanHostDecision =
  | { behavior: "allow"; updatedInput?: Record<string, unknown>; updatedPermissions?: unknown[] }
  | { behavior: "deny"; message: string };
export interface PlanHostRequest {
  toolName: "EnterPlanMode" | "ExitPlanMode";
  toolCallId: string;
  input: Record<string, unknown>;
  signal?: AbortSignal;
  handled: boolean;
  respond: (decision: PlanHostDecision) => void;
}

/** Absent transport fails closed; a present transport waits for human input. */
export function requestPlanHost(
  events: ExtensionAPI["events"] | undefined,
  toolName: PlanHostRequest["toolName"],
  toolCallId: string,
  input: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<PlanHostDecision> {
  return new Promise((resolve) => {
    let settled = false;
    const respond = (decision: PlanHostDecision) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      resolve(decision);
    };
    const abort = () => respond({ behavior: "deny", message: "cancelled by client" });
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    const request: PlanHostRequest = { toolName, toolCallId, input, signal, handled: false, respond };
    try {
      events?.emit(PLAN_HOST_REQUEST, request);
      if (!request.handled) respond({ behavior: "deny", message: "Plan mode requires an interactive UI or a connected host control channel." });
    } catch (error) {
      respond({ behavior: "deny", message: String(error) });
    }
  });
}

/**
 * A headless host that can actually *answer* a permission prompt.
 *
 * A pi session created by an SDK host (picc-claude-shim under hapi/T3) has
 * `hasUI === false`, which this extension otherwise treats like a subagent:
 * every non-allow decision is auto-rejected. That is wrong when the host
 * speaks the Claude `can_use_tool` protocol — the host, not a local dialog,
 * owns the prompt (and may auto-approve it, e.g. hapi's Yolo mode). The shim
 * advertises this capability scoped to its own session; children never see it.
 */
export const HOST_ASK_CAPABILITY = "picc:permission-host:ask-capability";
export function hasHostAsk(events: ExtensionAPI["events"], ctx: ExtensionContext): boolean {
  const probe = { sessionId: ctx.sessionManager.getSessionId(), available: false };
  events.emit(HOST_ASK_CAPABILITY, probe);
  return probe.available;
}

/** In-process bridge only: callbacks and AbortSignal never go on the wire. */
export const HOST_ASK_REQUEST = "picc:permission-host:ask";
export interface HostAskRequest {
  toolName: string;
  toolCallId?: string;
  input: Record<string, unknown>;
  signal?: AbortSignal;
  handled: boolean;
  respond: (decision: PlanHostDecision) => void;
}

/** Absent transport fails closed; a present transport waits for the host. */
export function requestHostAsk(
  events: ExtensionAPI["events"] | undefined,
  toolName: string,
  toolCallId: string | undefined,
  input: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<PlanHostDecision> {
  return new Promise((resolve) => {
    let settled = false;
    const respond = (decision: PlanHostDecision) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      resolve(decision);
    };
    const abort = () => respond({ behavior: "deny", message: "cancelled by client" });
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    const request: HostAskRequest = { toolName, toolCallId, input, signal, handled: false, respond };
    try {
      events?.emit(HOST_ASK_REQUEST, request);
      if (!request.handled) respond({ behavior: "deny", message: `${toolName} requires an interactive UI or a connected host control channel.` });
    } catch (error) {
      respond({ behavior: "deny", message: String(error) });
    }
  });
}
