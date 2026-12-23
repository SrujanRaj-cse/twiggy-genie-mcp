import { createHash } from "node:crypto";

export interface CartSnapshotItem {
  dishId: string;
  name: string;
  price: number;
  qty: number;
  isVeg: boolean;
  isJain: boolean;
  allergens: string[];
}

export interface CartSnapshotInput {
  userId: string;
  restaurantId: string | null;
  items: CartSnapshotItem[];
  total: number;
}

export function hashCartSnapshot(snapshot: CartSnapshotInput): string {
  const canonical = {
    userId: snapshot.userId,
    restaurantId: snapshot.restaurantId,
    items: [...snapshot.items]
      .map((item) => ({ ...item, allergens: [...item.allergens].map((allergen) => allergen.toLowerCase()).sort() }))
      .sort((left, right) => left.dishId.localeCompare(right.dishId)),
    total: snapshot.total,
  };

  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
