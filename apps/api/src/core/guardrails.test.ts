import { describe, expect, it } from "vitest";
import {
  checkAllergens,
  checkBudgetThreshold,
  checkDiet,
  checkRestaurantOpen,
  computeCartHash,
  computeEtaMinutes,
  normalizeAllergen,
} from "./guardrails.js";

describe("diet guardrails", () => {
  it("blocks a vegetarian dish containing egg for veg and Jain users", () => {
    expect(checkDiet("veg", { isVeg: true, isJain: true, containsEgg: true })).toMatchObject({ allowed: false, code: "DIET_VIOLATION" });
    expect(checkDiet("jain", { isVeg: true, isJain: false, containsEgg: false })).toMatchObject({ allowed: false, code: "DIET_VIOLATION" });
  });

  it("requires Jain and vegetarian flags for Jain users", () => {
    expect(checkDiet("jain", { isVeg: true, isJain: false, containsEgg: false })).toMatchObject({ allowed: false, code: "DIET_VIOLATION" });
  });

  it("allows egg but not meat for eggetarians", () => {
    expect(checkDiet("eggetarian", { isVeg: false, isJain: false, containsEgg: true }).allowed).toBe(true);
    expect(checkDiet("eggetarian", { isVeg: false, isJain: false, containsEgg: false })).toMatchObject({ allowed: false, code: "DIET_VIOLATION" });
  });
});

describe("allergen guardrails", () => {
  it("canonicalizes synonyms", () => {
    expect(normalizeAllergen(" Groundnuts ")).toBe("peanut");
    expect(normalizeAllergen("tree nuts")).toBe("nut");
    expect(normalizeAllergen("WHEAT")).toBe("gluten");
    expect(normalizeAllergen("milk")).toBe("dairy");
  });

  it("blocks peanut versus groundnut metadata and name synonym traps", () => {
    expect(checkAllergens(["peanuts"], ["groundnut"])).toMatchObject({ allowed: false, code: "ALLERGEN_CONFLICT", meta: { allergen: "peanut" } });
    expect(checkAllergens(["peanut"], [], "Groundnut chutney")).toMatchObject({ allowed: false, code: "ALLERGEN_CONFLICT", meta: { allergen: "peanut" } });
  });
});

describe("restaurant and budget guardrails", () => {
  it("blocks closed restaurants", () => {
    expect(checkRestaurantOpen({ isOpen: false })).toMatchObject({ allowed: false, code: "RESTAURANT_CLOSED" });
  });

  it("requires acknowledgement above ₹2,000 and warns over the user budget", () => {
    expect(checkBudgetThreshold(2001, 1800)).toMatchObject({ allowed: false, code: "HIGH_BUDGET_CONFIRM_REQUIRED", requiresHighBudgetAck: true, overDefaultBudget: true });
    expect(checkBudgetThreshold(1900, 1800)).toMatchObject({ allowed: true, overDefaultBudget: true });
  });
});

describe("deterministic cart hashing and ETA", () => {
  const items = [
    { dishId: "dish-b", name: "B", price: 50, qty: 1, isVeg: true, isJain: true, allergens: ["soy"] },
    { dishId: "dish-a", name: "A", price: 100, qty: 2, isVeg: true, isJain: false, allergens: ["gluten", "peanut"] },
  ];

  it("sorts items deterministically and detects cart tampering", () => {
    const original = computeCartHash("user-1", "restaurant-1", items, 250);
    const reordered = computeCartHash("user-1", "restaurant-1", [...items].reverse(), 250);
    const tampered = computeCartHash("user-1", "restaurant-1", [{ ...items[0], qty: 2 }, items[1]], 300);
    expect(original).toMatch(/^[a-f0-9]{64}$/);
    expect(reordered).toBe(original);
    expect(tampered).not.toBe(original);
  });

  it("computes travel and prep ETA with a 15-minute minimum", () => {
    expect(computeEtaMinutes({ lat: 0, lng: 0 }, { lat: 0, lng: 0 }, 5)).toBe(15);
    expect(computeEtaMinutes({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, 10)).toBe(455);
  });
});
