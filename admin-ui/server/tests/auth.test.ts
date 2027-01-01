import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { buildApp } from "../src/app.js";

const stubDb = {
  query: async <T = unknown>(text: string) => {
    if (text.includes("COUNT(*)")) {
      return { rows: [{ count: "0" }] as unknown as T[] };
    }
    return { rows: [] as T[] };
  },
};

describe("admin-ui /api auth (DEV-6873)", () => {
  const prevEnv = process.env.ADMIN_API_TOKEN;

  beforeEach(() => {
    delete process.env.ADMIN_API_TOKEN;
  });

  afterEach(() => {
    if (prevEnv === undefined) delete process.env.ADMIN_API_TOKEN;
    else process.env.ADMIN_API_TOKEN = prevEnv;
  });

  it("fails closed at startup when ADMIN_API_TOKEN is unset or blank", () => {
    expect(() => buildApp(stubDb)).toThrow(/ADMIN_API_TOKEN/);
    expect(() => buildApp(stubDb, { adminToken: "   " })).toThrow(/ADMIN_API_TOKEN/);
  });

  it("returns 401 on /api/quarantine and /api/sim without a valid bearer token", async () => {
    const app = buildApp(stubDb, { adminToken: "secret-admin-token" });

    expect((await request(app).get("/api/quarantine")).status).toBe(401);
    expect((await request(app).get("/api/sim")).status).toBe(401);
    expect(
      (await request(app).get("/api/quarantine").set("Authorization", "Bearer wrong")).status,
    ).toBe(401);
    expect(
      (await request(app).get("/api/sim").set("Authorization", "Basic secret-admin-token")).status,
    ).toBe(401);
  });

  it("allows /api/quarantine and /api/sim with valid bearer token and leaves /healthz open", async () => {
    const app = buildApp(stubDb, { adminToken: "secret-admin-token" });

    expect((await request(app).get("/healthz")).status).toBe(200);
    expect(
      (await request(app).get("/api/quarantine").set("Authorization", "Bearer secret-admin-token"))
        .status,
    ).toBe(200);
    expect(
      (await request(app).get("/api/sim").set("Authorization", "Bearer secret-admin-token")).status,
    ).toBe(200);
  });
});
