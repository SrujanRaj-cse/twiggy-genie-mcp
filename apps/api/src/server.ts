import mongoose from "mongoose";
import { app } from "./app.js";
import { env } from "./config/env.js";
import { startOrderSimulator } from "./services/order-lifecycle.js";

await mongoose.connect(env.MONGODB_URI);
startOrderSimulator();

app.listen(env.PORT, () => {
  console.log(`Twiggy + Genie API listening on port ${env.PORT}`);
});
