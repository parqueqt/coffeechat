// 열어 둔 탭이 Blob 한도를 긁지 않게 폴링 간격을 가른다.
// 마우스를 누르거나 스크롤하는 동안 1분, 그냥 켜 두면 20분, 다른 탭이면 멈춘다.
// 숫자 변경 시 test/budget.test.mjs 의 월간 추정도 함께 본다.
"use strict";

const POLL_ACTIVE_MS = 60 * 1000;
const POLL_IDLE_MS = 20 * 60 * 1000;
const POLL_IDLE_AFTER_MS = 2 * 60 * 1000;
const POLL_TICK_MS = 15 * 1000;

function createPoller(shouldRun, run) {
  let lastInteraction = Date.now();
  let lastRun = 0;
  let busy = false;

  function note() { lastInteraction = Date.now(); }
  window.addEventListener("pointerdown", note, { passive: true });
  window.addEventListener("keydown", note);
  window.addEventListener("wheel", note, { passive: true });

  function gap(now) {
    return now - lastInteraction < POLL_IDLE_AFTER_MS ? POLL_ACTIVE_MS : POLL_IDLE_MS;
  }

  async function kick(force) {
    if (busy || !shouldRun()) return;
    const now = Date.now();
    if (now - lastRun < (force ? POLL_ACTIVE_MS : gap(now))) return;
    busy = true;
    lastRun = now;
    try { await run(); }
    finally { busy = false; }
  }

  setInterval(() => { kick(false).catch(() => {}); }, POLL_TICK_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) kick(true).catch(() => {});
  });

  return function markRan() { lastRun = Date.now(); };
}
