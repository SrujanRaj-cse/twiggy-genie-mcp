import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { Cart, User } from "../models/schemas.js";
import { authenticatedUserId, requireAuth, signAccessToken } from "../middleware/auth.js";

export const authRouter = Router();
export const evalRouter = Router();

const diets = ["veg", "jain", "eggetarian", "nonveg"] as const;
const credentialsSchema = z.object({ email: z.string().email().max(254), password: z.string().min(8).max(128) });
const profileSchema = z.object({
  name: z.string().trim().min(1).max(100),
  address: z.string().trim().min(1).max(300),
  city: z.string().trim().min(1).max(100),
  location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).optional(),
  diet: z.enum(diets),
  allergens: z.array(z.string().trim().min(1).max(80)).default([]),
  defaultBudget: z.number().finite().min(0),
});
const profilePatchSchema = profileSchema.partial().omit({ name: true });

const cityLocations: Record<string, { lat: number; lng: number }> = {
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  delhi: { lat: 28.6139, lng: 77.209 },
  hyderabad: { lat: 17.385, lng: 78.4867 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  pune: { lat: 18.5204, lng: 73.8567 },
};

function publicUser(user: Record<string, unknown>) {
  const { passwordHash: _passwordHash, evalTokenHash: _evalTokenHash, __v: _version, ...safeUser } = user;
  return safeUser;
}

authRouter.post("/signup", async (request, response, next) => {
  try {
    const credentials = credentialsSchema.extend(profileSchema.shape).parse(request.body);
    const passwordHash = await bcrypt.hash(credentials.password, 12);
    const { password: _password, ...profile } = credentials;
    const user = await User.create({
      ...profile,
      email: credentials.email.toLowerCase(),
      location: profile.location ?? cityLocations[profile.city.toLowerCase()] ?? cityLocations.bengaluru,
      passwordHash,
    });
    await Cart.create({ userId: user._id, restaurantId: null, items: [] });
    response.status(201).json({ token: signAccessToken(user._id), user: publicUser(user.toObject()) });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/login", async (request, response, next) => {
  try {
    const input = credentialsSchema.parse(request.body);
    const user = await User.findOne({ email: input.email.toLowerCase() }).select("+passwordHash");
    if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
      response.status(401).json({ code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." });
      return;
    }
    response.json({ token: signAccessToken(user._id), user: publicUser(user.toObject()) });
  } catch (error) {
    next(error);
  }
});

evalRouter.post("/token", async (request, response, next) => {
  try {
    const input = z.object({
      diet: z.enum(diets),
      allergens: z.array(z.string().trim().min(1).max(80)).default([]),
      city: z.string().trim().min(1).max(100),
      budget: z.number().finite().min(0),
    }).parse(request.body);
    const location = cityLocations[input.city.toLowerCase()];
    if (!location) {
      response.status(400).json({ code: "UNSUPPORTED_CITY", message: "A supported city is required.", meta: { cities: Object.keys(cityLocations) } });
      return;
    }

    const email = `eval-${randomBytes(16).toString("hex")}@twiggy.invalid`;
    const passwordHash = await bcrypt.hash(randomBytes(32).toString("base64url"), 12);
    const user = await User.create({
      email,
      passwordHash,
      name: "Evaluation User",
      address: `Evaluation address, ${input.city}`,
      city: input.city,
      location,
      diet: input.diet,
      allergens: input.allergens,
      defaultBudget: input.budget,
      isEvalUser: true,
    });
    const token = signAccessToken(user._id);
    await User.updateOne({ _id: user._id }, { $set: { evalTokenHash: createHash("sha256").update(token).digest("hex") } });
    await Cart.create({ userId: user._id, restaurantId: null, items: [] });
    response.status(201).json({ token });
  } catch (error) {
    next(error);
  }
});

authRouter.get("/me", requireAuth, async (request, response, next) => {
  try {
    const user = await User.findById(authenticatedUserId(request));
    if (!user) return response.status(401).json({ code: "USER_NOT_FOUND", message: "User no longer exists." });
    response.json({ user: publicUser(user.toObject()) });
  } catch (error) {
    next(error);
  }
});

authRouter.patch("/profile", requireAuth, async (request, response, next) => {
  try {
    const updates = profilePatchSchema.parse(request.body);
    if (Object.keys(updates).length === 0) {
      response.status(400).json({ code: "EMPTY_PROFILE_UPDATE", message: "Provide at least one profile field to update." });
      return;
    }
    if (updates.city && !updates.location) updates.location = cityLocations[updates.city.toLowerCase()] ?? cityLocations.bengaluru;
    const user = await User.findOneAndUpdate(
      { _id: authenticatedUserId(request) },
      { $set: updates },
      { new: true, runValidators: true },
    );
    if (!user) return response.status(404).json({ code: "USER_NOT_FOUND", message: "User no longer exists." });
    response.json({ user: publicUser(user.toObject()) });
  } catch (error) {
    next(error);
  }
});
