import bcrypt from "bcryptjs";
import { Router } from "express";
import mongoose from "mongoose";
import { requireAuth, signToken } from "../middleware/auth.js";
import { User } from "../models/User.js";

const router = Router();

function ensureDb(res) {
  if (mongoose.connection.readyState !== 1) {
    res.status(503).json({
      error: "Database is not connected. Configure MONGODB_URI in server/.env and restart the server."
    });
    return false;
  }
  return true;
}

export async function verifyGoogleIdToken(credential, expectedClientId) {
  if (!credential || typeof credential !== "string") {
    throw new Error("Missing Google credential.");
  }
  if (!expectedClientId) {
    throw new Error("Google Login is not configured on the server (GOOGLE_CLIENT_ID missing).");
  }

  const res = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`,
    { signal: AbortSignal.timeout(10000) }
  );
  if (!res.ok) {
    throw new Error("Invalid Google ID token.");
  }

  const info = await res.json();
  if (info.aud !== expectedClientId) {
    throw new Error("Google token audience mismatch.");
  }
  if (info.email_verified !== "true" && info.email_verified !== true) {
    throw new Error("Google account email is not verified.");
  }
  if (Number(info.exp) * 1000 <= Date.now()) {
    throw new Error("Google token has expired.");
  }

  return {
    googleId: info.sub,
    email: String(info.email || "").trim().toLowerCase(),
    name: String(info.name || info.email || "User").trim().slice(0, 80),
    avatar: String(info.picture || "")
  };
}

router.post("/register", async (req, res) => {
  if (!ensureDb(res)) return;
  try {
    const { name, email, password } = req.body || {};
    if (!name?.trim() || !email?.trim() || !password) {
      return res.status(400).json({ error: "Name, email, and password are required." });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters." });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(409).json({ error: "An account with this email already exists." });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash
    });

    const token = signToken(user);
    return res.status(201).json({
      token,
      user: { id: user._id, name: user.name, email: user.email, avatar: user.avatar }
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Registration failed." });
  }
});

router.post("/login", async (req, res) => {
  if (!ensureDb(res)) return;
  try {
    const { email, password } = req.body || {};
    if (!email?.trim() || !password) {
      return res.status(400).json({ error: "Email and password are required." });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() });
    if (!user) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    if (!user.passwordHash) {
      return res.status(401).json({
        error: "This account uses Google Sign-In. Please continue with Google."
      });
    }

    const ok = await bcrypt.compare(String(password), user.passwordHash);
    if (!ok) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    const token = signToken(user);
    return res.json({
      token,
      user: { id: user._id, name: user.name, email: user.email, avatar: user.avatar }
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Login failed." });
  }
});

router.post("/google", async (req, res) => {
  if (!ensureDb(res)) return;
  try {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    const { credential } = req.body || {};
    const profile = await verifyGoogleIdToken(credential, clientId);

    let user = await User.findOne({
      $or: [{ googleId: profile.googleId }, { email: profile.email }]
    });

    if (!user) {
      user = await User.create({
        name: profile.name,
        email: profile.email,
        googleId: profile.googleId,
        avatar: profile.avatar
      });
    } else {
      let dirty = false;
      if (!user.googleId) {
        user.googleId = profile.googleId;
        dirty = true;
      }
      if (!user.avatar && profile.avatar) {
        user.avatar = profile.avatar;
        dirty = true;
      }
      if (dirty) await user.save();
    }

    const token = signToken(user);
    return res.json({
      token,
      user: { id: user._id, name: user.name, email: user.email, avatar: user.avatar }
    });
  } catch (err) {
    return res.status(401).json({ error: err.message || "Google authentication failed." });
  }
});

router.get("/me", requireAuth, async (req, res) => {
  if (!ensureDb(res)) return;
  const user = await User.findById(req.user.id).select("name email avatar createdAt");
  if (!user) {
    return res.status(401).json({ error: "User no longer exists." });
  }
  return res.json({
    user: { id: user._id, name: user.name, email: user.email, avatar: user.avatar || "" }
  });
});

export default router;
