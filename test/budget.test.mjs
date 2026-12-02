import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { LOCAL_TTL_MS } from "../lib/doc-cache.js";

const MONTH_HOURS = 24 * 30;

function source(name) {
  return readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
}

test("idle tabs stay within the monthly Supabase read RPC budget", () => {
  const poll = source("public/js/poll.js");
  const idleMinutes = Number(poll.match(/POLL_IDLE_MS = (\d+) \* 60 \* 1000/)[1]);
  const activeSeconds = Number(poll.match(/POLL_ACTIVE_MS = (\d+) \* 1000/)[1]);
  assert.equal(idleMinutes, 20);
  assert.equal(activeSeconds, 60);
  assert.match(source("public/js/admin.js"), /createPoller/);
  assert.match(source("public/js/app.js"), /createPoller/);
  assert.doesNotMatch(source("public/js/admin.js"), /setInterval|ADMIN_POLL_MS/);
  assert.doesNotMatch(source("public/js/app.js"), /setInterval/);

  // 두 탭을 30일간 열어 두고 매번 캐시가 비면 폴링마다 cc_read를 한 번 호출한다.
  const uncached = (60 / idleMinutes) * MONTH_HOURS * 2;
  assert.equal(uncached, 4_320);

  // 두 탭이 같은 인스턴스의 캐시를 쓰면 로컬 TTL마다 한 번 읽는다.
  const cached = MONTH_HOURS / (LOCAL_TTL_MS / 3_600_000);
  assert.equal(cached, 720);
});
