import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { Types } from "mongoose";
import { env } from "../config/env.js";

interface TokenPayload extends jwt.JwtPayload {
  sub: string;
}

export function signAccessToken(userId: Types.ObjectId | string): string {
  return jwt.sign({}, env.JWT_SECRET, { subject: String(userId), expiresIn: "7d" });
}

export function requireAuth(request: Request, response: Response, next: NextFunction) {
  const authorization = request.header("authorization");
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    response.status(401).json({ code: "AUTH_REQUIRED", message: "A bearer token is required." });
    return;
  }

  try {
    const payload = jwt.verify(match[1], env.JWT_SECRET) as TokenPayload;
    if (!Types.ObjectId.isValid(payload.sub)) throw new Error("Invalid token subject");
    request.user = { _id: new Types.ObjectId(payload.sub) };
    next();
  } catch {
    response.status(401).json({ code: "INVALID_TOKEN", message: "The bearer token is invalid or expired." });
  }
}

export function getAuthenticatedUserIdFromAuthorization(authorization: string | undefined): Types.ObjectId | null {
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  try {
    const payload = jwt.verify(match[1], env.JWT_SECRET) as TokenPayload;
    if (!Types.ObjectId.isValid(payload.sub)) return null;
    return new Types.ObjectId(payload.sub);
  } catch {
    return null;
  }
}

export function authenticatedUserId(request: Request): Types.ObjectId {
  if (!request.user) throw new Error("Authenticated user context is missing");
  return request.user._id;
}
