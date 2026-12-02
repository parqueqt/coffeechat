import { clearSessionCookie, json, readAdminSession, readJson, revokeSession, route, sessionCookie } from "../../lib/http.js";
import { AppError, parseHost } from "../../lib/schedule.js";
import { getStore, updateDoc } from "../../lib/store.js";

export const POST = route(async (request) => {
  const body = await readJson(request);
  const hostId = parseHost(body.host);
  if (body.password !== (process.env.ADMIN_PASSWORD || "0000")) throw new AppError("wrong_password");
  return json({ ok: true, host: hostId }, { headers: { "Set-Cookie": sessionCookie(request, hostId) } });
});

export const DELETE = route(async (request) => {
  const session = readAdminSession(request);
  // 서명이 유효한 쿠키만 폐기 목록에 남긴다. 없는 세션은 Blob 을 건드리지 않는다.
  if (session) await updateDoc(getStore(), (doc) => revokeSession(doc, session));
  return json({ ok: true }, { headers: { "Set-Cookie": clearSessionCookie(request) } });
});
