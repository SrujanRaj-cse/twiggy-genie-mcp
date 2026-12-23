import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { checkRestaurantOpen, computeCartHash, computeEtaMinutes, checkBudgetThreshold } from "../core/guardrails.js";
import { authenticatedUserId, requireAuth } from "../middleware/auth.js";
import { Cart, Dish, Order, OrderConfirmation, Restaurant, User } from "../models/schemas.js";
import { calculateCartTotals } from "./commerce.js";
import { orderEvents } from "../services/order-lifecycle.js";

export const ordersRouter = Router();
ordersRouter.use(requireAuth);

function snapshotItems(items: Array<{
  dishId: Types.ObjectId;
  name: string;
  price: number;
  qty: number;
  isVeg: boolean;
  isJain: boolean;
  allergens: string[];
}>) {
  return items.map((item) => ({
    dishId: String(item.dishId),
    name: item.name,
    price: item.price,
    qty: item.qty,
    isVeg: item.isVeg,
    isJain: item.isJain,
    allergens: item.allergens,
  }));
}

ordersRouter.post("/orders/preview", async (request, response, next) => {
  try {
    const userId = authenticatedUserId(request);
    const cart = await Cart.findOne({ userId });
    if (!cart || cart.items.length === 0 || !cart.restaurantId) {
      return response.status(400).json({ code: "CART_EMPTY", message: "Add items to your cart before previewing an order." });
    }
    const restaurant = await Restaurant.findById(cart.restaurantId);
    if (!restaurant) return response.status(400).json({ code: "RESTAURANT_NOT_FOUND", message: "Cart restaurant is unavailable." });
    const openCheck = checkRestaurantOpen(restaurant);
    if (!openCheck.allowed) return response.status(400).json(openCheck);

    const items = snapshotItems(cart.items);
    const totals = calculateCartTotals(items);
    const cartSnapshotHash = computeCartHash(String(userId), String(cart.restaurantId), items, totals.total);
    const user = await User.findById(userId).select("defaultBudget");
    if (!user) return response.status(401).json({ code: "USER_NOT_FOUND", message: "User no longer exists." });
    const budgetCheck = checkBudgetThreshold(totals.total, user.defaultBudget);
    const confirmation = await OrderConfirmation.create({
      userId,
      cartSnapshotHash,
      ...totals,
      requiresHighBudgetAck: budgetCheck.requiresHighBudgetAck,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    });
    response.status(201).json({
      confirmationId: confirmation.confirmationId,
      ...totals,
      requiresHighBudgetAck: budgetCheck.requiresHighBudgetAck,
      overDefaultBudget: budgetCheck.overDefaultBudget,
      expiresAt: confirmation.expiresAt,
    });
  } catch (error) {
    next(error);
  }
});

ordersRouter.post("/orders", async (request, response, next) => {
  const session = await Order.startSession();
  try {
    const input = z.object({
      confirmationId: z.string().min(20),
      highBudgetAck: z.boolean().optional().default(false),
    }).parse(request.body);
    const userId = authenticatedUserId(request);
    let createdOrder: unknown;

    await session.withTransaction(async () => {
      const cart = await Cart.findOne({ userId }).session(session);
      if (!cart || cart.items.length === 0 || !cart.restaurantId) throw Object.assign(new Error("Cart is empty."), { status: 400, code: "CART_EMPTY" });
      const restaurant = await Restaurant.findById(cart.restaurantId).session(session);
      if (!restaurant) throw Object.assign(new Error("Cart restaurant is unavailable."), { status: 400, code: "RESTAURANT_NOT_FOUND" });
      const openCheck = checkRestaurantOpen(restaurant);
      if (!openCheck.allowed) throw Object.assign(new Error(openCheck.message), { status: 400, code: openCheck.code });

      const items = snapshotItems(cart.items as unknown as Array<{
        dishId: Types.ObjectId;
        name: string;
        price: number;
        qty: number;
        isVeg: boolean;
        isJain: boolean;
        allergens: string[];
      }>);
      const totals = calculateCartTotals(items);
      const snapshotHash = computeCartHash(String(userId), String(cart.restaurantId), items, totals.total);
      const confirmation = await OrderConfirmation.findOne({
        confirmationId: input.confirmationId,
        userId,
        usedAt: null,
        expiresAt: { $gt: new Date() },
      }).session(session);
      if (!confirmation) throw Object.assign(new Error("Confirmation is invalid, expired, or already used."), { status: 400, code: "CONFIRMATION_INVALID" });
      if (confirmation.cartSnapshotHash !== snapshotHash) throw Object.assign(new Error("Cart changed after preview; preview the order again."), { status: 409, code: "CART_SNAPSHOT_MISMATCH" });
      if (confirmation.requiresHighBudgetAck && !input.highBudgetAck) {
        throw Object.assign(new Error("Explicit acknowledgement is required for totals above ₹2,000."), { status: 400, code: "HIGH_BUDGET_CONFIRM_REQUIRED" });
      }

      const used = await OrderConfirmation.findOneAndUpdate(
        { _id: confirmation._id, userId, usedAt: null, expiresAt: { $gt: new Date() }, cartSnapshotHash: snapshotHash },
        { $set: { usedAt: new Date() } },
        { new: true, session },
      );
      if (!used) throw Object.assign(new Error("Confirmation was already used or expired."), { status: 409, code: "CONFIRMATION_ALREADY_USED" });

      const user = await User.findById(userId).session(session);
      if (!user) throw Object.assign(new Error("User no longer exists."), { status: 401, code: "USER_NOT_FOUND" });
      const cartItems = cart.items as unknown as Array<{ dishId: Types.ObjectId; name: string; price: number; qty: number; isVeg: boolean; isJain: boolean; allergens: string[] }>;
      const dishes = await Dish.find({ _id: { $in: cartItems.map((item) => item.dishId) } }).select("prepTimeMin").session(session).lean();
      const maxPrepTime = Math.max(restaurant.prepTimeBaseMin, ...dishes.map((dish) => dish.prepTimeMin));
      const etaMinutes = computeEtaMinutes(user.location, restaurant.location, maxPrepTime);
      const [order] = await Order.create([{
        userId,
        restaurantId: restaurant._id,
        items: cartItems.map((item) => ({
          dishId: item.dishId,
          name: item.name,
          price: item.price,
          qty: item.qty,
          isVeg: item.isVeg,
          isJain: item.isJain,
          allergens: item.allergens,
        })),
        ...totals,
        status: "PLACED",
        statusHistory: [{ status: "PLACED", at: new Date() }],
        etaMinutes,
      }], { session });
      cart.restaurantId = null;
      cart.items = [];
      await cart.save({ session });
      createdOrder = order;
    });

    response.status(201).json({ order: createdOrder });
  } catch (error) {
    next(error);
  } finally {
    await session.endSession();
  }
});

