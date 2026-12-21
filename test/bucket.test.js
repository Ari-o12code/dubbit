import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { corsXml, setupBucket } from "../lib/bucket.js";

const cfg = { endpoint: "https://s3.test", region: "decentralized", bucket: "dubbit", accessKeyId: "AK", secretAccessKey: "SECRETKEY" };
const rules = [{ AllowedOrigins: ["https://a.test", "http://localhost:3000"], AllowedMethods: ["PUT", "GET"], AllowedHeaders: ["*"], MaxAgeSeconds: 3000 }];

function fake(routes) {
  const calls = [];
  const impl = async (url, init = {}) => {
    const u = new URL(url);
    const key = `${init.method || "GET"} ${u.pathname}${u.searchParams.has("cors") ? "?cors" : ""}`;
    calls.push({ key, url: u, init });
    const r = routes[key];
    return typeof r === "function" ? r(init) : new Response(r?.body ?? "", { status: r?.status ?? 200 });
  };
  return { impl, calls };
}

test("cors xml escapes values and keeps every rule part", () => {
  const xml = corsXml([{ AllowedOrigins: ["https://a.test/<x>&"], AllowedMethods: ["PUT"], AllowedHeaders: ["*"], MaxAgeSeconds: 60 }]);
  assert.match(xml, /<AllowedOrigin>https:\/\/a\.test\/&lt;x&gt;&amp;<\/AllowedOrigin>/);
  assert.match(xml, /<AllowedMethod>PUT<\/AllowedMethod><AllowedHeader>\*<\/AllowedHeader><MaxAgeSeconds>60<\/MaxAgeSeconds>/);
});

test("missing bucket is created, then cors is set with a signed md5 and read back", async () => {
  const xml = corsXml(rules);
  const { impl, calls } = fake({
    "HEAD /dubbit": { status: 404 },
    "PUT /dubbit": { status: 200 },
    "PUT /dubbit?cors": { status: 200 },
    "GET /dubbit?cors": { body: xml },
  });
  const r = await setupBucket(cfg, rules, impl);
  assert.equal(r.ok, true);
  assert.deepEqual(r.done, ["bucket created", "CORS set", "CORS confirmed for 2 origins"]);
  const put = calls.find((c) => c.key === "PUT /dubbit?cors");
  const md5 = createHash("md5").update(xml).digest("base64");
  assert.equal(put.init.headers["content-md5"], md5);
  assert.match(put.url.searchParams.get("X-Amz-SignedHeaders"), /content-md5/);
  assert.equal(put.url.searchParams.get("cors"), "");
});

test("an existing bucket is not created again", async () => {
  const { impl, calls } = fake({ "HEAD /dubbit": { status: 200 }, "PUT /dubbit?cors": { status: 200 }, "GET /dubbit?cors": { body: corsXml(rules) } });
  const r = await setupBucket(cfg, rules, impl);
  assert.equal(r.ok, true);
  assert.ok(!calls.some((c) => c.key === "PUT /dubbit"));
});

test("failures give a short reason and never the secret", async () => {
  const cases = [
    { "HEAD /dubbit": { status: 403 } },
    { "HEAD /dubbit": { status: 404 }, "PUT /dubbit": { status: 403, body: "<Error><Code>AccessDenied</Code></Error>" } },
    { "HEAD /dubbit": { status: 200 }, "PUT /dubbit?cors": { status: 403, body: "<Error><Code>AccessDenied</Code></Error>" } },
    { "HEAD /dubbit": { status: 200 }, "PUT /dubbit?cors": { status: 200 }, "GET /dubbit?cors": { body: "<CORSConfiguration/>" } },
  ];
  for (const routes of cases) {
    const r = await setupBucket(cfg, rules, fake(routes).impl);
    assert.equal(r.ok, false);
    assert.ok(r.reason.length < 140);
    assert.ok(!JSON.stringify(r).includes("SECRETKEY"));
  }
  const down = await setupBucket(cfg, rules, async () => { throw new TypeError("fetch failed"); });
  assert.match(down.reason, /could not reach Hippius/);
});
