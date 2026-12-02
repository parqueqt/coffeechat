import assert from "node:assert/strict";
import { test } from "node:test";
import { publishDocRaw } from "../lib/doc-cache.js";
import { addAvailability, createBooking } from "../lib/schedule.js";
import { readDoc, supabaseStore, updateDoc } from "../lib/store.js";

const cfg = {
  SUPABASE_URL: "https://db.example.test/",
  SUPABASE_KEY: "test-api-key",
  COFFEECHAT_DB_SECRET: "test-secret",
};
const NOW = { date: "2030-01-10", minute: 0 };
const DAY = "2030-01-20";

function fakeSupabase() {
  const rows = new Map();
  const calls = [];
  async function fetchImpl(url, options) {
    const fn = url.split("/").at(-1);
    assert.equal(url, `https://db.example.test/rest/v1/rpc/${fn}`);
    assert.equal(options.method, "POST");
    const headers = new Headers(options.headers);
    assert.equal(headers.get("content-type"), "application/json");
    assert.equal(headers.get("apikey"), cfg.SUPABASE_KEY);
    assert.ok(options.signal instanceof AbortSignal);
    const { p_key, p_secret, p_version, p_body } = JSON.parse(options.body);
    calls.push(fn);
    if (p_secret !== cfg.COFFEECHAT_DB_SECRET) return Response.json({ code: "42501" }, { status: 403 });

    const row = rows.get(p_key);
    if (fn === "cc_read") return Response.json(row ? [row] : []);
    assert.equal(fn, "cc_cas");
    // 버전 비교와 행 교체 사이에 await가 없어 한 RPC가 원자적으로 처리된다.
    if ((row?.version ?? null) !== p_version) return Response.json(false);
    rows.set(p_key, { body: p_body, version: (p_version ?? 0) + 1 });
    return Response.json(true);
  }
  return { rows, calls, store: (env, config = cfg) => supabaseStore(fetchImpl, env, config) };
}

test("concurrent first writes to an empty store all land", async () => {
  const db = fakeSupabase();
  const store = db.store("writes");
  await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      updateDoc(store, (doc) => addAvailability(doc, "hyunwoo", { dates: [DAY], start: i * 60, end: i * 60 + 30 }, NOW))
    )
  );
  const { raw, version } = await store.read();
  assert.equal(version, 10);
  assert.equal(JSON.parse(raw).availability.hyunwoo[DAY].length, 10);
});

test("twenty people booking the same time at once leaves exactly one booking", async () => {
  const store = fakeSupabase().store("race");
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
  assert.equal(JSON.parse(await store.readBody()).bookings.length, 1);
});

test("a cold document read calls cc_read once and a cache hit makes no RPC", async () => {
  const db = fakeSupabase();
  const store = db.store("cold");
  const doc = { availability: { hyunwoo: { [DAY]: [[600, 660]] } }, bookings: [], rev: 1 };
  db.rows.set(store.cacheKey, { body: JSON.stringify(doc), version: 5 });
  assert.deepEqual(await readDoc(store), doc);
  assert.deepEqual(db.calls, ["cc_read"]);
  assert.deepEqual(await readDoc(store), doc);
  assert.deepEqual(db.calls, ["cc_read"]);
});

test("writes use the row version and an older cached revision cannot hide the new document", async () => {
  const db = fakeSupabase();
  const store = db.store("revisions");
  const older = JSON.stringify({ availability: {}, bookings: [], rev: 12 });
  db.rows.set(store.cacheKey, { body: older, version: 3 });
  await publishDocRaw(store.cacheKey, older);
  await updateDoc(store, (doc) => addAvailability(doc, "hyunwoo", { dates: [DAY], start: 60, end: 90 }, NOW));
  await publishDocRaw(store.cacheKey, older);
  const doc = await readDoc(store);
  assert.equal(doc.rev, 13);
  assert.deepEqual(doc.availability.hyunwoo[DAY], [[60, 90]]);
  assert.equal(db.rows.get(store.cacheKey).version, 4);
  assert.deepEqual(db.calls, ["cc_read", "cc_cas"]);
});

test("environments keep separate data", async () => {
  const db = fakeSupabase();
  const preview = db.store("preview");
  const production = db.store("production");
  await updateDoc(preview, (doc) => addAvailability(doc, "hyunwoo", { dates: [DAY], start: 600, end: 660 }, NOW));
  assert.deepEqual(await production.read(), { raw: null, version: null });
  assert.deepEqual((await readDoc(production)).availability, {});
  assert.deepEqual([...db.rows.keys()], ["coffeechat/preview/doc.json"]);
});

test("permission and network errors propagate without being cached as an absent document or retried as a race", async () => {
  const db = fakeSupabase();
  const denied = db.store("errors", { ...cfg, COFFEECHAT_DB_SECRET: "wrong" });
  await assert.rejects(readDoc(denied), { code: "storage_error" });
  await assert.rejects(denied.compareAndSet(null, "{}"), { code: "storage_error" });
  assert.deepEqual(await readDoc(db.store("errors")), { availability: {}, bookings: [] });
  assert.deepEqual(db.calls, ["cc_read", "cc_cas", "cc_read"]);

  const cause = new TypeError("fetch failed");
  const offline = supabaseStore(() => Promise.reject(cause), "offline", cfg);
  await assert.rejects(offline.read(), { code: "storage_error", cause });
});
