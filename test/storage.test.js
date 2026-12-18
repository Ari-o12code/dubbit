import { test } from "node:test";
import assert from "node:assert/strict";
import { presign } from "../lib/sigv4.js";
import { signedUrl, objectKey, storageConfig, isStorageConfigured } from "../lib/storage.js";

test("matches the AWS published presigned GET example", () => {
  const url = presign({
    method: "GET",
    host: "examplebucket.s3.amazonaws.com",
    path: "/test.txt",
    region: "us-east-1",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    expires: 86400,
    date: new Date("2013-05-24T00:00:00Z"),
  });
  assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
});

test("Hippius URLs are path-style with the decentralized region", () => {
  const cfg = { ...storageConfig({}), bucket: "media", accessKeyId: "AK", secretAccessKey: "SK" };
  const url = new URL(signedUrl(cfg, "PUT", "uploads/abc.mp4", 600));
  assert.equal(url.host, "s3.hippius.com");
  assert.equal(url.pathname, "/media/uploads/abc.mp4");
  assert.match(url.searchParams.get("X-Amz-Credential"), /\/decentralized\/s3\/aws4_request$/);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "600");
});

test("expiry is capped at 7 days", () => {
  const cfg = { ...storageConfig({}), bucket: "b", accessKeyId: "a", secretAccessKey: "s" };
  assert.throws(() => signedUrl(cfg, "GET", "uploads/a.mp4", 604801), /expires/);
});

test("object keys only allow known types", () => {
  assert.match(objectKey("source", "MP4"), /^uploads\/[0-9a-f-]{36}\.mp4$/);
  assert.throws(() => objectKey("source", "exe"), /unsupported/);
  assert.throws(() => objectKey("source", "../x"), /unsupported/);
});

test("storage needs bucket and keys", () => {
  assert.equal(isStorageConfigured(storageConfig({})), false);
});
