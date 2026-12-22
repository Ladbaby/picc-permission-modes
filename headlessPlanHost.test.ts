import { describe, expect, it } from "vitest";
import { createEventBus } from "@earendil-works/pi-coding-agent";
import {
  HOST_ASK_CAPABILITY,
  HOST_ASK_REQUEST,
  PLAN_HOST_REQUEST,
  hasHostAsk,
  requestHostAsk,
  requestPlanHost,
  type HostAskRequest,
  type PlanHostRequest,
} from "./headlessPlanHost.ts";

describe("headless plan host bridge", () => {
  it("fails closed when no host claims the request", async () => {
    const result = await requestPlanHost(createEventBus(), "EnterPlanMode", "enter", {});
    expect(result).toMatchObject({ behavior: "deny" });
  });
  it("waits until the host answers, including updated permission mode", async () => {
    const events = createEventBus();
    let request!: PlanHostRequest;
    events.on(PLAN_HOST_REQUEST, (data) => {
      request = data as PlanHostRequest;
      request.handled = true;
    });
    let settled = false;
    const result = requestPlanHost(events, "ExitPlanMode", "exit", { plan: "# Plan" });
    void result.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    request.respond({ behavior: "allow", updatedInput: { plan: "# Edited" }, updatedPermissions: [{ type: "setMode", mode: "acceptEdits" }] });
    expect(await result).toMatchObject({ behavior: "allow", updatedInput: { plan: "# Edited" } });
  });
  it("cancels without requiring the host to reply and ignores late approval", async () => {
    const events = createEventBus();
    let request!: PlanHostRequest;
    events.on(PLAN_HOST_REQUEST, (data) => {
      request = data as PlanHostRequest;
      request.handled = true;
    });
    const controller = new AbortController();
    const result = requestPlanHost(events, "EnterPlanMode", "enter", {}, controller.signal);
    controller.abort();
    expect(await result).toEqual({ behavior: "deny", message: "cancelled by client" });
    request.respond({ behavior: "allow" });
    expect(await result).toMatchObject({ behavior: "deny" });
  });
});

describe("headless permission-ask host bridge", () => {
  it("is unavailable until a host answers the capability probe", () => {
    const events = createEventBus();
    const ctx = { sessionManager: { getSessionId: () => "s1" } } as never;
    expect(hasHostAsk(events, ctx)).toBe(false);
    events.on(HOST_ASK_CAPABILITY, (data) => {
      const probe = data as { sessionId: string; available: boolean };
      if (probe.sessionId === "s1") probe.available = true;
    });
    expect(hasHostAsk(events, ctx)).toBe(true);
  });
  it("scopes the capability to its own session", () => {
    const events = createEventBus();
    events.on(HOST_ASK_CAPABILITY, (data) => {
      const probe = data as { sessionId: string; available: boolean };
      if (probe.sessionId === "parent") probe.available = true;
    });
    expect(hasHostAsk(events, { sessionManager: { getSessionId: () => "child" } } as never)).toBe(false);
  });
  it("fails closed when no host claims the request", async () => {
    const result = await requestHostAsk(createEventBus(), "bash", "call-1", { command: "ls" });
    expect(result).toMatchObject({ behavior: "deny" });
  });
  it("round-trips a host decision with the tool call id", async () => {
    const events = createEventBus();
    let request!: HostAskRequest;
    events.on(HOST_ASK_REQUEST, (data) => {
      request = data as HostAskRequest;
      request.handled = true;
      request.respond({ behavior: "allow" });
    });
    expect(await requestHostAsk(events, "bash", "call-1", { command: "ls" })).toMatchObject({ behavior: "allow" });
    expect(request.toolName).toBe("bash");
    expect(request.toolCallId).toBe("call-1");
  });
  it("cancels without requiring the host to reply and ignores late approval", async () => {
    const events = createEventBus();
    let request!: HostAskRequest;
    events.on(HOST_ASK_REQUEST, (data) => {
      request = data as HostAskRequest;
      request.handled = true;
    });
    const controller = new AbortController();
    const result = requestHostAsk(events, "bash", "call-1", { command: "ls" }, controller.signal);
    controller.abort();
    expect(await result).toEqual({ behavior: "deny", message: "cancelled by client" });
    request.respond({ behavior: "allow" });
    expect(await result).toMatchObject({ behavior: "deny" });
  });
});
