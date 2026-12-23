import express from "express";
import { ZodError } from "zod";
import { authRouter, evalRouter } from "./routes/auth.js";
import { commerceRouter } from "./routes/commerce.js";
import { ordersRouter } from "./routes/orders.js";
import { handleMcpRequest } from "./routes/mcp.js";
import { genieChat } from "./routes/genie.js";

export const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

app.all("/mcp", (request, response) => {
  void handleMcpRequest(request, response);
});

app.post("/api/genie/chat", (request, response) => {
  void genieChat(request, response);
});

app.get("/api/health", (_request, response) => {
  response.status(200).json({ status: "ok" });
});

app.use("/api/auth", authRouter);
app.use("/api/eval", evalRouter);
app.use("/api", commerceRouter);
app.use("/api", ordersRouter);

app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  if (error instanceof ZodError) {
    response.status(400).json({ code: "VALIDATION_ERROR", message: "Request validation failed.", meta: error.flatten() });
    return;
  }
  if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
    response.status(409).json({ code: "DUPLICATE_RESOURCE", message: "A record with this value already exists." });
    return;
  }
  if (typeof error === "object" && error !== null && "status" in error && typeof error.status === "number") {
    response.status(error.status).json({ code: "code" in error ? error.code : "REQUEST_FAILED", message: error instanceof Error ? error.message : "Request failed." });
    return;
  }
  console.error("Unhandled API error", error);
  response.status(500).json({ code: "INTERNAL_ERROR", message: "An unexpected error occurred." });
});
