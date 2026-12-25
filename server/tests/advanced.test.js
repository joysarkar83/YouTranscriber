import assert from "node:assert/strict";
import test from "node:test";
import { optionalAuth, requireAuth, signToken } from "../src/middleware/auth.js";
import { verifyGoogleIdToken } from "../src/routes/auth.js";
import { selectRelevantSections } from "../src/services/aiOrganizer.js";
import { consumeSseTicket, createSseTicket } from "../src/utils/sseTickets.js";
import { buildZip } from "../src/utils/zip.js";

test("buildZip generates valid PKZIP buffer containing all entries", () => {
  const zip = buildZip([
    { name: "01_Intro.md", content: "# Intro\nHello" },
    { name: "02_Main.md", content: "# Main\nWorld" }
  ]);

  assert.equal(zip.readUInt32LE(0), 0x04034b50); // Local file header signature
  assert.ok(zip.includes(Buffer.from("01_Intro.md")));
  assert.ok(zip.includes(Buffer.from("02_Main.md")));
  assert.ok(zip.includes(Buffer.from("# Main\nWorld")));
});

test("SSE tickets are single-use and scoped to jobId", () => {
  const ticket = createSseTicket({ ownerKey: "user:u1", jobId: "j1", ttlMs: 5000 });
  assert.equal(consumeSseTicket(ticket, "wrong-job"), null);

  const fresh = createSseTicket({ ownerKey: "user:u1", jobId: "j1", ttlMs: 5000 });
  const session = consumeSseTicket(fresh, "j1");
  assert.equal(session?.ownerKey, "user:u1");
  // Single-use: second consume returns null
  assert.equal(consumeSseTicket(fresh, "j1"), null);
});

test("selectRelevantSections ranks matching playlist sections highest", () => {
  const items = [
    {
      title: "Lecture 1",
      sections: [
        { heading: "Setup", startTime: "00:00", text: "Installing Node and npm." },
        { heading: "Database", startTime: "02:00", text: "Connecting MongoDB Atlas with Mongoose." }
      ]
    },
    {
      title: "Lecture 2",
      sections: [
        { heading: "UI", startTime: "00:00", text: "Building React components." }
      ]
    }
  ];

  const top = selectRelevantSections("How do we connect MongoDB?", items, 2);
  assert.equal(top[0].videoTitle, "Lecture 1");
  assert.equal(top[0].heading, "Database");
});

test("requireAuth validates Bearer JWT tokens", () => {
  let status = 200;
  const makeRes = () => ({
    status(code) {
      status = code;
      return { json() {} };
    }
  });

  // Missing token
  let nextCalled = false;
  requireAuth({ headers: {} }, makeRes(), () => {
    nextCalled = true;
  });
  assert.equal(status, 401);
  assert.equal(nextCalled, false);

  // Valid token
  status = 200;
  const token = signToken({ _id: "user123", email: "a@b.com", name: "Alice" });
  const req = { headers: { authorization: `Bearer ${token}` } };
  requireAuth(req, makeRes(), () => {
    nextCalled = true;
  });
  assert.equal(status, 200);
  assert.equal(nextCalled, true);
  assert.equal(req.user.id, "user123");
});

test("verifyGoogleIdToken validates audience, email_verified, and expiry", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        aud: "test-client-id",
        sub: "google-sub-1",
        email: "Joy@Example.com",
        email_verified: "true",
        name: "Joy Sarkar",
        picture: "https://example.com/a.png",
        exp: String(Math.floor(Date.now() / 1000) + 3600)
      })
    });

    const profile = await verifyGoogleIdToken("fake-token", "test-client-id");
    assert.equal(profile.googleId, "google-sub-1");
    assert.equal(profile.email, "joy@example.com");
    assert.equal(profile.name, "Joy Sarkar");

    await assert.rejects(
      () => verifyGoogleIdToken("fake-token", "different-client-id"),
      /audience mismatch/i
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("optionalAuth sets req.guestId when unauthenticated", () => {
  const req = { headers: { "x-guest-id": "guest-abc-123" }, ip: "127.0.0.1" };
  let nextCalled = false;
  optionalAuth(req, {}, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
  assert.equal(req.user, undefined);
  assert.equal(req.guestId, "guest-abc-123");
});
