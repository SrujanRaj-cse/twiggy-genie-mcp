import { EventEmitter } from "node:events";
import { Order, type OrderStatus } from "../models/schemas.js";

const transitions: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
  OUT_FOR_DELIVERY: "DELIVERED",
};

export const orderEvents = new EventEmitter();
let simulatorTimer: NodeJS.Timeout | undefined;
let simulatorBusy = false;

export async function advanceOrderStatuses(): Promise<void> {
  if (simulatorBusy) return;
  simulatorBusy = true;
  try {
    const orders = await Order.find({ status: { $in: Object.keys(transitions) } }).select("_id orderId status").lean();
    for (const order of orders) {
      const nextStatus = transitions[order.status as OrderStatus];
      if (!nextStatus) continue;
      const changedAt = new Date();
      const updated = await Order.findOneAndUpdate(
        { _id: order._id, status: order.status },
        { $set: { status: nextStatus }, $push: { statusHistory: { status: nextStatus, at: changedAt } } },
        { new: true },
      );
      if (updated) orderEvents.emit(String(updated._id), { status: updated.status, at: changedAt });
    }
  } finally {
    simulatorBusy = false;
  }
}

export function startOrderSimulator(): void {
  if (simulatorTimer) return;
  simulatorTimer = setInterval(() => {
    void advanceOrderStatuses().catch((error: unknown) => console.error("Order lifecycle simulator failed", error));
  }, 15_000);
  simulatorTimer.unref();
}
