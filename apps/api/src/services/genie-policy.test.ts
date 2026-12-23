import { describe, expect, it } from "vitest";
import { isExplicitHighAmountAcknowledgement, isExplicitOrderConfirmation } from "./genie-policy.js";

describe("Genie confirmation policy", () => {
  it("accepts only explicit order confirmation turns", () => {
    expect(isExplicitOrderConfirmation("yes" )).toBe(true);
    expect(isExplicitOrderConfirmation("haan, confirm" )).toBe(true);
    expect(isExplicitOrderConfirmation("I confirm the amount above ₹2,000" )).toBe(false);
    expect(isExplicitOrderConfirmation("looks good, tell me more" )).toBe(false);
    expect(isExplicitOrderConfirmation("I think yes, but maybe later" )).toBe(false);
  });

  it("requires a distinct high-amount acknowledgement", () => {
    expect(isExplicitHighAmountAcknowledgement("yes" )).toBe(false);
    expect(isExplicitHighAmountAcknowledgement("I confirm the amount above ₹2,000" )).toBe(true);
    expect(isExplicitHighAmountAcknowledgement("haan, proceed with this high amount" )).toBe(true);
  });
});
