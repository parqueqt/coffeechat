import { getCache } from "@vercel/functions";

// 일정 문서는 하나다. 열어 둔 화면이 같은 문서를 반복해서 Supabase 에서 읽지 않게
// 프로세스 안 캐시가 먼저이고, Vercel 에서는 리전 캐시(Runtime Cache)도 채운다.
// rev 가 더 낮은 복사본은 동기적으로 거절해서, 늦게 도착한 쓰기가 최신 문서를 덮지 못한다.
// 예약은 Supabase 에서 읽은 행 버전으로 조건부 쓰기가 성공할 때 성립한다.
export const LOCAL_TTL_MS = 60 * 60 * 1000;
const REMOTE_ADOPT_TTL_MS = 15 * 60 * 1000;
const REMOTE_TTL_SECONDS = 60 * 60;
const TAG = "coffeechat-doc";

const local = new Map();
const inflight = new Map();

function revOf(raw) {
  if (!raw) return 0;
  try {
    const rev = JSON.parse(raw).rev;
    return Number.isInteger(rev) && rev > 0 ? rev : 0;
  } catch {
    return 0;
  }
}

function sharedCache() {
  // 로컬 테스트와 `npm run dev` 는 프로세스 맵만 쓴다. Vercel 함수는 Runtime Cache 를 같이 쓴다.
  if (!process.env.VERCEL && !process.env.RUNTIME_CACHE_ENDPOINT) return null;
  return getCache({ namespace: "coffeechat" });
}

function freshLocal(key) {
  const current = local.get(key);
  if (!current) return undefined;
  if (current.exp <= Date.now()) {
    local.delete(key);
    return undefined;
  }
  return current.raw;
}

// 더 낮은 rev 는 무시한다. check 와 set 사이에 await 가 없어 같은 인스턴스에서는 순서가 뒤집히지 않는다.
function remember(key, raw, ttlMs) {
  const current = local.get(key);
  if (current && current.exp > Date.now() && revOf(current.raw) > revOf(raw)) return current.raw;
  local.set(key, { raw, exp: Date.now() + ttlMs });
  return raw;
}

async function publishRemote(key, raw) {
  const remote = sharedCache();
  if (!remote) return;
  try {
    await remote.set(key, { raw }, { ttl: REMOTE_TTL_SECONDS, tags: [TAG], name: key });
  } catch (err) {
    console.error(err);
  }
}

async function readRemote(key) {
  const remote = sharedCache();
  if (!remote) return undefined;
  try {
    const hit = await remote.get(key);
    if (hit && typeof hit === "object" && "raw" in hit) return hit.raw;
  } catch (err) {
    console.error(err);
  }
  return undefined;
}

export async function loadDocRaw(key, loader) {
  const localHit = freshLocal(key);
  const remoteHit = await readRemote(key);
  if (localHit !== undefined && (remoteHit === undefined || revOf(localHit) >= revOf(remoteHit))) return localHit;
  if (remoteHit !== undefined) return remember(key, remoteHit, REMOTE_ADOPT_TTL_MS);

  let pending = inflight.get(key);
  if (!pending) {
    pending = (async () => {
      const again = freshLocal(key);
      if (again !== undefined) return again;
      const raw = await loader();
      const served = remember(key, raw, LOCAL_TTL_MS);
      if (served === raw) await publishRemote(key, raw);
      return served;
    })().finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  return pending;
}

export async function publishDocRaw(key, raw) {
  const served = remember(key, raw, LOCAL_TTL_MS);
  if (served === raw) await publishRemote(key, raw);
}

export function clearDocCache() {
  local.clear();
  inflight.clear();
}
