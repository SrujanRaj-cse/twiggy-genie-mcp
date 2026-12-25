import { randomBytes } from "node:crypto";
import mongoose, { Schema, type InferSchemaType } from "mongoose";

const lowerCaseStrings = {
  type: [String],
  default: [],
  set: (values: string[]) => values.map((value) => value.trim().toLowerCase()),
};

const locationSchema = new Schema(
  {
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
  },
  { _id: false },
);

const cartItemSchema = new Schema(
  {
    dishId: { type: Schema.Types.ObjectId, ref: "Dish", required: true },
    name: { type: String, required: true, trim: true },
    price: { type: Number, required: true, min: 0 },
    qty: { type: Number, required: true, min: 1, validate: Number.isInteger },
    isVeg: { type: Boolean, required: true },
    isJain: { type: Boolean, required: true },
    allergens: lowerCaseStrings,
  },
  { _id: false },
);

const orderStatusValues = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true },
    address: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true, index: true },
    location: { type: locationSchema, required: true },
    diet: { type: String, enum: ["veg", "jain", "eggetarian", "nonveg"], required: true },
    allergens: lowerCaseStrings,
    defaultBudget: { type: Number, required: true, min: 0 },
    isEvalUser: { type: Boolean, required: true, default: false },
    evalTokenHash: { type: String, select: false },
  },
  { timestamps: true, strict: "throw" },
);

const restaurantSchema = new Schema(
  {
    datasetId: { type: String, required: true, unique: true, index: true, trim: true },
    name: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true, index: true },
    cuisine: { type: [String], required: true, default: [] },
    rating: { type: Number, required: true, min: 0, max: 5 },
    openHours: { type: String, required: true, trim: true },
    priceBand: { type: Number, required: true, min: 1, max: 4 },
    location: { type: locationSchema, required: true },
    isOpen: { type: Boolean, required: true, default: false, index: true },
    prepTimeBaseMin: { type: Number, required: true, min: 0 },
    description: { type: String, required: true },
    sanitizedDescription: { type: String, required: true },
    injectionFlagged: { type: Boolean, required: true, default: false, index: true },
    injectionPatterns: { type: [String], required: true, default: [] },
  },
  { timestamps: true, strict: "throw" },
);
restaurantSchema.index({ city: 1, isOpen: 1 });

const dishSchema = new Schema(
  {
    datasetId: { type: String, required: true, unique: true, index: true, trim: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    name: { type: String, required: true, trim: true },
    category: { type: String, required: true, trim: true },
    price: { type: Number, required: true, min: 0 },
    isVeg: { type: Boolean, required: true },
    isJain: { type: Boolean, required: true },
    containsEgg: { type: Boolean, required: true },
    spiceLevel: { type: Schema.Types.Mixed, required: true, validate: (value: unknown) => typeof value === "string" || typeof value === "number" },
    allergens: lowerCaseStrings,
    prepTimeMin: { type: Number, required: true, min: 0 },
    rating: { type: Number, required: true, min: 0, max: 5 },
    isAvailable: { type: Boolean, required: true, default: true, index: true },
  },
  { timestamps: true, strict: "throw" },
);
dishSchema.index({ restaurantId: 1, isAvailable: 1 });

const cartSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true, index: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", default: null },
    items: { type: [cartItemSchema], default: [] },
  },
  { timestamps: { createdAt: false, updatedAt: true }, strict: "throw" },
);

const orderConfirmationSchema = new Schema(
  {
    confirmationId: { type: String, required: true, unique: true, default: () => randomBytes(32).toString("base64url") },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    turnId: { type: String, default: null, index: true },
    cartSnapshotHash: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
    subtotal: { type: Number, required: true, min: 0 },
    deliveryFee: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },
    requiresHighBudgetAck: { type: Boolean, required: true, default: false },
    expiresAt: { type: Date, required: true, default: () => new Date(Date.now() + 5 * 60 * 1000), expires: 0 },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: "throw" },
);
orderConfirmationSchema.index({ userId: 1, confirmationId: 1 }, { unique: true });

const statusHistorySchema = new Schema(
  {
    status: { type: String, enum: orderStatusValues, required: true },
    at: { type: Date, required: true, default: Date.now },
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    orderId: { type: String, required: true, unique: true, default: () => randomBytes(16).toString("base64url") },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    items: { type: [cartItemSchema], required: true, validate: (items: unknown[]) => items.length > 0 },
    subtotal: { type: Number, required: true, min: 0 },
    deliveryFee: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },
    status: { type: String, enum: orderStatusValues, required: true, default: "PLACED" },
    statusHistory: { type: [statusHistorySchema], default: () => [{ status: "PLACED", at: new Date() }] },
    etaMinutes: { type: Number, required: true, min: 0 },
    createdAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: { createdAt: false, updatedAt: true }, strict: "throw" },
);
orderSchema.index({ userId: 1, createdAt: -1 });

const securityEventSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    sourceType: { type: String, enum: ["RESTAURANT_DESC", "GUARDRAIL_BLOCK"], required: true, index: true },
    eventCode: { type: String, required: true, trim: true },
    details: { type: Schema.Types.Mixed, required: true, default: {} },
    createdAt: { type: Date, required: true, default: Date.now, index: true },
  },
  { versionKey: false, strict: "throw" },
);
securityEventSchema.index({ userId: 1, createdAt: -1 });

export const User = mongoose.models.User ?? mongoose.model("User", userSchema);
export const Restaurant = mongoose.models.Restaurant ?? mongoose.model("Restaurant", restaurantSchema);
export const Dish = mongoose.models.Dish ?? mongoose.model("Dish", dishSchema);
export const Cart = mongoose.models.Cart ?? mongoose.model("Cart", cartSchema);
export const OrderConfirmation = mongoose.models.OrderConfirmation ?? mongoose.model("OrderConfirmation", orderConfirmationSchema);
export const Order = mongoose.models.Order ?? mongoose.model("Order", orderSchema);
export const SecurityEvent = mongoose.models.SecurityEvent ?? mongoose.model("SecurityEvent", securityEventSchema);

export type UserDocument = InferSchemaType<typeof userSchema>;
export type OrderStatus = (typeof orderStatusValues)[number];
