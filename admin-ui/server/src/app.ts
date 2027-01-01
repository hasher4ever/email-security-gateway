import crypto from "node:crypto";
import express, { type Express, type RequestHandler } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Querier } from "./db.js";
import { quarantineRouter } from "./routes/quarantine.js";
import { simRouter } from "./routes/sim.js";

function timingSafeBearerMatch(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }
  const provided = authHeader.slice("Bearer ".length);
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expectedToken, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function requireAdminAuth(expectedToken: string): RequestHandler {
  return (req, res, next) => {
    if (!timingSafeBearerMatch(req.header("authorization"), expectedToken)) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    next();
  };
}

export function buildApp(
  db: Querier,
  opts: { staticDir?: string; adminToken?: string } = {},
): Express {
  const adminToken = (opts.adminToken ?? process.env.ADMIN_API_TOKEN ?? "").trim();
  if (!adminToken) {
    throw new Error("ADMIN_API_TOKEN must be set (fail-closed)");
  }

  const app = express();

  app.get("/healthz", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api", requireAdminAuth(adminToken));
  app.use("/api/quarantine", quarantineRouter(db));
  app.use("/api/sim", simRouter(db));

  if (opts.staticDir) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const staticAbs = path.resolve(here, opts.staticDir);
    app.use(express.static(staticAbs));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api") || req.path === "/healthz") return next();
      res.sendFile(path.join(staticAbs, "index.html"));
    });
  }

  return app;
}
