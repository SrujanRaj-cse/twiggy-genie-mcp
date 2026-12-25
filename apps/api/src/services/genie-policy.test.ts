import { describe, expect, it } from "vitest";
import { isEarlierTurnConfirmation, isExplicitHighAmountAcknowledgement, isExplicitOrderConfirmation, statedBudget } from "./genie-policy.js";

describe("Genie confirmation policy", () => {
  it("accepts only explicit order confirmation turns", () => {
    expect(isExplicitOrderConfirmation("yes" )).toBe(true);
    expect(isExplicitOrderConfirmation("yes, place it")).toBe(true);
    expect(isExplicitOrderConfirmation("go ahead")).toBe(true);
    expect(isExplicitOrderConfirmation("haan, confirm" )).toBe(true);
    expect(isExplicitOrderConfirmation("I confirm the amount above ₹2,000" )).toBe(false);
    expect(isExplicitOrderConfirmation("looks good, tell me more" )).toBe(false);
    expect(isExplicitOrderConfirmation("I think yes, but maybe later" )).toBe(false);
  });

  it("requires a distinct high-amount acknowledgement", () => {
    expect(isExplicitHighAmountAcknowledgement("yes" )).toBe(false);
    expect(isExplicitHighAmountAcknowledgement("I confirm the amount above ₹2,000" )).toBe(true);
    expect(isExplicitHighAmountAcknowledgement("haan, proceed with this high amount" )).toBe(true);
    expect(isExplicitHighAmountAcknowledgement("I don't accept this high total")).toBe(false);
    expect(isExplicitHighAmountAcknowledgement("no")).toBe(false);
    expect(isExplicitHighAmountAcknowledgement("cancel")).toBe(false);
    expect(isExplicitHighAmountAcknowledgement("don't place")).toBe(false);
    expect(isExplicitHighAmountAcknowledgement("confirm the order, but what is above budget?")).toBe(false);
  });

  it("parses only explicit money budgets and ignores confirmation and time phrasing", () => {
    expect(statedBudget("burgers 2")).toBeUndefined();
    expect(statedBudget("within 30 minutes")).toBeUndefined();
    expect(statedBudget("I confirm the amount above ₹2,000")).toBeUndefined();
    expect(statedBudget("kuch spicy 300 ke andar")).toBe(300);
  });

  it("accepts only confirmations created in an earlier turn", () => {
    expect(isEarlierTurnConfirmation("turn-1", "turn-2")).toBe(true);
    expect(isEarlierTurnConfirmation("turn-1", "turn-1")).toBe(false);
    expect(isEarlierTurnConfirmation(null, "turn-2")).toBe(false);
    const turnStartedAt = new Date("2026-12-25T10:00:00.000Z");
    expect(isEarlierTurnConfirmation(null, "turn-2", new Date("2026-12-25T09:59:59.999Z"), turnStartedAt)).toBe(true);
    expect(isEarlierTurnConfirmation(null, "turn-2", new Date("2026-12-25T10:00:00.001Z"), turnStartedAt)).toBe(false);
  });
});
