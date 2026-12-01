// tests/unit/validateRequest.test.ts
import { describe, expect, it } from "@jest/globals";
import express from "express";
import request from "supertest";
import { z } from "zod";
import { validateRequest } from "@middlewares/validateRequest";

// An isolated HTTP app tests the existing middleware without MongoDB.
const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.post(
  "/validate",
  validateRequest(z.object({ body: z.object({ value: z.string().trim() }) })),
  (req, res) => {
    res.json(req.body);
  }
);

describe("Request validation middleware", () => {
  it("should replace the body with normalized validated data", async () => {
    const response = await request(app)
      .post("/validate")
      .send({ value: " test ", extra: true });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ value: "test" });
  });

  it("should discard extra URL-encoded notification fields", async () => {
    const response = await request(app)
      .post("/validate")
      .type("form")
      .send({ value: " test ", extra: "unused" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ value: "test" });
  });

  it("should reject invalid bodies before reaching the controller", async () => {
    const response = await request(app).post("/validate").send({ value: 12 });
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Validation failed");
  });
});
