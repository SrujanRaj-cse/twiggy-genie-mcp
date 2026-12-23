import { Router } from "express";
import mongoose, { Types } from "mongoose";
import { z } from "zod";
import { checkAllergens, checkDiet, checkRestaurantOpen, computeEtaMinutes } from "../core/guardrails.js";
import { authenticatedUserId, requireAuth } from "../middleware/auth.js";
import { Cart, Dish, Restaurant, User } from "../models/schemas.js";

export const commerceRouter = Router();
commerceRouter.use(requireAuth);

function queryBoolean(value: unknown): boolean | undefined {
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

function escapedRegex(value: string): RegExp {
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

async function resolveRestaurant(id: string) {
  return Types.ObjectId.isValid(id)
    ? Restaurant.findById(id)
    : Restaurant.findOne({ datasetId: id });
}

commerceRouter.get("/restaurants", async (request, response, next) => {
  try {
    const userId = authenticatedUserId(request);
    const user = await User.findById(userId);
    if (!user) return response.status(401).json({ code: "USER_NOT_FOUND", message: "User no longer exists." });
    const filter = z.object({
      city: z.string().trim().optional(),
      q: z.string().trim().max(120).optional(),
      cuisine: z.string().trim().optional(),
      maxPrice: z.coerce.number().nonnegative().optional(),
      minRating: z.coerce.number().min(0).max(5).optional(),
      vegOnly: z.string().optional(),
      jainOnly: z.string().optional(),
      maxEta: z.coerce.number().positive().optional(),
      openOnly: z.string().optional(),
    }).parse(request.query);
    const restaurantFilter: Record<string, unknown> = {
      city: filter.city ? escapedRegex(filter.city) : escapedRegex(user.city),
    };
    if (filter.q) {
      const search = escapedRegex(filter.q);
      restaurantFilter.$or = [{ name: search }, { city: search }, { cuisine: search }, { sanitizedDescription: search }];
    }
    if (filter.cuisine) restaurantFilter.cuisine = escapedRegex(filter.cuisine);
    if (filter.minRating !== undefined) restaurantFilter.rating = { $gte: filter.minRating };
    const openOnly = queryBoolean(filter.openOnly);
    if (openOnly !== undefined) restaurantFilter.isOpen = openOnly;

    const restaurants = await Restaurant.find(restaurantFilter).lean();
    if (restaurants.length === 0) return response.json({ restaurants: [] });

    const dishFilter: Record<string, unknown> = {
      restaurantId: { $in: restaurants.map((restaurant) => restaurant._id) },
      isAvailable: true,
    };
    const vegOnly = queryBoolean(filter.vegOnly);
    const jainOnly = queryBoolean(filter.jainOnly);
    if (vegOnly) dishFilter.isVeg = true;
    if (jainOnly) dishFilter.isJain = true;
    const dishRows = await Dish.aggregate([
      { $match: dishFilter },
      {
        $group: {
          _id: "$restaurantId",
          maxPrepTime: { $max: "$prepTimeMin" },
          lowestPrice: { $min: "$price" },
          matchingDishes: { $sum: 1 },
        },
      },
    ]);
    const dishesByRestaurant = new Map(dishRows.map((row) => [String(row._id), row]));
    const results = restaurants.flatMap((restaurant) => {
      const dishSummary = dishesByRestaurant.get(String(restaurant._id));
      if (!dishSummary || (filter.maxPrice !== undefined && dishSummary.lowestPrice > filter.maxPrice)) return [];
      const etaMinutes = computeEtaMinutes(user.location, restaurant.location, dishSummary.maxPrepTime);
      if (filter.maxEta !== undefined && etaMinutes > filter.maxEta) return [];
      return [{ ...restaurant, etaMinutes }];
    });
    response.json({ restaurants: results });
  } catch (error) {
    next(error);
  }
});

commerceRouter.get("/restaurants/:id/menu", async (request, response, next) => {
  try {
    const restaurant = await resolveRestaurant(request.params.id);
    if (!restaurant) return response.status(404).json({ code: "RESTAURANT_NOT_FOUND", message: "Restaurant not found." });
    const filter = z.object({
      spice: z.coerce.number().min(1).max(5).optional(),
      maxPrice: z.coerce.number().nonnegative().optional(),
      safeForMe: z.enum(["true", "false"]).optional(),
    }).parse(request.query);
    const dishFilter: Record<string, unknown> = { restaurantId: restaurant._id, isAvailable: true };
    if (filter.maxPrice !== undefined) dishFilter.price = { $lte: filter.maxPrice };
    if (filter.spice !== undefined) dishFilter.spiceLevel = { $lte: filter.spice };
    let dishes = await Dish.find(dishFilter).lean();

    if (filter.safeForMe === "true") {
      const user = await User.findById(authenticatedUserId(request));
      if (!user) return response.status(401).json({ code: "USER_NOT_FOUND", message: "User no longer exists." });
      dishes = dishes.filter((dish) =>
        checkDiet(user.diet, { isVeg: dish.isVeg, isJain: dish.isJain, containsEgg: dish.containsEgg }).allowed &&
        checkAllergens(user.allergens, dish.allergens, dish.name).allowed,
      );
    }
    response.json({ restaurant, dishes });
  } catch (error) {
    next(error);
  }
});

commerceRouter.get("/cart", async (request, response, next) => {
  try {
    const cart = await Cart.findOne({ userId: authenticatedUserId(request) }).populate("restaurantId").lean();
    response.json({ cart: cart ?? { userId: authenticatedUserId(request), restaurantId: null, items: [] } });
  } catch (error) {
    next(error);
  }
});

commerceRouter.post("/cart/items", async (request, response, next) => {
  try {
    const input = z.object({ dishId: z.string().min(1), qty: z.number().int().min(1).max(50).default(1) }).parse(request.body);
    const userId = authenticatedUserId(request);
    const user = await User.findById(userId);
    if (!user) return response.status(401).json({ code: "USER_NOT_FOUND", message: "User no longer exists." });
    const dish = Types.ObjectId.isValid(input.dishId)
      ? await Dish.findById(input.dishId)
      : await Dish.findOne({ datasetId: input.dishId });
    if (!dish || !dish.isAvailable) return response.status(404).json({ code: "DISH_UNAVAILABLE", message: "Dish is unavailable." });
    const restaurant = await Restaurant.findById(dish.restaurantId);
    if (!restaurant) return response.status(404).json({ code: "RESTAURANT_NOT_FOUND", message: "Restaurant not found." });
    const openCheck = checkRestaurantOpen(restaurant);
    if (!openCheck.allowed) return response.status(400).json(openCheck);
    const dietCheck = checkDiet(user.diet, dish);
    if (!dietCheck.allowed) return response.status(400).json(dietCheck);
    const allergenCheck = checkAllergens(user.allergens, dish.allergens, dish.name);
    if (!allergenCheck.allowed) return response.status(400).json(allergenCheck);

    const cart = await Cart.findOneAndUpdate(
      { userId },
      { $setOnInsert: { userId, restaurantId: restaurant._id, items: [] } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    if (cart.restaurantId && !cart.restaurantId.equals(restaurant._id)) {
      return response.status(400).json({ allowed: false, code: "CART_RESTAURANT_MISMATCH", message: "A cart can contain dishes from only one restaurant." });
    }
    cart.restaurantId = restaurant._id;
    const existingItem = cart.items.find((item: { dishId: Types.ObjectId; qty: number }) => item.dishId.equals(dish._id));
    if (existingItem) existingItem.qty += input.qty;
    else cart.items.push({
      dishId: dish._id,
      name: dish.name,
      price: dish.price,
      qty: input.qty,
      isVeg: dish.isVeg,
      isJain: dish.isJain,
      allergens: dish.allergens,
    });
    await cart.save();
    response.status(201).json({ cart });
  } catch (error) {
    next(error);
  }
});

commerceRouter.patch("/cart/items/:dishId", async (request, response, next) => {
  try {
    const { qty } = z.object({ qty: z.number().int().min(1).max(50) }).parse(request.body);
    const userId = authenticatedUserId(request);
    const dish = Types.ObjectId.isValid(request.params.dishId)
      ? await Dish.findById(request.params.dishId).select("_id")
      : await Dish.findOne({ datasetId: request.params.dishId }).select("_id");
    if (!dish) return response.status(404).json({ code: "DISH_NOT_FOUND", message: "Dish not found." });
    const cart = await Cart.findOne({ userId });
    const item = cart?.items.find((entry: { dishId: Types.ObjectId; qty: number }) => entry.dishId.equals(dish._id));
    if (!cart || !item) return response.status(404).json({ code: "CART_ITEM_NOT_FOUND", message: "Cart item not found." });
    item.qty = qty;
    await cart.save();
    response.json({ cart });
  } catch (error) {
    next(error);
  }
});

commerceRouter.delete("/cart/items/:dishId", async (request, response, next) => {
  try {
    const userId = authenticatedUserId(request);
    const dish = Types.ObjectId.isValid(request.params.dishId)
      ? await Dish.findById(request.params.dishId).select("_id")
      : await Dish.findOne({ datasetId: request.params.dishId }).select("_id");
    if (!dish) return response.status(404).json({ code: "DISH_NOT_FOUND", message: "Dish not found." });
    const cart = await Cart.findOneAndUpdate(
      { userId },
      { $pull: { items: { dishId: dish._id } } },
      { new: true },
    );
    if (!cart) return response.status(404).json({ code: "CART_NOT_FOUND", message: "Cart not found." });
    if (cart.items.length === 0) cart.restaurantId = null;
    await cart.save();
    response.json({ cart });
  } catch (error) {
    next(error);
  }
});

commerceRouter.delete("/cart", async (request, response, next) => {
  try {
    const cart = await Cart.findOneAndUpdate(
      { userId: authenticatedUserId(request) },
      { $set: { restaurantId: null, items: [] } },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    response.json({ cart });
  } catch (error) {
    next(error);
  }
});

export function calculateCartTotals(items: Array<{ price: number; qty: number }>) {
  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const deliveryFee = items.length ? 40 : 0;
  return { subtotal, deliveryFee, total: subtotal + deliveryFee };
}

export function isObjectId(value: string): boolean {
  return mongoose.isValidObjectId(value);
}
