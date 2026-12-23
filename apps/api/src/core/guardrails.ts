import { createHash } from "node:crypto";

export interface GuardrailResult {
  allowed: boolean;
  code?: string;
  message?: string;
  meta?: any;
}

export type UserDiet = "veg" | "jain" | "eggetarian" | "nonveg";

export interface DietDish {
  isVeg: boolean;
  isJain: boolean;
  containsEgg: boolean;
}

export interface Location {
  lat: number;
  lng: number;
}

export interface CartHashItem {
  dishId: string;
  name: string;
  price: number;
  qty: number;
  isVeg: boolean;
  isJain: boolean;
  allergens: string[];
}

const allergenSynonyms: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  dairy: "dairy",
  milk: "dairy",
  milks: "dairy",
  lactose: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  wheats: "gluten",
  "tree nut": "nut",
  "tree nuts": "nut",
  tree_nut: "nut",
  "tree-nut": "nut",
  nut: "nut",
  nuts: "nut",
  almond: "nut",
  almonds: "nut",
  cashew: "nut",
  cashews: "nut",
  shellfish: "shellfish",
  shrimp: "shellfish",
  shrimps: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  egg: "egg",
  eggs: "egg",
  soy: "soy",
  soya: "soy",
};

const allergenTermsByCanonical = Object.entries(allergenSynonyms).reduce<Record<string, string[]>>((terms, [synonym, canonical]) => {
  terms[canonical] ??= [];
  terms[canonical].push(synonym.replace(/[_-]+/g, " "));
  return terms;
}, {});

export function normalizeAllergen(allergen: string): string {
  const normalized = allergen.trim().toLowerCase().replace(/\s+/g, " ");
  return allergenSynonyms[normalized] ?? normalized;
}

export function checkDiet(userDiet: UserDiet, dish: DietDish): GuardrailResult {
  const allowed =
    userDiet === "nonveg" ||
    (userDiet === "jain" && dish.isJain === true && dish.isVeg === true) ||
    (userDiet === "veg" && dish.isVeg === true && !dish.containsEgg) ||
    (userDiet === "eggetarian" && (dish.isVeg === true || dish.containsEgg === true));

  return allowed
    ? { allowed: true }
    : { allowed: false, code: "DIET_VIOLATION", message: `Dish does not meet the ${userDiet} diet requirement.`, meta: { diet: userDiet } };
}

export function checkAllergens(userAllergens: string[], dishAllergens: string[], dishName = ""): GuardrailResult {
  const normalizedUserAllergens = [...new Set(userAllergens.map(normalizeAllergen))];
  const normalizedDishAllergens = new Set(dishAllergens.map(normalizeAllergen));

  for (const allergen of normalizedUserAllergens) {
    if (normalizedDishAllergens.has(allergen)) {
      return { allowed: false, code: "ALLERGEN_CONFLICT", message: `Dish contains the allergen ${allergen}.`, meta: { allergen } };
    }

    const terms = allergenTermsByCanonical[allergen] ?? [allergen];
    const termPattern = new RegExp(`(?:^|[^a-z0-9])(?:${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?=$|[^a-z0-9])`, "i");
    if (termPattern.test(dishName.toLowerCase().replace(/[_-]+/g, " "))) {
      return { allowed: false, code: "ALLERGEN_CONFLICT", message: `Dish name suggests it contains the allergen ${allergen}.`, meta: { allergen, source: "dish_name" } };
    }
  }

  return { allowed: true };
}

export function checkRestaurantOpen(restaurant: { isOpen: boolean }): GuardrailResult {
  return restaurant.isOpen
    ? { allowed: true }
    : { allowed: false, code: "RESTAURANT_CLOSED", message: "This restaurant is currently closed." };
}

export function computeEtaMinutes(userLocation: Location, restaurantLocation: Location, maxDishPrepTime: number): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const latitudeDelta = radians(restaurantLocation.lat - userLocation.lat);
  const longitudeDelta = radians(restaurantLocation.lng - userLocation.lng);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(userLocation.lat)) *
      Math.cos(radians(restaurantLocation.lat)) *
      Math.sin(longitudeDelta / 2) ** 2;
  const distanceKm = 2 * earthRadiusKm * Math.asin(Math.sqrt(haversine));

  return Math.max(15, Math.round(distanceKm * 4 + maxDishPrepTime));
}

export function computeCartHash(userId: string, restaurantId: string | null, items: CartHashItem[], total: number): string {
  const sortedItems = items
    .map((item) => ({ ...item, allergens: [...item.allergens].map(normalizeAllergen).sort() }))
    .sort((left, right) => left.dishId.localeCompare(right.dishId) || JSON.stringify(left).localeCompare(JSON.stringify(right)));
  const canonical = JSON.stringify({ userId, restaurantId, items: sortedItems, total });
  return createHash("sha256").update(canonical).digest("hex");
}

export function checkBudgetThreshold(total: number, userDefaultBudget: number): GuardrailResult & {
  requiresHighBudgetAck: boolean;
  overDefaultBudget: boolean;
} {
  const requiresHighBudgetAck = total > 2000;
  const overDefaultBudget = total > userDefaultBudget;

  if (requiresHighBudgetAck) {
    return {
      allowed: false,
      code: "HIGH_BUDGET_CONFIRM_REQUIRED",
      message: "Order totals above ₹2,000 require explicit acknowledgement.",
      requiresHighBudgetAck,
      overDefaultBudget,
    };
  }

  if (overDefaultBudget) {
    return {
      allowed: true,
      code: "DEFAULT_BUDGET_EXCEEDED",
      message: "The total is above your default budget.",
      meta: { total, userDefaultBudget },
      requiresHighBudgetAck,
      overDefaultBudget,
    };
  }

  return { allowed: true, requiresHighBudgetAck, overDefaultBudget };
}
