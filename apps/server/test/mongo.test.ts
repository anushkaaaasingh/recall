import mongoose from "mongoose";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectMongo, disconnectMongo, isMongoReady } from "../src/db/mongo";
import { startTestMongo } from "./helpers/mongo";

let mongo: Awaited<ReturnType<typeof startTestMongo>>;

beforeAll(async () => {
  mongo = await startTestMongo();
});

afterAll(async () => {
  await disconnectMongo();
  await mongo.stop();
});

describe("MongoDB connection", () => {
  it("reports not ready before connecting, ready after, and not ready after disconnecting", async () => {
    expect(await isMongoReady()).toBe(false);
    await connectMongo(mongo.uri, pino({ level: "silent" }));
    expect(await isMongoReady()).toBe(true);
    await disconnectMongo();
    expect(await isMongoReady()).toBe(false);
  });

  it("rejects query operators injected through user input", async () => {
    await connectMongo(mongo.uri, pino({ level: "silent" }));
    const Item = mongoose.model(
      "InjectionProbe",
      new mongoose.Schema({ owner: String, secret: String }),
    );
    await Item.create({ owner: "alice", secret: "alice-only" });

    // Simulates `req.body.owner` arriving as an object instead of a string.
    // Typed as string because that is what a handler would wrongly assume.
    const attackerInput = { $ne: "nobody" } as unknown as string;
    // sanitizeFilter wraps it as { $eq: {...} }, which cannot match or cast: the query fails closed.
    await expect(Item.find({ owner: attackerInput }).lean()).rejects.toThrow(
      /Cast to string failed/,
    );
    // Control: the same operator written by our own code (not user input) still works.
    const trusted = await Item.find({ owner: mongoose.trusted({ $ne: "nobody" }) }).lean();
    expect(trusted).toHaveLength(1);
  });
});
