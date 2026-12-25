import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { Router } from "express";
import mongoose from "mongoose";
import { requireAuth, signToken } from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { EmailOtp } from "../models/EmailOtp.js";
import { User } from "../models/User.js";
import { sendOtpEmail } from "../services/emailService.js";

const router = Router();
const otpLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 8,
  message: "Too many verification attempts. Please wait a few minutes."
});

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

function ensureDb(res) {
  if (mongoose.connection.readyState !== 1) {
    res.status(503).json({
      error: "Database is not connected. Configure MONGODB_URI in server/.env and restart the server."
    });
    return false;
  }
  return true;
}

export function generateNumericOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

async function issueEmailOtp(user) {
  const otp = generateNumericOtp();
  const otpHash = await bcrypt.hash(otp, 10);
  await EmailOtp.deleteMany({ email: user.email });
  await EmailOtp.create({
    email: user.email,
    otpHash,
    attempts: 0,
    expiresAt: new Date(Date.now() + OTP_TTL_MS)
  });
  const delivery = await sendOtpEmail({
    to: user.email,
    name: user.name,
    otp,
    expiresMinutes: 10
  });
  return { otp, delivery };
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

router.post("/register", otpLimiter, async (req, res) => {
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
    if (existing && existing.emailVerified) {
      return res.status(409).json({ error: "An account with this email already exists." });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    let user;
    if (existing && !existing.emailVerified) {
      existing.name = name.trim();
      existing.passwordHash = passwordHash;
      user = await existing.save();
    } else {
      user = await User.create({
        name: name.trim(),
        email: normalizedEmail,
        passwordHash,
        emailVerified: false
      });
    }

    const { otp, delivery } = await issueEmailOtp(user);
    return res.status(201).json({
      requiresVerification: true,
      email: user.email,
      message: delivery.devMode
        ? "SMTP not configured: check server logs (or devOtp) for your code."
        : "Verification code sent to your email.",
      ...(delivery.devMode ? { devOtp: otp } : {})
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Registration failed." });
  }
});

router.post("/verify-otp", otpLimiter, async (req, res) => {
  if (!ensureDb(res)) return;
  try {
    const { email, otp } = req.body || {};
    if (!email?.trim() || !otp?.trim()) {
      return res.status(400).json({ error: "Email and verification code are required." });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const record = await EmailOtp.findOne({ email: normalizedEmail });
    if (!record || record.expiresAt <= new Date()) {
      return res.status(400).json({ error: "Verification code expired. Please request a new one." });
    }

    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      await EmailOtp.deleteMany({ email: normalizedEmail });
      return res.status(429).json({
        error: "Too many incorrect attempts. Please request a new verification code."
      });
    }

    const valid = await bcrypt.compare(String(otp).trim(), record.otpHash);
    if (!valid) {
      record.attempts += 1;
      await record.save();
      return res.status(400).json({ error: "Invalid verification code." });
    }

    await EmailOtp.deleteMany({ email: normalizedEmail });
    const user = await User.findOneAndUpdate(
      { email: normalizedEmail },
      { $set: { emailVerified: true } },
      { new: true }
    );
    if (!user) {
      return res.status(404).json({ error: "Account not found." });
    }

    const token = signToken(user);
    return res.json({
      token,
      user: { id: user._id, name: user.name, email: user.email, avatar: user.avatar || "" }
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Verification failed." });
  }
});

router.post("/resend-otp", otpLimiter, async (req, res) => {
  if (!ensureDb(res)) return;
  try {
    const { email } = req.body || {};
    if (!email?.trim()) {
      return res.status(400).json({ error: "Email is required." });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      return res.status(404).json({ error: "Account not found." });
    }
    if (user.emailVerified) {
      return res.status(400).json({ error: "Email is already verified. Please log in." });
    }

    const { otp, delivery } = await issueEmailOtp(user);
    return res.json({
      ok: true,
      message: delivery.devMode
        ? "SMTP not configured: check server logs (or devOtp) for your code."
        : "A new verification code has been sent to your email.",
      ...(delivery.devMode ? { devOtp: otp } : {})
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Could not resend code." });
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

    if (!user.emailVerified) {
      const { otp, delivery } = await issueEmailOtp(user);
      return res.status(403).json({
        error: "Please verify your email with the 6-digit code we sent you.",
        requiresVerification: true,
        email: user.email,
        ...(delivery.devMode ? { devOtp: otp } : {})
      });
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
        emailVerified: true,
        googleId: profile.googleId,
        avatar: profile.avatar
      });
    } else {
      let dirty = false;
      if (!user.emailVerified) {
        user.emailVerified = true;
        dirty = true;
      }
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
