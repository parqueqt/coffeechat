import assert from "node:assert/strict";
import { test } from "node:test";
import { publishDocRaw } from "../lib/doc-cache.js";
import { addAvailability, createBooking } from "../lib/schedule.js";
import { blobStore, readDoc, updateDoc } from "../lib/store.js";

// Blob 서버처럼 굴러가는 가짜. 비교와 교체 사이에 await 가 없어 서버 쪽 원자성을 흉내 낸다.
// get() 은 실제처럼 CDN 이 압축하며 약한 ETag(W/"…")를 돌려준다. ifMatch 에 맞는 원본 ETag 는 head() 만 준다.
// (2026-11-10 미리보기에서 get() 의 ETag 로 ifMatch 를 걸어 모든 쓰기가 busy 가 됐다.)
class PreconditionFailed extends Error {}
class NotFound extends Error {}

function fakeBlob() {
  const files = new Map();
  const getOptions = [];
  const heads = [];
  let version = 0;
  const jitter = () => new Promise((resolve) => setTimeout(resolve, Math.random() * 5));
  return {
    files,
    getOptions,
    heads,
    BlobPreconditionFailedError: PreconditionFailed,
    BlobNotFoundError: NotFound,
    async get(pathname, options) {
      getOptions.push(options);
      await jitter();
      const file = files.get(pathname);
      return file ? { statusCode: 200, stream: new Response(file.body).body, blob: { etag: `W/${file.etag}` } } : null;
    },
    async head(pathname) {
      heads.push(pathname);
      await jitter();
      const file = files.get(pathname);
      if (!file) throw new NotFound();
      return { etag: file.etag };
    },
    async put(pathname, body, options) {
      await jitter();
      const current = files.get(pathname);
      if (options.ifMatch !== undefined) {
        if (!current || current.etag !== options.ifMatch) throw new PreconditionFailed();
      } else if (current && !options.allowOverwrite) {
        throw new Error("This blob already exists");
      }
      files.set(pathname, { body, etag: `"v${++version}"` });
      return {};
    },
    async del(pathname) {
      files.delete(pathname);
    },
  };
}

const NOW = { date: "2030-01-10", minute: 0 };
const DAY = "2030-01-20";

test("concurrent first writes to an empty store all land", async () => {
  const sdk = fakeBlob();
  const store = blobStore(sdk, "writes");
  await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      updateDoc(store, (doc) => addAvailability(doc, "hyunwoo", { dates: [DAY], start: i * 60, end: i * 60 + 30 }, NOW))
    )
  );
  assert.equal((await readDoc(store)).availability.hyunwoo[DAY].length, 10);
});

test("twenty people booking the same time at once leaves exactly one booking", async () => {
  const sdk = fakeBlob();
  const store = blobStore(sdk, "race");
  await updateDoc(store, (doc) => addAvailability(doc, "hyunwoo", { dates: [DAY], start: 600, end: 840 }, NOW));
  const results = await Promise.allSettled(
    Array.from({ length: 20 }, (_, i) =>
      updateDoc(store, (doc) =>
        createBooking(
          doc,
          { name: `신청자${i}`, party: "hyunwoo", date: DAY, start: 720, end: 780, method: "커피", location: "카페", isCustom: false, message: "" },
          NOW,
          { id: `b${i}`, createdAt: "2030-01-01T00:00:00.000Z" }
        )
      )
    )
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(results.filter((r) => r.status === "rejected").every((r) => r.reason.code === "slot_taken"));
  assert.equal((await readDoc(store)).bookings.length, 1);
});

test("a cold document read is one uncached get and the next read does not call Blob", async () => {
  const sdk = fakeBlob();
  sdk.files.set("coffeechat/cold/doc.json", {
    body: JSON.stringify({ availability: { hyunwoo: { [DAY]: [[600, 660]] } }, bookings: [], rev: 1 }),
    etag: '"v1"',
  });
  const store = blobStore(sdk, "cold");
  assert.equal((await readDoc(store)).availability.hyunwoo[DAY].length, 1);
  assert.equal((await readDoc(store)).availability.hyunwoo[DAY].length, 1);
  assert.equal(sdk.getOptions.length, 1);
  assert.equal(sdk.heads.length, 0);
  assert.deepEqual(sdk.getOptions[0], { access: "private", useCache: false });
});

test("writes still pair the strong etag and a late older copy cannot hide a newer document", async () => {
  const sdk = fakeBlob();
  const store = blobStore(sdk, "etag");
  await updateDoc(store, (doc) => addAvailability(doc, "hyunwoo", { dates: [DAY], start: 0, end: 30 }, NOW));
  const older = JSON.stringify(await readDoc(store));
  sdk.heads.length = 0;
  sdk.getOptions.length = 0;
  await updateDoc(store, (doc) => addAvailability(doc, "hyunwoo", { dates: [DAY], start: 60, end: 90 }, NOW));
  assert.ok(sdk.heads.length >= 2);
  assert.equal(sdk.getOptions.length, 1);
  assert.equal(sdk.getOptions[0].useCache, false);
  const calls = sdk.getOptions.length + sdk.heads.length;
  await publishDocRaw(store.cacheKey, older);
  const doc = await readDoc(store);
  assert.equal(doc.availability.hyunwoo[DAY].length, 2);
  assert.equal(sdk.getOptions.length + sdk.heads.length, calls);
});

test("environments keep separate data", async () => {
  const sdk = fakeBlob();
  await updateDoc(blobStore(sdk, "preview"), (doc) => addAvailability(doc, "hyunwoo", { dates: [DAY], start: 600, end: 660 }, NOW));
  assert.deepEqual((await readDoc(blobStore(sdk, "production"))).availability, {});
  assert.deepEqual([...sdk.files.keys()], ["coffeechat/preview/doc.json"]);
});

