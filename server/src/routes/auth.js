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
      user: { id: user._id, name: user.name, email: user.email }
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

    const ok = await bcrypt.compare(String(password), user.passwordHash);
    if (!ok) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    const token = signToken(user);
    return res.json({
      token,
      user: { id: user._id, name: user.name, email: user.email }
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Login failed." });
  }
});

router.get("/me", requireAuth, async (req, res) => {
  if (!ensureDb(res)) return;
  const user = await User.findById(req.user.id).select("name email createdAt");
  if (!user) {
    return res.status(401).json({ error: "User no longer exists." });
  }
  return res.json({ user: { id: user._id, name: user.name, email: user.email } });
});

export default router;
