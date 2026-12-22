import express from "express";
import { createAuth } from "./routes/auth.routes";
import sourceRoutes from "./routes/source.routes";
import conversationRoutes from "./routes/conversation.routes";
import lifeRoutes from "./routes/life.routes";
import trackerRoutes from "./routes/tracker.routes";
import { createCompareRouter } from "./routes/compare.routes";

export function createApp(auth = createAuth()) {
  const app = express();
  app.disable("x-powered-by");
  app.use("/api", auth.protectApi);
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "lens-server", timestamp: new Date().toISOString() });
  });
  app.use("/api/auth", auth.router);
  app.use("/api", auth.requireSession);
  app.use("/api/sources", sourceRoutes);
  app.use("/api/conversations", express.json(), conversationRoutes);
  app.use("/api/life", lifeRoutes);
  app.use("/api/tracker", trackerRoutes);
  app.use("/api/compare", createCompareRouter());
  return app;
}
