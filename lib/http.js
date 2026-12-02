import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { AppError, HOSTS } from "./schedule.js";

const COOKIE_NAME = "cc_admin";
const SESSION_SECONDS = 7 * 24 * 3600;
const MAX_REVOKED = 50;

const STATUS_BY_CODE = {
  invalid_input: 400,
  past_date: 400,
  wrong_password: 401,
  unauthorized: 401,
  slot_taken: 409,
  busy: 503,
  storage_not_configured: 503,
};

export function json(data, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store");
  return Response.json(data, { ...init, headers });
}

export function route(handler) {
  return async (request) => {
    try {
      const result = await handler(request);
      return result instanceof Response ? result : json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof AppError) {
        return json({ ok: false, error: err.code }, { status: STATUS_BY_CODE[err.code] ?? 400 });
      }
      console.error(err);
      return json({ ok: false, error: "server_error" }, { status: 500 });
    }
  };
}

export async function readJson(request) {
  const body = await request.json().catch(() => null);
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new AppError("invalid_input");
  return body;
}

function sessionToken(request) {
  const cookies = request.headers.get("cookie") ?? "";
  const match = cookies.split(/;\s*/).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  return match ? match.slice(COOKIE_NAME.length + 1) : null;
}

function buildCookie(request, value, maxAge) {
  const secure = request.headers.get("x-forwarded-proto") === "https" ? "; Secure" : "";
  return `${COOKIE_NAME}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

// 세션을 Blob 에 두면 대시보드를 새로고침할 때마다 Simple Operation 이 든다.
// 쿠키에 서명만 넣고, 로그아웃한 토큰만 일정 문서에 적는다.
function sessionSecret() {
  return process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || "0000";
}

function sign(body) {
  return createHmac("sha256", sessionSecret()).update(body).digest("base64url");
}

function safeEqual(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function sessionCookie(request, hostId) {
  const payload = {
    v: 1,
    hostId,
    exp: Date.now() + SESSION_SECONDS * 1000,
    jti: randomBytes(16).toString("hex"),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return buildCookie(request, `${body}.${sign(body)}`, SESSION_SECONDS);
}

export function clearSessionCookie(request) {
  return buildCookie(request, "", 0);
}

export function readAdminSession(request) {
  try {
    const token = sessionToken(request);
    if (!token) return null;
    const dot = token.lastIndexOf(".");
    if (dot <= 0) return null;
    const body = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    if (!safeEqual(sig, sign(body))) return null;
    const payload = JSON.parse(Buffer.from(body, "base64url").toString());
    if (!payload || payload.v !== 1) return null;
    if (typeof payload.hostId !== "string" || !Object.hasOwn(HOSTS, payload.hostId)) return null;
    if (typeof payload.exp !== "number" || payload.exp <= Date.now()) return null;
    if (typeof payload.jti !== "string" || payload.jti.length < 16) return null;
    return { hostId: payload.hostId, exp: payload.exp, jti: payload.jti };
  } catch {
    return null;
  }
}

export function requireSession(request) {
  const session = readAdminSession(request);
  if (!session) throw new AppError("unauthorized");
  return session;
}

export function isRevoked(doc, jti) {
  const now = Date.now();
  return (doc.revokedSessions ?? []).some((item) => item?.jti === jti && item.exp > now);
}

export function assertSessionActive(doc, session) {
  if (isRevoked(doc, session.jti)) throw new AppError("unauthorized");
}

export function revokeSession(doc, session) {
  const now = Date.now();
  const kept = (doc.revokedSessions ?? []).filter((item) => item?.exp > now && item.jti !== session.jti);
  kept.push({ jti: session.jti, exp: session.exp });
  doc.revokedSessions = kept.slice(-MAX_REVOKED);
}