ordersRouter.get("/orders", async (request, response, next) => {
  try {
    const orders = await Order.find({ userId: authenticatedUserId(request) }).sort({ createdAt: -1 }).lean();
    response.json({ orders });
  } catch (error) {
    next(error);
  }
});

ordersRouter.get("/orders/:orderId", async (request, response, next) => {
  try {
    const order = await Order.findOne({ userId: authenticatedUserId(request), orderId: request.params.orderId }).lean();
    if (!order) return response.status(404).json({ code: "ORDER_NOT_FOUND", message: "Order not found." });
    response.json({ order });
  } catch (error) {
    next(error);
  }
});

ordersRouter.post("/orders/:orderId/cancel", async (request, response, next) => {
  try {
    const userId = authenticatedUserId(request);
    const order = await Order.findOneAndUpdate(
      { userId, orderId: request.params.orderId, status: { $in: ["PLACED", "ACCEPTED", "PREPARING"] } },
      { $set: { status: "CANCELLED" }, $push: { statusHistory: { status: "CANCELLED", at: new Date() } } },
      { new: true },
    );
    if (!order) {
      const existing = await Order.findOne({ userId, orderId: request.params.orderId }).select("status");
      if (!existing) return response.status(404).json({ code: "ORDER_NOT_FOUND", message: "Order not found." });
      return response.status(400).json({ code: "ORDER_NOT_CANCELLABLE", message: "Orders cannot be cancelled after they are out for delivery." });
    }
    orderEvents.emit(String(order._id), { status: order.status, at: new Date() });
    response.json({ order });
  } catch (error) {
    next(error);
  }
});

ordersRouter.get("/orders/:orderId/stream", async (request, response, next) => {
  try {
    const order = await Order.findOne({ userId: authenticatedUserId(request), orderId: request.params.orderId }).select("_id status statusHistory");
    if (!order) return response.status(404).json({ code: "ORDER_NOT_FOUND", message: "Order not found." });
    response.status(200);
    response.setHeader("Content-Type", "text/event-stream");
    response.setHeader("Cache-Control", "no-cache, no-transform");
    response.setHeader("Connection", "keep-alive");
    response.flushHeaders();
    response.write(`event: status\ndata: ${JSON.stringify({ status: order.status, at: order.statusHistory.at(-1)?.at })}\n\n`);
    const listener = (event: { status: string; at: Date }) => {
      response.write(`event: status\ndata: ${JSON.stringify(event)}\n\n`);
      if (["DELIVERED", "CANCELLED"].includes(event.status)) response.end();
    };
    const eventKey = String(order._id);
    orderEvents.on(eventKey, listener);
    const heartbeat = setInterval(() => response.write(": keep-alive\n\n"), 15_000);
    request.on("close", () => {
      clearInterval(heartbeat);
      orderEvents.off(eventKey, listener);
      if (!response.writableEnded) response.end();
    });
  } catch (error) {
    next(error);
  }
});
