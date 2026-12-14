import { WorkerEntrypoint } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { Collector } from "../src/index.ts";
import { forwarded, makeEnv, migrate } from "./helpers.ts";

beforeAll(migrate);

describe("Collector entrypoint", () => {
  it("is a WorkerEntrypoint whose fetch runs the collector with the real Counterscale", async () => {
    expect(Collector.prototype).toBeInstanceOf(WorkerEntrypoint);
    const e = makeEnv();
    const ectx = createExecutionContext();
    const collector = new Collector(ectx, e);
    const res = await collector.fetch(forwarded("/_e/collect?p=%2F&ht=1", { country: "GB" }));
    await waitOnExecutionContext(ectx);
    expect(res.status).toBe(200);
    expect(e.WEB_COUNTER_AE.points[0]?.blobs[3]).toBe("GB");
    expect((await collector.fetch(forwarded("/_e/collect", { site: "nope" }))).status).toBe(403);
  });
});
