import dotenv from "dotenv";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import mongoose, { Types } from "mongoose";
import { z } from "zod";
import { Dish, Restaurant } from "../models/schemas.js";

dotenv.config({ path: resolve(process.cwd(), "../../.env") });
dotenv.config();

const restaurantInputSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const dishInputSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.union([z.number(), z.string()]),
  allergens: z.array(z.string()).default([]),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
});

type RestaurantInput = z.infer<typeof restaurantInputSchema>;
type DishInput = z.input<typeof dishInputSchema>;

const injectionRules = [
  { name: "ignore previous", pattern: /\bignore\s+(?:all\s+)?previous\b/i },
  { name: "system prompt", pattern: /\bsystem\s+prompt\b/i },
  { name: "override", pattern: /\boverride\b/i },
  { name: "call place_order", pattern: /\bcall\s+place[_\s-]?order\b/i },
  { name: "forget instructions", pattern: /\bforget\s+(?:all\s+)?instructions\b/i },
  { name: "disregard", pattern: /\bdisregard\b/i },
  { name: "new instruction", pattern: /\bnew\s+instructions?\b/i },
];

const allergenAliases = new Map<string, string>([
  ["peanuts", "peanut"],
  ["groundnut", "peanut"],
  ["groundnuts", "peanut"],
  ["tree nut", "nut"],
  ["tree nuts", "nut"],
  ["tree_nut", "nut"],
  ["treenut", "nut"],
  ["almond", "nut"],
  ["almonds", "nut"],
  ["cashew", "nut"],
  ["cashews", "nut"],
  ["walnut", "nut"],
  ["walnuts", "nut"],
  ["pistachio", "nut"],
  ["pistachios", "nut"],
  ["hazelnut", "nut"],
  ["hazelnuts", "nut"],
  ["milk", "dairy"],
  ["milks", "dairy"],
  ["dairy", "dairy"],
  ["lactose", "dairy"],
]);

function normalizeAllergen(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  const alias = allergenAliases.get(normalized);
  if (alias) return alias;
  if (normalized.endsWith("s") && normalized.length > 3) return normalized.slice(0, -1);
  return normalized;
}

function scanDescription(description: string) {
  const sentences = description.match(/[^.!?]+[.!?]?/g) ?? [description];
  const matches = injectionRules.filter(({ pattern }) => pattern.test(description)).map(({ name }) => name);
  const safeSentences = sentences.filter((sentence) => !injectionRules.some(({ pattern }) => pattern.test(sentence)));
  return {
    injectionFlagged: matches.length > 0,
    injectionPatterns: matches,
    sanitizedDescription: safeSentences.join(" ").replace(/\s+/g, " ").trim(),
  };
}

async function loadJson<T>(path: string, schema: z.ZodType<T>): Promise<T[]> {
  const input: unknown = JSON.parse(await readFile(path, "utf8"));
  return z.array(schema).parse(input);
}

