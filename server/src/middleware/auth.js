import jwt from "jsonwebtoken";

export function getJwtSecret() {
  return process.env.JWT_SECRET?.trim() || "dev-secret-change-in-server-env";
}

export function signToken(user) {
  return jwt.sign(
    { sub: String(user._id), email: user.email, name: user.name },
    getJwtSecret(),
    { expiresIn: "7d" }
  );
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";

  if (!token) {
    return res.status(401).json({ error: "Please log in with Google to save or download transcripts." });
  }

  try {
    const payload = jwt.verify(token, getJwtSecret());
    req.user = {
      id: payload.sub,
      email: payload.email,
      name: payload.name
    };
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired session. Please log in with Google again." });
  }
}

export function optionalAuth(req, _res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";

  if (token) {
    try {
      const payload = jwt.verify(token, getJwtSecret());
      req.user = {
        id: payload.sub,
        email: payload.email,
        name: payload.name
      };
      return next();
    } catch {
      // Ignore expired/invalid token and fall back to guest session
    }
  }

  const rawGuest = String(req.headers["x-guest-id"] || "").trim();
  req.guestId = rawGuest ? rawGuest.slice(0, 80) : `ip:${req.ip || "anon"}`;
  return next();
}
