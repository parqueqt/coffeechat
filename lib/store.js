import * as blobSdk from "@vercel/blob";
import { loadDocRaw, publishDocRaw } from "./doc-cache.js";
import { AppError, emptyDoc } from "./schedule.js";

const MAX_WRITE_ATTEMPTS = 12;

// 저장소는 Vercel Blob(private) 의 문서 한 장이다. 미리보기와 운영은 폴더를 나눈다.
// 읽기는 캐시를 타고, 쓰기는 ETag 를 맞춰 본 뒤에만 한다. 캐시를 믿으면 방금 넣은 예약이 빠질 수 있다.
export function blobStore(sdk = blobSdk, env = process.env.VERCEL_ENV || "local") {
  const docPath = `coffeechat/${env}/doc.json`;
  const putOptions = { access: "private", contentType: "application/json", addRandomSuffix: false };

  async function readBody() {
    // useCache: false — Blob CDN 캐시를 타면 방금 덮어쓴 문서가 이전 내용으로 보일 수 있다.
    const result = await sdk.get(docPath, { access: "private", useCache: false });
    if (!result || result.statusCode !== 200) return null;
    return new Response(result.stream).text();
  }

  // ifMatch 와 대조되는 원본 ETag 는 head() 만 준다. get() 의 etag 헤더는 CDN 압축 때 약한 ETag 로 바뀐다.
  async function headEtag() {
    try {
      return (await sdk.head(docPath)).etag;
    } catch (err) {
      if (err instanceof sdk.BlobNotFoundError) return null;
      throw err;
    }
  }

  return {
    cacheKey: docPath,
    readBody,
    // 본문 앞뒤로 ETag 를 재서 같을 때만 그 둘을 한 쌍으로 쓴다. 사이에 쓰기가 끼면 다시 읽는다.
    async read() {
      for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
        const before = await headEtag();
        if (!before) return { raw: null, version: null };
        const raw = await readBody();
        if (raw !== null && (await headEtag()) === before) return { raw, version: before };
      }
      throw new AppError("busy");
    },
    async compareAndSet(version, next) {
      try {
        await sdk.put(docPath, next, version ? { ...putOptions, ifMatch: version } : { ...putOptions, allowOverwrite: false });
        return true;
      } catch (err) {
        if (err instanceof sdk.BlobPreconditionFailedError) return false;
        // 처음 만들 때 다른 요청이 먼저 만들었으면 다시 읽고 재시도한다.
        if (!version && (await headEtag())) return false;
        throw err;
      }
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
  const { BLOB_READ_WRITE_TOKEN, BLOB_STORE_ID, VERCEL } = process.env;
  if (BLOB_READ_WRITE_TOKEN || BLOB_STORE_ID) return blobStore();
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
      // 방금 쓴 본문을 캐시에 넣어야 다음 읽기가 Blob 을 다시 치지 않는다.
      if (store.cacheKey) await publishDocRaw(store.cacheKey, next);
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 40 * attempt));
  }
  throw new AppError("busy");
}
