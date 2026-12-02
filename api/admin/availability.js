import { assertSessionActive, readJson, requireSession, route } from "../../lib/http.js";
import {
  addAvailability,
  kstNow,
  parseAvailabilityRemoval,
  parseAvailabilityUpload,
  removeAvailability,
} from "../../lib/schedule.js";
import { getStore, updateDoc } from "../../lib/store.js";

export const POST = route(async (request) => {
  const store = getStore();
  const session = requireSession(request);
  const upload = parseAvailabilityUpload(await readJson(request));
  await updateDoc(store, (doc) => {
    assertSessionActive(doc, session);
    addAvailability(doc, session.hostId, upload, kstNow());
  });
  return {};
});

export const DELETE = route(async (request) => {
  const store = getStore();
  const session = requireSession(request);
  const removal = parseAvailabilityRemoval(await readJson(request));
  await updateDoc(store, (doc) => {
    assertSessionActive(doc, session);
    removeAvailability(doc, session.hostId, removal);
  });
  return {};
});
