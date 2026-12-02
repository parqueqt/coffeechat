import { loadDocRaw, publishDocRaw } from "./doc-cache.js";
import { AppError, emptyDoc } from "./schedule.js";

const MAX_WRITE_ATTEMPTS = 12;

export function supabaseStore(fetchImpl = fetch, env = process.env.VERCEL_ENV || "local", cfg = process.env) {
  const cacheKey = `coffeechat/${env}/doc.json`;
  const rpcUrl = `${cfg.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc`;

  async function rpc(fn, args = {}) {
    try {
      const response = await fetchImpl(`${rpcUrl}/${fn}`, {
        method: "POST",
        headers: { apikey: cfg.SUPABASE_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ p_secret: cfg.COFFEECHAT_DB_SECRET, p_key: cacheKey, ...args }),
        signal: AbortSignal.timeout(8000),
        redirect: "error",
      });
      if (!response.ok) throw new Error(`Supabase ${fn} returned HTTP ${response.status}`);
      return await response.json();
    } catch (cause) {
      throw new AppError("storage_error", { cause });
    }
  }

  async function read() {
    const rows = await rpc("cc_read");
    if (!Array.isArray(rows)) throw new AppError("storage_error");
    if (rows.length === 0) return { raw: null, version: null };
    const row = rows[0];
    if (rows.length !== 1 || typeof row?.body !== "string" || !Number.isSafeInteger(row.version)) {
      throw new AppError("storage_error");
    }
    return { raw: row.body, version: row.version };
  }

  return {
    cacheKey,
    read,
    readBody: async () => (await read()).raw,
    async compareAndSet(version, next) {
      const written = await rpc("cc_cas", { p_version: version, p_body: next });
      if (typeof written !== "boolean") throw new AppError("storage_error");
      return written;
    },
  };
}

function memoryStore() {
  let doc = null;
  return {
    readBody: async () => doc,
    read: async () => ({ raw: doc, version: doc }),
    compareAndSet: async (version, next) => {
      if (doc !== version) return false;
      doc = next;
      return true;
    },
  };
}

let localStore;

export function getStore() {
  const { SUPABASE_URL, SUPABASE_KEY, COFFEECHAT_DB_SECRET, VERCEL } = process.env;
  if (SUPABASE_URL && SUPABASE_KEY && COFFEECHAT_DB_SECRET) return supabaseStore();
  // Vercel 인스턴스는 언제든 교체되므로 메모리에 받으면 신청이 조용히 사라진다.
  if (VERCEL) throw new AppError("storage_not_configured");
  return (localStore ??= memoryStore());
}

function parseDoc(raw) {
  return raw ? JSON.parse(raw) : emptyDoc();
}

export async function readDoc(store) {
  if (!store.cacheKey) return parseDoc(await store.readBody());
  return parseDoc(await loadDocRaw(store.cacheKey, () => store.readBody()));
}

export async function updateDoc(store, mutate) {
  for (let attempt = 1; attempt <= MAX_WRITE_ATTEMPTS; attempt++) {
    const { raw, version } = await store.read();
    const doc = parseDoc(raw);
    const result = mutate(doc);
    doc.rev = (Number.isInteger(doc.rev) ? doc.rev : 0) + 1;
    const next = JSON.stringify(doc);
    if (await store.compareAndSet(version, next)) {
      // 조건부 쓰기가 성공한 본문만 캐시에 넣어 다음 읽기의 RPC를 아낀다.
      if (store.cacheKey) await publishDocRaw(store.cacheKey, next);
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 40 * attempt));
  }
  throw new AppError("busy");
}
