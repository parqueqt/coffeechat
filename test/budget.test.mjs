import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { LOCAL_TTL_MS } from "../lib/doc-cache.js";

const MONTH_HOURS = 24 * 30;
const HOBBY_SIMPLE = 10_000;

function source(name) {
  return readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
}

test("idle open tabs stay under half of the hobby Blob simple-operation cap even with no cache hits", () => {
  const poll = source("public/js/poll.js");
  const idleMinutes = Number(poll.match(/POLL_IDLE_MS = (\d+) \* 60 \* 1000/)[1]);
  const activeSeconds = Number(poll.match(/POLL_ACTIVE_MS = (\d+) \* 1000/)[1]);
  assert.equal(idleMinutes, 20);
  assert.equal(activeSeconds, 60);
  assert.match(source("public/js/admin.js"), /createPoller/);
  assert.match(source("public/js/app.js"), /createPoller/);
  assert.doesNotMatch(source("public/js/admin.js"), /setInterval|ADMIN_POLL_MS/);
  assert.doesNotMatch(source("public/js/app.js"), /setInterval/);

  // One simple operation per poll, two tabs left open all month, cache never hits.
  const uncached = (60 / idleMinutes) * MONTH_HOURS * 2;
  assert.ok(uncached < HOBBY_SIMPLE / 2, `uncached idle month ${uncached}`);

  // One shared document read per local TTL, however many tabs are open.
  const cached = MONTH_HOURS / (LOCAL_TTL_MS / 3_600_000);
  assert.ok(cached < 1_500, `cached month ${cached}`);
});
