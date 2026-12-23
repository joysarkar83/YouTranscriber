import crypto from "node:crypto";

const tickets = new Map();

export function createSseTicket({ userId, jobId, ttlMs = 30_000 }) {
  const now = Date.now();
  // Prune expired tickets
  for (const [k, v] of tickets.entries()) {
    if (v.expiresAt <= now) tickets.delete(k);
  }
  const ticket = crypto.randomBytes(24).toString("hex");
  tickets.set(ticket, {
    userId: String(userId),
    jobId: String(jobId),
    expiresAt: now + ttlMs
  });
  return ticket;
}

export function consumeSseTicket(ticket, jobId) {
  if (!ticket) return null;
  const entry = tickets.get(ticket);
  tickets.delete(ticket); // Single-use
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) return null;
  if (entry.jobId !== String(jobId)) return null;
  return entry;
}
