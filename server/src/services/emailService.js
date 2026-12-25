import nodemailer from "nodemailer";

export function isEmailConfigured() {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
}

function createTransport() {
  const port = Number(process.env.SMTP_PORT) || 587;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST.trim(),
    port,
    secure: port === 465,
    auth: {
      user: process.env.SMTP_USER.trim(),
      pass: process.env.SMTP_PASS.trim()
    }
  });
}

export async function sendOtpEmail({ to, name, otp, expiresMinutes = 10 }) {
  if (!isEmailConfigured()) {
    if (process.env.NODE_ENV !== "production") {
      console.log(`[DEV OTP] Verification code for ${to}: ${otp}`);
      return { delivered: false, devMode: true };
    }
    throw new Error(
      "Email verification is not configured on the server (set SMTP_HOST, SMTP_USER, SMTP_PASS)."
    );
  }

  const from = process.env.SMTP_FROM?.trim() || process.env.SMTP_USER.trim();
  const transporter = createTransport();

  await transporter.sendMail({
    from: `"YouTranscriber" <${from}>`,
    to,
    subject: `${otp} is your YouTranscriber verification code`,
    text: `Hi ${name || "there"},\n\nYour YouTranscriber verification code is: ${otp}\nThis code expires in ${expiresMinutes} minutes.\n\nIf you didn't request this, you can safely ignore this email.`,
    html: `
      <div style="background:#030303;color:#ffffff;padding:32px;font-family:Inter,system-ui,sans-serif;border-radius:12px;">
        <h2 style="margin:0 0 12px;font-weight:500;">YouTranscriber</h2>
        <p style="color:#a3a3a3;margin:0 0 20px;">Hi ${name || "there"}, use the code below to verify your email address:</p>
        <div style="font-family:monospace;font-size:32px;letter-spacing:8px;font-weight:700;padding:16px 24px;background:#0a0a0a;border:1px solid rgba(139,92,246,0.45);border-radius:10px;display:inline-block;color:#c4b5fd;">
          ${otp}
        </div>
        <p style="color:#737373;font-size:12px;margin:20px 0 0;">This code expires in ${expiresMinutes} minutes.</p>
      </div>
    `
  });

  return { delivered: true, devMode: false };
}
