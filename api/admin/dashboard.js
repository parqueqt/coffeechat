import { isRevoked, readAdminSession, route } from "../../lib/http.js";
import { adminView, kstNow } from "../../lib/schedule.js";
import { getStore, readDoc } from "../../lib/store.js";

export const GET = route(async (request) => {
  const session = readAdminSession(request);
  if (!session) return { host: null };
  const doc = await readDoc(getStore());
  if (isRevoked(doc, session.jti)) return { host: null };
  return { host: session.hostId, ...adminView(doc, session.hostId, kstNow()) };
});
