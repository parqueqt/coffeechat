import assert from "node:assert/strict";
import { test } from "node:test";
import { isRevoked, readAdminSession, revokeSession, sessionCookie } from "../lib/http.js";

function requestWithCookie(setCookie) {
  return new Request("http://local.test/", { headers: { cookie: setCookie.split(";")[0] } });
}

test("a signed admin cookie is accepted until that login is revoked", () => {
  const setCookie = sessionCookie(new Request("http://local.test/"), "minseok");
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  const session = readAdminSession(requestWithCookie(setCookie));
  assert.equal(session.hostId, "minseok");

  const doc = { availability: {}, bookings: [] };
  assert.equal(isRevoked(doc, session.jti), false);
  revokeSession(doc, session);
  assert.equal(isRevoked(doc, session.jti), true);

  const value = setCookie.split(";")[0].slice("cc_admin=".length);
  const flipped = `cc_admin=${value.slice(0, -1)}${value.endsWith("a") ? "b" : "a"}`;
  assert.equal(readAdminSession(new Request("http://local.test/", { headers: { cookie: flipped } })), null);
  assert.equal(readAdminSession(new Request("http://local.test/", { headers: { cookie: "cc_admin=forged" } })), null);

  process.env.ADMIN_PASSWORD = "changed";
  try {
    assert.equal(readAdminSession(requestWithCookie(setCookie)), null);
    const resigned = sessionCookie(new Request("http://local.test/"), "hyunwoo");
    assert.equal(readAdminSession(requestWithCookie(resigned)).hostId, "hyunwoo");
  } finally {
    delete process.env.ADMIN_PASSWORD;
  }
});
