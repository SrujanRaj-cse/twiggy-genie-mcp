import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  MONGODB_URI: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  PORT: z.coerce.number().int().positive().default(3000),
  LLM_API_KEY: z.string().optional().default(""),
});

export const env = envSchema.parse(process.env);