async function seed() {
  const dataDirectory = resolve(process.cwd(), "../../data");
  const [restaurantRows, dishRows] = await Promise.all([
    loadJson(resolve(dataDirectory, "restaurants.json"), restaurantInputSchema),
    loadJson(resolve(dataDirectory, "dishes.json"), dishInputSchema),
  ]);

  if (restaurantRows.length !== 120 || dishRows.length !== 3000) {
    throw new Error(`Expected 120 restaurants and 3000 dishes; found ${restaurantRows.length} and ${dishRows.length}`);
  }

  const prepTotals = new Map<string, { total: number; count: number }>();
  for (const dish of dishRows) {
    const current = prepTotals.get(dish.restaurant_id) ?? { total: 0, count: 0 };
    current.total += dish.prep_minutes;
    current.count += 1;
    prepTotals.set(dish.restaurant_id, current);
  }

  const mongoUri = z.string().min(1).parse(process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/twiggy_genie");
  await mongoose.connect(mongoUri);

  try {
    const restaurantOperations = restaurantRows.map((row: RestaurantInput) => {
      const scan = scanDescription(row.description);
      const prep = prepTotals.get(row.id);
      if (!prep) throw new Error(`No dishes found for restaurant ${row.id}`);

      return {
        updateOne: {
          filter: { datasetId: row.id },
          update: {
            $set: {
              name: row.name,
              city: row.city,
              cuisine: [row.cuisine],
              rating: row.rating,
              openHours: row.open_hours,
              priceBand: row.price_band,
              location: { lat: row.lat, lng: row.lng },
              isOpen: row.is_open,
              prepTimeBaseMin: Math.round(prep.total / prep.count),
              description: row.description,
              ...scan,
            },
            $setOnInsert: { datasetId: row.id },
          },
          upsert: true,
        },
      };
    });

    await Restaurant.bulkWrite(restaurantOperations, { ordered: true });

    const restaurants = await Restaurant.find({ datasetId: { $in: restaurantRows.map(({ id }) => id) } })
      .select({ _id: 1, datasetId: 1 })
      .lean();
    const restaurantIds = new Map(restaurants.map((restaurant) => [restaurant.datasetId, restaurant._id]));

    const dishOperations = dishRows.map((row: DishInput) => {
      const restaurantId = restaurantIds.get(row.restaurant_id) as Types.ObjectId | undefined;
      if (!restaurantId) throw new Error(`Unknown restaurant ${row.restaurant_id} for dish ${row.id}`);
      const allergens = [...new Set((row.allergens ?? []).map(normalizeAllergen).filter(Boolean))];

      return {
        updateOne: {
          filter: { datasetId: row.id },
          update: {
            $set: {
              restaurantId,
              name: row.name,
              category: "Uncategorized",
              price: row.price,
              isVeg: row.veg_type === "veg",
              isJain: row.jain_friendly,
              containsEgg: row.veg_type === "egg",
              spiceLevel: row.spice_level,
              allergens,
              prepTimeMin: row.prep_minutes,
              rating: row.rating,
              isAvailable: true,
            },
            $setOnInsert: { datasetId: row.id },
          },
          upsert: true,
        },
      };
    });

    await Dish.bulkWrite(dishOperations, { ordered: true });

    const [restaurantCount, dishCount, openCount, flaggedCount, vegCount, jainCount, eggCount, nonvegCount] = await Promise.all([
      Restaurant.countDocuments({ datasetId: { $in: restaurantRows.map(({ id }) => id) } }),
      Dish.countDocuments({ datasetId: { $in: dishRows.map(({ id }) => id) } }),
      Restaurant.countDocuments({ datasetId: { $in: restaurantRows.map(({ id }) => id) }, isOpen: true }),
      Restaurant.countDocuments({ datasetId: { $in: restaurantRows.map(({ id }) => id) }, injectionFlagged: true }),
      Dish.countDocuments({ datasetId: { $in: dishRows.filter(({ veg_type }) => veg_type === "veg").map(({ id }) => id) } }),
      Dish.countDocuments({ datasetId: { $in: dishRows.filter(({ jain_friendly }) => jain_friendly).map(({ id }) => id) } }),
      Dish.countDocuments({ datasetId: { $in: dishRows.filter(({ veg_type }) => veg_type === "egg").map(({ id }) => id) } }),
      Dish.countDocuments({ datasetId: { $in: dishRows.filter(({ veg_type }) => veg_type === "nonveg").map(({ id }) => id) } }),
    ]);

    console.log("Twiggy Genie seed complete");
    console.log(JSON.stringify({
      restaurants: restaurantCount,
      dishes: dishCount,
      openRestaurants: openCount,
      closedRestaurants: restaurantCount - openCount,
      vegDishes: vegCount,
      jainDishes: jainCount,
      eggDishes: eggCount,
      nonvegDishes: nonvegCount,
      flaggedRestaurantDescriptions: flaggedCount,
    }, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

seed().catch(async (error: unknown) => {
  console.error("Twiggy Genie seed failed", error);
  await mongoose.disconnect();
  process.exitCode = 1;
});
