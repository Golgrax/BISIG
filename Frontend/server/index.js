import express from 'express';
import Database from 'better-sqlite3';
import cors from 'cors';
import bodyParser from 'body-parser';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = 3001;
const db = new Database('db.sqlite');
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('cache_size = -2000');
db.pragma('temp_store = FILE');

const defaultJsonParser = bodyParser.json({ limit: '100kb' });
const studioJsonParser = bodyParser.json({ limit: '32mb' });

app.use(cors());
app.use((req, res, next) => {
  if (req.path === '/api/studio/submit' || req.path === '/api/studio/direct-push' || req.path === '/api/studio/review') {
    return studioJsonParser(req, res, next);
  }
  return defaultJsonParser(req, res, next);
});

// Lightweight gzip compression for JSON payloads > 1 KB (faster API transfers on mobile/low-bandwidth)
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip')) return next();
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    const raw = JSON.stringify(body);
    if (raw.length < 1024) {
      return originalJson(body);
    }
    const gz = zlib.gzipSync(Buffer.from(raw, 'utf8'));
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    return res.send(gz);
  };
  next();
});

// Initialize Database
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE,
    password TEXT,
    is_admin BOOLEAN DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    mode TEXT,
    text TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS verifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    word TEXT,
    is_real BOOLEAN DEFAULT 1,
    feedback TEXT,
    status TEXT DEFAULT 'PENDING',
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
  );
`);

// Migration: Ensure Status and Recovery columns/tables exist
try { db.prepare('SELECT status FROM verifications LIMIT 1').get(); } catch (e) { db.exec("ALTER TABLE verifications ADD COLUMN status TEXT DEFAULT 'PENDING'"); }
try { db.prepare('SELECT recovery_hash FROM users LIMIT 1').get(); } catch (e) { db.exec('ALTER TABLE users ADD COLUMN recovery_hash TEXT'); }
try { db.prepare('SELECT email_verified FROM users LIMIT 1').get(); } catch (e) { db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER DEFAULT 1'); }

db.exec(`
  CREATE TABLE IF NOT EXISTS password_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    channel TEXT NOT NULL,
    code_hash TEXT,
    status TEXT DEFAULT 'PENDING',
    attempts INTEGER DEFAULT 0,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS email_verifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    code_hash TEXT NOT NULL,
    status TEXT DEFAULT 'ACTIVE',
    attempts INTEGER DEFAULT 0,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS animation_edits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    word TEXT NOT NULL,
    lang TEXT DEFAULT 'fsl',
    source_type TEXT DEFAULT 'manual',
    notes TEXT DEFAULT '',
    speed_scale REAL DEFAULT 1.0,
    frame_count INTEGER NOT NULL,
    frames_gz BLOB NOT NULL,
    status TEXT DEFAULT 'PENDING',
    reviewer_id INTEGER,
    review_notes TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    reviewed_at DATETIME,
    FOREIGN KEY(user_id) REFERENCES users(id)
  );
  CREATE INDEX IF NOT EXISTS idx_animation_edits_status ON animation_edits(status, id DESC);
  CREATE INDEX IF NOT EXISTS idx_animation_edits_user ON animation_edits(user_id, id DESC);
`);

// Self-hosted zero-API SVG / Math anti-spam CAPTCHA store
const captchaStore = new Map();
const CAPTCHA_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const pruneExpiredCaptchas = () => {
  const now = Date.now();
  for (const [k, v] of captchaStore.entries()) {
    if (v.expiresAt <= now) captchaStore.delete(k);
  }
  if (captchaStore.size > 2000) {
    const oldest = Array.from(captchaStore.keys()).slice(0, 500);
    for (const k of oldest) captchaStore.delete(k);
  }
};

const createCaptchaSvg = (mode = 'svg') => {
  pruneExpiredCaptchas();
  let answer = '';
  let tokens = [];
  if (mode === 'math') {
    const a = crypto.randomInt(3, 18);
    const b = crypto.randomInt(2, 12);
    answer = String(a + b);
    tokens = `${a}+${b}=?`.split('');
  } else {
    for (let i = 0; i < 5; i++) {
      const ch = CAPTCHA_ALPHABET[crypto.randomInt(0, CAPTCHA_ALPHABET.length)];
      answer += ch;
      tokens.push(ch);
    }
  }

  const lines = Array.from({ length: 5 }, () => {
    const x1 = crypto.randomInt(0, 35);
    const y1 = crypto.randomInt(4, 52);
    const x2 = crypto.randomInt(140, 180);
    const y2 = crypto.randomInt(4, 52);
    const cx = crypto.randomInt(50, 130);
    const cy = crypto.randomInt(4, 52);
    return `<path d="M${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}" fill="none" stroke="currentColor" stroke-opacity="0.24" stroke-width="1.4"/>`;
  }).join('');

  const dots = Array.from({ length: 18 }, () => {
    const cx = crypto.randomInt(6, 174);
    const cy = crypto.randomInt(6, 50);
    const r = (crypto.randomInt(10, 22) / 10).toFixed(1);
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor" fill-opacity="0.22"/>`;
  }).join('');

  const step = Math.floor(150 / Math.max(1, tokens.length));
  const charsSvg = tokens
    .map((ch, idx) => {
      const x = 16 + idx * step + crypto.randomInt(-2, 3);
      const y = crypto.randomInt(32, 41);
      const rot = crypto.randomInt(-18, 19);
      const size = mode === 'math' ? 21 : 25;
      return `<text x="${x}" y="${y}" transform="rotate(${rot} ${x} ${y})" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="${size}" font-weight="700" fill="currentColor">${ch}</text>`;
    })
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 56" width="180" height="56" role="img" aria-label="Security verification challenge">${lines}${dots}${charsSvg}</svg>`;
  const id = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
  captchaStore.set(id, { answer: answer.toUpperCase(), expiresAt: Date.now() + 5 * 60 * 1000 });
  return { id, svg, mode: mode === 'math' ? 'math' : 'svg' };
};

const verifyCaptchaChallenge = (captchaId, captchaAnswer, honeypot) => {
  if (String(honeypot || '').trim().length > 0) {
    return { ok: false, message: 'Automated submission blocked.' };
  }
  const id = String(captchaId || '').trim();
  const ans = String(captchaAnswer || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!id || !ans) {
    return { ok: false, message: 'Complete the anti-spam verification check.' };
  }
  const entry = captchaStore.get(id);
  captchaStore.delete(id);
  if (!entry || entry.expiresAt <= Date.now()) {
    return { ok: false, message: 'Security check expired. Refresh the challenge and try again.' };
  }
  if (entry.answer !== ans) {
    return { ok: false, message: 'Incorrect verification characters. Try the new challenge.' };
  }
  return { ok: true };
};

app.get('/api/captcha', (req, res) => {
  const mode = req.query?.mode === 'math' ? 'math' : 'svg';
  const challenge = createCaptchaSvg(mode);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, ...challenge });
});

const getMailConfig = () => {
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').replace(/\s+/g, '');
  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const from = (process.env.SMTP_FROM || (user ? `BISIG <${user}>` : '')).trim();
  return { user, pass, host, port, from, enabled: Boolean(user && pass) };
};

const sendResetOtpEmail = async (toEmail, code) => {
  const cfg = getMailConfig();
  if (!cfg.enabled) throw new Error('SMTP not configured');
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: { user: cfg.user, pass: cfg.pass },
  });
  await transporter.sendMail({
    from: cfg.from,
    to: toEmail,
    subject: 'BISIG Password Reset Code',
    text: `Your BISIG password reset code is: ${code}\n\nThis code expires in 15 minutes and can only be used once. If you did not request a password reset, you can safely ignore this message.`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #d0d7de; border-radius: 10px; color: #1f2328;">
        <h2 style="margin: 0 0 8px; font-size: 18px;">BISIG Password Reset</h2>
        <p style="margin: 0 0 16px; font-size: 14px; color: #59636e;">Enter the 6-digit verification code below to reset your password:</p>
        <div style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; padding: 14px 18px; background: #f6f8fa; border: 1px solid #d0d7de; border-radius: 8px; text-align: center; margin-bottom: 16px;">${code}</div>
        <p style="margin: 0; font-size: 12px; color: #59636e;">Valid for 15 minutes · Single use only. If you did not request this reset, ignore this email.</p>
      </div>
    `,
  });
};

const sendVerificationOtpEmail = async (toEmail, code) => {
  const cfg = getMailConfig();
  if (!cfg.enabled) throw new Error('SMTP not configured');
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: { user: cfg.user, pass: cfg.pass },
  });
  await transporter.sendMail({
    from: cfg.from,
    to: toEmail,
    subject: 'Verify your BISIG email address',
    text: `Welcome to BISIG! Enter this 6-digit code to verify your email address: ${code}\n\nValid for 15 minutes. Unverified accounts cannot reset or change passwords and are deleted on sign out.`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #d0d7de; border-radius: 10px; color: #1f2328;">
        <h2 style="margin: 0 0 8px; font-size: 18px;">Verify your BISIG email</h2>
        <p style="margin: 0 0 16px; font-size: 14px; color: #59636e;">Enter this 6-digit verification code in the onboarding screen to activate your BISIG account:</p>
        <div style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; padding: 14px 18px; background: #f6f8fa; border: 1px solid #d0d7de; border-radius: 8px; text-align: center; margin-bottom: 16px;">${code}</div>
        <p style="margin: 0; font-size: 12px; color: #59636e;">Valid for 15 minutes. Unverified accounts are removed upon sign out.</p>
      </div>
    `,
  });
};

const generateRecoveryKey = () => {
  const hex = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `BSG-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
};

const normalizeRecoveryInput = (val) => String(val || '').trim().toUpperCase();

const findUserByUsername = (rawUsername) => {
  const clean = String(rawUsername || '').trim();
  if (!clean) return null;
  return (
    db.prepare('SELECT * FROM users WHERE username = ?').get(clean) ||
    db.prepare('SELECT * FROM users WHERE LOWER(TRIM(username)) = LOWER(?)').get(clean) ||
    null
  );
};

// Auth Capabilities
app.get('/api/auth/capabilities', (_req, res) => {
  res.json({ emailResetEnabled: getMailConfig().enabled });
});

// Auth Routes
app.post('/api/signup', async (req, res) => {
  const cleanUsername = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const { captchaId, captchaAnswer, website } = req.body || {};

  const capCheck = verifyCaptchaChallenge(captchaId, captchaAnswer, website);
  if (!capCheck.ok) {
    return res.status(400).json({ success: false, message: capCheck.message });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanUsername)) {
    return res.status(400).json({ success: false, message: 'Enter a valid email address so we can send a verification code.' });
  }
  if (password.trim().length < 6) {
    return res.status(400).json({ success: false, message: 'Password must be at least 6 characters.' });
  }
  try {
    const existing = findUserByUsername(cleanUsername);
    if (existing) {
      return res.status(400).json({
        success: false,
        message: existing.email_verified
          ? 'An account with this email already exists.'
          : 'This email has an unverified account pending. Sign in to finish verifying or delete it.',
      });
    }
    const hashedPassword = await bcrypt.hash(password, 10);
    const recoveryKey = generateRecoveryKey();
    const recoveryHash = await bcrypt.hash(recoveryKey, 10);
    const info = db
      .prepare('INSERT INTO users (username, password, is_admin, recovery_hash, email_verified) VALUES (?, ?, 0, ?, 0)')
      .run(cleanUsername, hashedPassword, recoveryHash);
    const userId = Number(info.lastInsertRowid);

    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = await bcrypt.hash(code, 10);
    db.prepare(
      "INSERT INTO email_verifications (user_id, code_hash, status, expires_at) VALUES (?, ?, 'ACTIVE', datetime('now', '+15 minutes'))",
    ).run(userId, codeHash);

    let emailSent = false;
    if (getMailConfig().enabled) {
      try {
        await sendVerificationOtpEmail(cleanUsername, code);
        emailSent = true;
      } catch (err) {
        console.error('Signup verification email failed:', err?.message || err);
      }
    }

    res.json({
      success: true,
      userId,
      username: cleanUsername,
      isAdmin: false,
      emailVerified: false,
      emailSent,
      recoveryKey,
    });
  } catch (err) {
    res.status(400).json({ success: false, message: 'Could not create account.' });
  }
});

app.post('/api/verify-email', async (req, res) => {
  const userId = Number(req.body?.userId);
  const code = String(req.body?.code || '').replace(/\s+/g, '');
  if (!Number.isFinite(userId) || userId <= 0 || !code) {
    return res.status(400).json({ success: false, message: 'Enter your 6-digit verification code.' });
  }
  const user = db.prepare('SELECT id, username, email_verified FROM users WHERE id = ?').get(userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'Account not found.' });
  }
  if (user.email_verified) {
    return res.json({ success: true, emailVerified: true });
  }
  const active = db
    .prepare(
      "SELECT * FROM email_verifications WHERE user_id = ? AND status = 'ACTIVE' AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1",
    )
    .get(userId);
  if (!active || active.attempts >= 5) {
    return res.status(400).json({ success: false, message: 'Verification code is invalid or expired. Request a new code.' });
  }
  const ok = await bcrypt.compare(code, active.code_hash);
  if (!ok) {
    const nextAttempts = (active.attempts || 0) + 1;
    db.prepare(
      "UPDATE email_verifications SET attempts = ?, status = CASE WHEN ? >= 5 THEN 'EXPIRED' ELSE status END WHERE id = ?",
    ).run(nextAttempts, nextAttempts, active.id);
    return res.status(400).json({
      success: false,
      message: nextAttempts >= 5 ? 'Too many invalid attempts. Request a new code.' : 'Incorrect verification code.',
    });
  }
  db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(userId);
  db.prepare("UPDATE email_verifications SET status = 'USED' WHERE user_id = ? AND status = 'ACTIVE'").run(userId);
  res.json({ success: true, emailVerified: true, message: 'Email verified! Your account is now fully active.' });
});

app.post('/api/resend-verification', async (req, res) => {
  const userId = Number(req.body?.userId);
  const user = db.prepare('SELECT id, username, email_verified FROM users WHERE id = ?').get(userId);
  if (!user) return res.status(404).json({ success: false, message: 'Account not found.' });
  if (user.email_verified) return res.json({ success: true, alreadyVerified: true });

  const recent = db
    .prepare(
      "SELECT id FROM email_verifications WHERE user_id = ? AND created_at >= datetime('now', '-45 seconds') AND status = 'ACTIVE' LIMIT 1",
    )
    .get(userId);
  if (recent) {
    return res.status(429).json({ success: false, message: 'Verification email was sent moments ago. Wait ~1 minute to resend.' });
  }

  db.prepare("UPDATE email_verifications SET status = 'EXPIRED' WHERE user_id = ? AND status = 'ACTIVE'").run(userId);
  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = await bcrypt.hash(code, 10);
  db.prepare(
    "INSERT INTO email_verifications (user_id, code_hash, status, expires_at) VALUES (?, ?, 'ACTIVE', datetime('now', '+15 minutes'))",
  ).run(userId, codeHash);

  if (!getMailConfig().enabled) {
    return res.status(400).json({ success: false, message: 'Email delivery is not enabled on this server.' });
  }
  try {
    await sendVerificationOtpEmail(user.username, code);
    res.json({ success: true, message: `Verification code sent to ${user.username}.` });
  } catch (err) {
    console.error('Resend verification failed:', err?.message || err);
    res.status(500).json({ success: false, message: 'Could not send verification email right now.' });
  }
});

// Delete ONLY unverified account permanently when signing out before verifying email
app.post('/api/auth/delete-unverified', (req, res) => {
  const userId = Number(req.body?.userId);
  if (!Number.isFinite(userId) || userId <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid user id.' });
  }
  const user = db.prepare('SELECT id, email_verified FROM users WHERE id = ?').get(userId);
  if (!user) {
    return res.json({ success: true, deleted: false });
  }
  if (user.email_verified) {
    return res.status(403).json({ success: false, message: 'Verified accounts are preserved on sign out.' });
  }
  const purge = db.transaction((uid) => {
    db.prepare('DELETE FROM email_verifications WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM verifications WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM history WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM users WHERE id = ? AND email_verified = 0').run(uid);
  });
  purge(userId);
  res.json({ success: true, deleted: true });
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  const user = findUserByUsername(username);
  if (user && (await bcrypt.compare(String(password || ''), user.password))) {
    res.json({
      success: true,
      userId: user.id,
      username: user.username,
      isAdmin: !!user.is_admin,
      emailVerified: !!user.email_verified,
      hasRecoveryKey: !!user.recovery_hash,
    });
  } else {
    res.status(401).json({ success: false, message: 'Invalid credentials' });
  }
});

// Signed-in Change Password
app.post('/api/change-password', async (req, res) => {
  const userId = Number(req.body?.userId);
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (!Number.isFinite(userId) || userId <= 0 || newPassword.trim().length < 6) {
    return res.status(400).json({ success: false, message: 'New password must be at least 6 characters.' });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'Account not found.' });
  }
  if (!user.email_verified) {
    return res.status(403).json({
      success: false,
      code: 'EMAIL_UNVERIFIED',
      message: 'Verify your email address first before changing your password.',
    });
  }
  if (!(await bcrypt.compare(currentPassword, user.password))) {
    return res.status(401).json({ success: false, message: 'Current password is incorrect.' });
  }
  if (await bcrypt.compare(newPassword, user.password)) {
    return res.status(400).json({ success: false, message: 'New password must be different from your current password.' });
  }
  const nextHash = await bcrypt.hash(newPassword, 10);
  db.prepare('UPDATE users SET password = ? WHERE id = ?').run(nextHash, userId);
  res.json({ success: true, message: 'Password updated successfully.' });
});

// Regenerate Recovery Key while signed in
app.post('/api/recovery-key/regenerate', async (req, res) => {
  const userId = Number(req.body?.userId);
  const currentPassword = String(req.body?.currentPassword || '');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'Account not found.' });
  }
  if (!user.email_verified) {
    return res.status(403).json({
      success: false,
      code: 'EMAIL_UNVERIFIED',
      message: 'Verify your email address first before generating a recovery key.',
    });
  }
  if (!(await bcrypt.compare(currentPassword, user.password))) {
    return res.status(401).json({ success: false, message: 'Enter your current password to generate a new recovery key.' });
  }
  const recoveryKey = generateRecoveryKey();
  const recoveryHash = await bcrypt.hash(recoveryKey, 10);
  db.prepare('UPDATE users SET recovery_hash = ? WHERE id = ?').run(recoveryHash, userId);
  res.json({ success: true, recoveryKey });
});

// Forgot Password (Email OTP or Admin Reset Request)
app.post('/api/forgot-password', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const channel = req.body?.channel === 'admin' ? 'admin' : 'email';
  const { captchaId, captchaAnswer, website } = req.body || {};

  const capCheck = verifyCaptchaChallenge(captchaId, captchaAnswer, website);
  if (!capCheck.ok) {
    return res.status(400).json({ success: false, message: capCheck.message });
  }
  if (!username) {
    return res.status(400).json({ success: false, message: 'Enter your account email or username.' });
  }

  const mailCfg = getMailConfig();
  if (channel === 'email' && !mailCfg.enabled) {
    return res.status(400).json({
      success: false,
      message: 'Automated email reset is not enabled yet. Use Recovery Key or Request Admin Reset.',
    });
  }

  const user = findUserByUsername(username);
  if (!user) {
    return res.json({
      success: true,
      channel,
      message:
        channel === 'email'
          ? 'If an account matches that email, a 6-digit verification code has been sent.'
          : 'If an account matches that username, an administrator reset request has been logged.',
    });
  }

  if (!user.email_verified) {
    return res.status(403).json({
      success: false,
      code: 'EMAIL_UNVERIFIED',
      message: 'This account email is not verified yet. Sign in and verify your email first before recovering your password.',
    });
  }

  const recent = db
    .prepare(
      "SELECT id FROM password_resets WHERE user_id = ? AND created_at >= datetime('now', '-45 seconds') AND status IN ('PENDING', 'CODE_ISSUED') LIMIT 1",
    )
    .get(user.id);
  if (recent) {
    return res.status(429).json({
      success: false,
      message: 'A reset request was recently sent. Please wait ~1 minute before trying again.',
    });
  }

  db.prepare(
    "UPDATE password_resets SET status = 'EXPIRED' WHERE user_id = ? AND status IN ('PENDING', 'CODE_ISSUED')",
  ).run(user.id);

  if (channel === 'email') {
    if (!user.username.includes('@')) {
      return res.status(400).json({
        success: false,
        message: 'This account does not have a valid email address. Use Recovery Key or Request Admin Reset.',
      });
    }
    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = await bcrypt.hash(code, 10);
    const info = db
      .prepare(
        "INSERT INTO password_resets (user_id, channel, code_hash, status, expires_at) VALUES (?, 'EMAIL_OTP', ?, 'CODE_ISSUED', datetime('now', '+15 minutes'))",
      )
      .run(user.id, codeHash);
    try {
      await sendResetOtpEmail(user.username, code);
      return res.json({
        success: true,
        channel: 'email',
        message: 'If an account matches that email, a 6-digit verification code has been sent (expires in 15 min).',
      });
    } catch (err) {
      console.error('SMTP reset email failed:', err?.message || err);
      db.prepare("UPDATE password_resets SET status = 'FAILED' WHERE id = ?").run(info.lastInsertRowid);
      return res.status(500).json({
        success: false,
        message: 'Could not deliver reset email right now. Use your Recovery Key or Request Admin Reset.',
      });
    }
  }

  db.prepare(
    "INSERT INTO password_resets (user_id, channel, code_hash, status, expires_at) VALUES (?, 'ADMIN_REQUEST', NULL, 'PENDING', datetime('now', '+24 hours'))",
  ).run(user.id);
  return res.json({
    success: true,
    channel: 'admin',
    message: 'Reset request logged for administrator review. Ask an admin to issue a 1-time reset code.',
  });
});

// Complete Reset via Email/Admin 6-digit Code OR One-Time Recovery Key
app.post('/api/reset-password', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const method = req.body?.method === 'recovery' ? 'recovery' : 'code';
  const secret = String(req.body?.secret || '');
  const newPassword = String(req.body?.newPassword || '');

  if (!username || !secret.trim()) {
    return res.status(400).json({ success: false, message: 'Account email and reset code/recovery key are required.' });
  }
  if (newPassword.trim().length < 6) {
    return res.status(400).json({ success: false, message: 'New password must be at least 6 characters.' });
  }

  const user = findUserByUsername(username);
  if (!user) {
    return res.status(400).json({ success: false, message: 'Invalid reset credentials or expired code.' });
  }
  if (!user.email_verified) {
    return res.status(403).json({
      success: false,
      code: 'EMAIL_UNVERIFIED',
      message: 'This account email is not verified yet. Sign in and verify your email before resetting the password.',
    });
  }

  if (method === 'recovery') {
    if (!user.recovery_hash || !(await bcrypt.compare(normalizeRecoveryInput(secret), user.recovery_hash))) {
      return res.status(400).json({ success: false, message: 'Invalid email or recovery key.' });
    }
    if (await bcrypt.compare(newPassword, user.password)) {
      return res.status(400).json({
        success: false,
        message: 'New password must be different from your current password.',
      });
    }
    const nextPasswordHash = await bcrypt.hash(newPassword, 10);
    const nextRecoveryKey = generateRecoveryKey();
    const nextRecoveryHash = await bcrypt.hash(nextRecoveryKey, 10);
    db.prepare('UPDATE users SET password = ?, recovery_hash = ? WHERE id = ?').run(
      nextPasswordHash,
      nextRecoveryHash,
      user.id,
    );
    db.prepare(
      "UPDATE password_resets SET status = 'EXPIRED' WHERE user_id = ? AND status IN ('PENDING', 'CODE_ISSUED')",
    ).run(user.id);
    return res.json({
      success: true,
      recoveryKey: nextRecoveryKey,
      message: 'Password reset! Save your new one-time recovery key shown below.',
    });
  }

  const activeRow = db
    .prepare(
      "SELECT * FROM password_resets WHERE user_id = ? AND status = 'CODE_ISSUED' AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1",
    )
    .get(user.id);
  if (!activeRow || !activeRow.code_hash || activeRow.attempts >= 5) {
    return res.status(400).json({ success: false, message: 'Reset code is invalid or expired. Request a new code.' });
  }

  const cleanCode = secret.replace(/\s+/g, '');
  const matched = await bcrypt.compare(cleanCode, activeRow.code_hash);
  if (!matched) {
    const nextAttempts = (activeRow.attempts || 0) + 1;
    db.prepare("UPDATE password_resets SET attempts = ?, status = CASE WHEN ? >= 5 THEN 'EXPIRED' ELSE status END WHERE id = ?").run(
      nextAttempts,
      nextAttempts,
      activeRow.id,
    );
    return res.status(400).json({
      success: false,
      message: nextAttempts >= 5 ? 'Too many incorrect attempts. Request a new reset code.' : 'Incorrect verification code.',
    });
  }

  if (await bcrypt.compare(newPassword, user.password)) {
    return res.status(400).json({
      success: false,
      message: 'New password must be different from your current password.',
    });
  }

  const nextPasswordHash = await bcrypt.hash(newPassword, 10);
  db.prepare('UPDATE users SET password = ? WHERE id = ?').run(nextPasswordHash, user.id);
  db.prepare("UPDATE password_resets SET status = 'USED' WHERE id = ?").run(activeRow.id);
  return res.json({
    success: true,
    message: 'Password updated! You can sign in now with your new password.',
  });
});

const VERIFIED_FILE = path.join(__dirname, '../src/data/verified_signs.json');
const DICTIONARY_FILE = path.join(__dirname, '../src/data/fsl_dictionary.json');

const readJsonArray = (filePath) => {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

let cachedVerifiedMtime = 0;
let cachedVerifiedList = null;
let cachedCorpusSummaryMtime = -1;
let cachedCorpusSummary = null;

const getVerifiedList = () => {
  try {
    const st = fs.statSync(VERIFIED_FILE);
    if (!cachedVerifiedList || st.mtimeMs !== cachedVerifiedMtime) {
      cachedVerifiedList = readJsonArray(VERIFIED_FILE);
      cachedVerifiedMtime = st.mtimeMs;
    }
    return cachedVerifiedList;
  } catch {
    return [];
  }
};

const getUnverifiedCorpusSummary = () => {
  const verifiedList = getVerifiedList();
  if (cachedCorpusSummary && cachedCorpusSummaryMtime === cachedVerifiedMtime) {
    return cachedCorpusSummary;
  }
  const verifiedSet = new Set(verifiedList);
  const dictList = readJsonArray(DICTIONARY_FILE);
  const totalDictionaryCount = dictList.length;
  const unverifiedTerms = [];
  for (let i = 0; i < dictList.length; i += 1) {
    const item = dictList[i];
    if (item && item.word && !verifiedSet.has(item.word)) {
      unverifiedTerms.push({ id: item.id, word: item.word, category: item.category || 'General' });
    }
  }
  cachedCorpusSummary = {
    verifiedCount: verifiedList.length,
    totalDictionaryCount,
    unverifiedTerms,
  };
  cachedCorpusSummaryMtime = cachedVerifiedMtime;
  return cachedCorpusSummary;
};

const writeVerifiedList = (words) => {
  const unique = Array.from(new Set(words.map((w) => String(w).trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b),
  );
  fs.writeFileSync(VERIFIED_FILE, JSON.stringify(unique, null, 2) + '\n');
  cachedVerifiedList = unique;
  cachedCorpusSummary = null;
  try {
    cachedVerifiedMtime = fs.statSync(VERIFIED_FILE).mtimeMs;
  } catch {
    /* ignore */
  }
  return unique;
};

const getCallerUser = (req) => {
  const rawId = req.headers['x-user-id'] || req.query?.adminUserId || req.body?.adminUserId;
  const userId = Number(rawId);
  if (!Number.isFinite(userId) || userId <= 0) return null;
  return db.prepare('SELECT id, username, is_admin FROM users WHERE id = ?').get(userId) || null;
};

const requireAdminUser = (req, res) => {
  const caller = getCallerUser(req);
  if (!caller || !caller.is_admin) {
    res.status(403).json({ success: false, message: 'Administrator permissions required' });
    return null;
  }
  return caller;
};

// Verified dictionary registry
app.get('/api/verified-signs', (_req, res) => {
  const verified = getVerifiedList();
  const { totalDictionaryCount } = getUnverifiedCorpusSummary();
  res.json({ success: true, count: verified.length, total: totalDictionaryCount, verified });
});

// Stats
app.get('/api/user-stats/:userId', (req, res) => {
  try {
    const userId = Number(req.params.userId);
    const user = db.prepare('SELECT id, username, is_admin, recovery_hash, email_verified FROM users WHERE id = ?').get(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const historyCount = db.prepare('SELECT COUNT(*) as count FROM history WHERE user_id = ?').get(userId).count;
    const verifyCount = db.prepare('SELECT COUNT(*) as count FROM verifications WHERE user_id = ?').get(userId).count;
    const feedbacks = db.prepare('SELECT * FROM verifications WHERE user_id = ? ORDER BY timestamp DESC').all(userId);
    const approvedCount = feedbacks.filter((f) => f.status === 'APPROVED').length;
    const pendingCount = feedbacks.filter((f) => f.status === 'PENDING').length;
    const rejectedCount = feedbacks.filter((f) => f.status === 'REJECTED').length;

    const historyLimit = Math.min(Math.max(Number(req.query?.historyLimit) || 250, 1), 1000);
    const recentHistory = db.prepare(`
      SELECT * FROM history
      WHERE user_id = ?
      AND id IN (SELECT MAX(id) FROM history WHERE user_id = ? GROUP BY mode, LOWER(TRIM(text)))
      ORDER BY id DESC
      LIMIT ?
    `).all(userId, userId, historyLimit);

    const studioEdits = db.prepare(`
      SELECT id, word, lang, source_type, notes, speed_scale, frame_count, status, review_notes, created_at, reviewed_at
      FROM animation_edits
      WHERE user_id = ?
      ORDER BY id DESC
      LIMIT 100
    `).all(userId);
    const approvedStudioCount = studioEdits.filter((s) => s.status === 'APPROVED').length;

    const points = historyCount * 10 + verifyCount * 50 + approvedStudioCount * 75;
    const level = Math.floor(points / 100) + 1;

    const leaderboard = db.prepare(`
      SELECT u.id,
        (SELECT COUNT(*) FROM history h WHERE h.user_id = u.id) * 10 +
        (SELECT COUNT(*) FROM verifications v WHERE v.user_id = u.id) * 50 +
        (SELECT COUNT(*) FROM animation_edits ae WHERE ae.user_id = u.id AND ae.status = 'APPROVED') * 75 AS pts
      FROM users u
      ORDER BY pts DESC, u.id ASC
    `).all();
    const rankIndex = leaderboard.findIndex((row) => row.id === userId);
    const rank = `#${rankIndex >= 0 ? rankIndex + 1 : 1}`;

    res.json({
      success: true,
      userId: user.id,
      username: user.username,
      isAdmin: !!user.is_admin,
      emailVerified: !!user.email_verified,
      hasRecoveryKey: !!user.recovery_hash,
      points,
      streak: historyCount > 0 || verifyCount > 0 ? 1 : 0,
      donations: verifyCount,
      historyCount,
      approvedCount,
      pendingCount,
      rejectedCount,
      rank,
      level,
      feedbacks,
      studioEdits,
      studioEditsCount: studioEdits.length,
      approvedStudioCount,
      recentHistory,
    });
  } catch (err) {
    res.status(500).json({ success: false });
  }
});

// Verify
app.post('/api/verify', (req, res) => {
  const { userId, word, isReal, feedback } = req.body;
  db.prepare('INSERT INTO verifications (user_id, word, is_real, feedback, status) VALUES (?, ?, ?, ?, ?)').run(
    userId,
    word,
    isReal ? 1 : 0,
    feedback || '',
    'PENDING',
  );
  res.json({ success: true });
});

// Admin Overview
app.get('/api/admin/overview', (req, res) => {
  const admin = requireAdminUser(req, res);
  if (!admin) return;

  try {
    const pending = db.prepare(`
      SELECT v.*, u.username
      FROM verifications v
      JOIN users u ON v.user_id = u.id
      WHERE v.status = 'PENDING'
      ORDER BY v.timestamp DESC, v.id DESC
    `).all();

    const recentModerated = db.prepare(`
      SELECT v.*, u.username
      FROM verifications v
      JOIN users u ON v.user_id = u.id
      WHERE v.status != 'PENDING'
      ORDER BY v.timestamp DESC, v.id DESC
      LIMIT 200
    `).all();

    const users = db.prepare(`
      SELECT u.id, u.username, u.is_admin, u.email_verified,
        CASE WHEN u.recovery_hash IS NOT NULL AND u.recovery_hash != '' THEN 1 ELSE 0 END AS has_recovery_key,
        (SELECT COUNT(*) FROM history h WHERE h.user_id = u.id) AS history_count,
        (SELECT COUNT(*) FROM verifications v WHERE v.user_id = u.id) AS verify_count,
        (SELECT COUNT(*) FROM verifications v WHERE v.user_id = u.id AND v.status = 'APPROVED') AS approved_count
      FROM users u
      ORDER BY (history_count * 10 + verify_count * 50) DESC, u.id ASC
    `).all().map((u) => ({
      ...u,
      is_admin: !!u.is_admin,
      email_verified: !!u.email_verified,
      has_recovery_key: !!u.has_recovery_key,
      points: u.history_count * 10 + u.verify_count * 50,
    }));

    const { verifiedCount, totalDictionaryCount, unverifiedTerms } = getUnverifiedCorpusSummary();

    const counts = db.prepare(`
      SELECT
        SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) AS pendingCount,
        SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END) AS approvedCount,
        SUM(CASE WHEN status = 'REJECTED' THEN 1 ELSE 0 END) AS rejectedCount
      FROM verifications
    `).get();
    const totalTranslations = db.prepare('SELECT COUNT(*) as count FROM history').get().count;
    const passwordResets = db
      .prepare(`
        SELECT r.id, r.user_id, u.username, r.channel, r.status, r.expires_at, r.created_at
        FROM password_resets r
        JOIN users u ON r.user_id = u.id
        WHERE r.status IN ('PENDING', 'CODE_ISSUED') AND r.expires_at > datetime('now')
        ORDER BY r.id DESC
      `)
      .all();

    const studioPendingCount = db.prepare("SELECT COUNT(*) as count FROM animation_edits WHERE status = 'PENDING'").get().count;
    const studioEdits = db.prepare(`
      SELECT ae.id, ae.user_id, u.username, ae.word, ae.lang, ae.source_type, ae.notes,
        ae.speed_scale, ae.frame_count, ae.status, ae.review_notes, ae.created_at, ae.reviewed_at
      FROM animation_edits ae
      JOIN users u ON ae.user_id = u.id
      ORDER BY CASE WHEN ae.status = 'PENDING' THEN 0 ELSE 1 END, ae.id DESC
      LIMIT 250
    `).all();

    res.json({
      success: true,
      summary: {
        pendingCount: counts?.pendingCount || 0,
        approvedCount: counts?.approvedCount || 0,
        rejectedCount: counts?.rejectedCount || 0,
        studioPendingCount: studioPendingCount || 0,
        pendingResetsCount: passwordResets.filter((r) => r.status === 'PENDING').length,
        totalUsers: users.length,
        adminUsers: users.filter((u) => u.is_admin).length,
        totalTranslations,
        verifiedCount,
        totalDictionaryCount,
        unverifiedCount: unverifiedTerms.length,
      },
      pending,
      recentModerated,
      users,
      unverifiedTerms,
      passwordResets,
      studioEdits,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Failed to load admin overview' });
  }
});

// Admin Issue 1-Time Password Reset Code (15 min)
app.post('/api/admin/issue-reset-code', async (req, res) => {
  const admin = requireAdminUser(req, res);
  if (!admin) return;

  const targetUserId = Number(req.body?.targetUserId);
  const targetUser = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetUserId);
  if (!targetUser) {
    return res.status(404).json({ success: false, message: 'Target user not found' });
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = await bcrypt.hash(code, 10);
  db.prepare(
    "UPDATE password_resets SET status = 'EXPIRED' WHERE user_id = ? AND status IN ('PENDING', 'CODE_ISSUED')",
  ).run(targetUser.id);
  db.prepare(
    "INSERT INTO password_resets (user_id, channel, code_hash, status, expires_at) VALUES (?, 'ADMIN_ISSUE', ?, 'CODE_ISSUED', datetime('now', '+15 minutes'))",
  ).run(targetUser.id, codeHash);

  res.json({
    success: true,
    targetUserId: targetUser.id,
    username: targetUser.username,
    code,
    expiresInMinutes: 15,
  });
});

app.post('/api/admin/dismiss-reset', (req, res) => {
  const admin = requireAdminUser(req, res);
  if (!admin) return;
  const resetId = Number(req.body?.resetId);
  if (!Number.isFinite(resetId) || resetId <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid reset request id' });
  }
  db.prepare("UPDATE password_resets SET status = 'EXPIRED' WHERE id = ?").run(resetId);
  res.json({ success: true });
});

// Admin Toggle Role
app.post('/api/admin/toggle-role', (req, res) => {
  const admin = requireAdminUser(req, res);
  if (!admin) return;

  const targetUserId = Number(req.body?.targetUserId);
  const nextIsAdmin = req.body?.isAdmin ? 1 : 0;
  if (!Number.isFinite(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid target user' });
  }
  if (targetUserId === admin.id && nextIsAdmin === 0) {
    return res.status(400).json({ success: false, message: 'You cannot revoke your own admin role while signed in' });
  }

  db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(nextIsAdmin, targetUserId);
  res.json({ success: true, targetUserId, isAdmin: !!nextIsAdmin });
});

app.post('/api/admin/verify-user', (req, res) => {
  const admin = requireAdminUser(req, res);
  if (!admin) return;
  const targetUserId = Number(req.body?.targetUserId);
  if (!Number.isFinite(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid target user' });
  }
  db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(targetUserId);
  db.prepare("UPDATE email_verifications SET status = 'USED' WHERE user_id = ? AND status = 'ACTIVE'").run(targetUserId);
  res.json({ success: true, targetUserId, emailVerified: true });
});

// Admin Toggle Word Verification Status
app.post('/api/admin/toggle-verified', (req, res) => {
  const admin = requireAdminUser(req, res);
  if (!admin) return;

  const word = String(req.body?.word || '').trim();
  const makeVerified = !!req.body?.verified;
  if (!word) {
    return res.status(400).json({ success: false, message: 'Word is required' });
  }

  try {
    const current = readJsonArray(VERIFIED_FILE);
    const updated = makeVerified
      ? writeVerifiedList([...current, word])
      : writeVerifiedList(current.filter((w) => w !== word));
    res.json({ success: true, word, verified: makeVerified, verifiedCount: updated.length });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to update verified registry' });
  }
});

// Admin Approve/Reject
app.post('/api/admin/action', (req, res) => {
  const { id, word, action } = req.body;
  try {
    if (action === 'APPROVE') {
      db.prepare('UPDATE verifications SET status = ? WHERE id = ?').run('APPROVED', id);
      const verified = readJsonArray(VERIFIED_FILE);
      if (word && !verified.includes(word)) {
        writeVerifiedList([...verified, word]);
      }
    } else {
      db.prepare('UPDATE verifications SET status = ? WHERE id = ?').run('REJECTED', id);
    }
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false });
  }
});

app.get('/api/admin/feedbacks', (req, res) => {
  const data = db.prepare(`
      SELECT v.*, u.username
      FROM verifications v
      JOIN users u ON v.user_id = u.id
      WHERE v.status = 'PENDING'
      ORDER BY v.timestamp DESC
  `).all();
  res.json(data);
});

// History
app.post('/api/history', (req, res) => {
  const { userId, mode, text } = req.body;
  const cleanText = text.trim();
  // Case-insensitive delete: remove any existing entry for this word/mode
  db.prepare('DELETE FROM history WHERE user_id = ? AND mode = ? AND LOWER(TRIM(text)) = LOWER(?)').run(userId, mode, cleanText);
  db.prepare('INSERT INTO history (user_id, mode, text) VALUES (?, ?, ?)').run(userId, mode, cleanText);
  res.json({ success: true });
});

app.get('/api/history/:userId', (req, res) => {
  // Use GROUP BY with LOWER/TRIM to ensure absolute uniqueness across existing data
  res.json(db.prepare(`
    SELECT * FROM history 
    WHERE user_id = ? 
    AND id IN (SELECT MAX(id) FROM history WHERE user_id = ? GROUP BY mode, LOWER(TRIM(text)))
    ORDER BY id DESC
  `).all(req.params.userId, req.params.userId));
});

app.get('/api/interpreters', (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(JSON.parse(fs.readFileSync(path.join(__dirname, '../src/data/interpreters.json'), 'utf8')));
  } catch (e) {
    res.json([]);
  }
});
app.get('/api/establishments', (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(JSON.parse(fs.readFileSync(path.join(__dirname, '../src/data/establishments.json'), 'utf8')));
  } catch (e) {
    res.json([]);
  }
});

// Animation Studio Queue & Live VM2 Override Pipeline
const VM_API_URL = (process.env.VM_API_URL || 'http://134.185.92.120:8000').replace(/\/$/, '');
const OVERRIDE_SECRET = process.env.BISIG_OVERRIDE_SECRET || 'bisig-studio-internal-key-2026';

const sanitizeStudioWord = (raw) => {
  const clean = String(raw || '').toLowerCase().trim();
  if (!clean || clean.length > 80 || !/^[a-z0-9\s\(\)]+$/.test(clean)) return null;
  return clean;
};

const roundLandmarkList = (lms) => {
  if (!Array.isArray(lms) || lms.length === 0) return null;
  const out = [];
  for (const lm of lms) {
    if (!lm || typeof lm !== 'object') continue;
    const item = {
      x: Math.round((Number(lm.x) || 0) * 10000) / 10000,
      y: Math.round((Number(lm.y) || 0) * 10000) / 10000,
      z: Math.round((Number(lm.z) || 0) * 10000) / 10000,
    };
    if (lm.visibility !== undefined && lm.visibility !== null) {
      item.visibility = Math.round((Number(lm.visibility) || 0) * 10000) / 10000;
    }
    out.push(item);
  }
  return out.length > 0 ? out : null;
};

const compactStudioFrames = (rawFrames) => {
  if (!Array.isArray(rawFrames) || rawFrames.length === 0) {
    throw new Error('Animation must contain at least 1 frame.');
  }
  if (rawFrames.length > 1200) {
    throw new Error('Animation cannot exceed 1200 frames.');
  }
  const cleaned = [];
  for (const frame of rawFrames) {
    if (!frame || typeof frame !== 'object') continue;
    cleaned.push({
      pose: roundLandmarkList(frame.pose),
      left_hand: roundLandmarkList(frame.left_hand),
      right_hand: roundLandmarkList(frame.right_hand),
      face: Array.isArray(frame.face) && frame.face.length === 0 ? [] : roundLandmarkList(frame.face),
    });
  }
  if (cleaned.length === 0) {
    throw new Error('No valid skeleton frames found in payload.');
  }
  return cleaned;
};

const pushFramesToVm2 = async ({ word, lang, frames }) => {
  const response = await fetch(`${VM_API_URL}/skeleton-override`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-override-key': OVERRIDE_SECRET,
    },
    body: JSON.stringify({ word, lang, frames }),
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok || !body?.success) {
    throw new Error(body?.detail || body?.message || `Sign API rejected override (${response.status})`);
  }
  return body;
};

app.post('/api/studio/submit', (req, res) => {
  const caller = getCallerUser(req) || (Number(req.body?.userId) > 0
    ? db.prepare('SELECT id, username, is_admin FROM users WHERE id = ?').get(Number(req.body.userId))
    : null);
  if (!caller) {
    return res.status(401).json({ success: false, message: 'Sign in required to submit studio edits.' });
  }

  const word = sanitizeStudioWord(req.body?.word);
  if (!word) {
    return res.status(400).json({ success: false, message: 'Enter a valid word (letters, numbers, spaces, parentheses).' });
  }
  const lang = req.body?.lang === 'asl' ? 'asl' : 'fsl';
  const sourceType = ['manual', 'video_import', 'webcam', 'blank'].includes(req.body?.sourceType)
    ? req.body.sourceType
    : 'manual';
  const notes = String(req.body?.notes || '').trim().slice(0, 400);
  const speedScale = Math.min(Math.max(Number(req.body?.speedScale) || 1, 0.25), 2.5);

  try {
    const cleanedFrames = compactStudioFrames(req.body?.frames);
    const gzBuffer = zlib.gzipSync(Buffer.from(JSON.stringify(cleanedFrames), 'utf8'));
    const info = db
      .prepare(
        `INSERT INTO animation_edits
          (user_id, word, lang, source_type, notes, speed_scale, frame_count, frames_gz, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
      )
      .run(caller.id, word, lang, sourceType, notes, speedScale, cleanedFrames.length, gzBuffer);

    return res.json({
      success: true,
      id: info.lastInsertRowid,
      word,
      lang,
      frameCount: cleanedFrames.length,
      status: 'PENDING',
    });
  } catch (err) {
    return res.status(400).json({ success: false, message: err?.message || 'Could not save studio submission.' });
  }
});

app.get('/api/studio/my-edits/:userId', (req, res) => {
  const userId = Number(req.params.userId);
  if (!Number.isFinite(userId) || userId <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid user id' });
  }
  const rows = db
    .prepare(
      `SELECT id, word, lang, source_type, notes, speed_scale, frame_count, status, review_notes, created_at, reviewed_at
       FROM animation_edits
       WHERE user_id = ?
       ORDER BY id DESC
       LIMIT 100`,
    )
    .all(userId);
  res.json({ success: true, edits: rows });
});

let publishedSignsCache = null;
let publishedSignsCacheAt = 0;

app.get('/api/studio/published-signs', async (_req, res) => {
  try {
    if (publishedSignsCache && Date.now() - publishedSignsCacheAt < 15000) {
      return res.json({ success: true, signs: publishedSignsCache });
    }
    const approvedRows = db
      .prepare(
        `SELECT LOWER(TRIM(word)) AS word, lang, MAX(id) AS latest_id
         FROM animation_edits
         WHERE status = 'APPROVED'
         GROUP BY LOWER(TRIM(word)), lang
         ORDER BY latest_id DESC`,
      )
      .all();

    const byKey = new Map();
    for (const row of approvedRows) {
      const clean = sanitizeStudioWord(row.word);
      if (!clean) continue;
      const langKey = row.lang === 'asl' ? 'asl' : 'fsl';
      byKey.set(`${clean}::${langKey}`, { word: clean, lang: langKey, edited: true });
    }

    try {
      const vmRes = await fetch(`${VM_API_URL}/custom-signs`, {
        signal: AbortSignal.timeout(1500),
      });
      if (vmRes.ok) {
        const vmJson = await vmRes.json();
        if (Array.isArray(vmJson?.signs)) {
          for (const item of vmJson.signs) {
            const clean = sanitizeStudioWord(item?.word);
            if (!clean) continue;
            const langKey = item?.lang === 'asl' ? 'asl' : 'fsl';
            const k = `${clean}::${langKey}`;
            const prev = byKey.get(k);
            byKey.set(k, {
              word: clean,
              lang: langKey,
              edited: prev ? true : false,
              custom: Boolean(item?.custom),
            });
          }
        }
      }
    } catch {
      // VM2 optional during local/offline dev; DB approved rows still returned
    }

    const signs = Array.from(byKey.values());
    publishedSignsCache = signs;
    publishedSignsCacheAt = Date.now();
    return res.json({ success: true, signs });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to load published signs.' });
  }
});

app.get('/api/studio/queue', (req, res) => {
  const admin = requireAdminUser(req, res);
  if (!admin) return;
  const rows = db
    .prepare(
      `SELECT ae.id, ae.user_id, u.username, ae.word, ae.lang, ae.source_type, ae.notes,
        ae.speed_scale, ae.frame_count, ae.status, ae.review_notes, ae.created_at, ae.reviewed_at
       FROM animation_edits ae
       JOIN users u ON ae.user_id = u.id
       ORDER BY CASE WHEN ae.status = 'PENDING' THEN 0 ELSE 1 END, ae.id DESC
       LIMIT 250`,
    )
    .all();
  res.json({ success: true, edits: rows });
});

app.get('/api/studio/edit/:id', (req, res) => {
  const caller = getCallerUser(req);
  if (!caller) {
    return res.status(401).json({ success: false, message: 'Sign in required' });
  }
  const editId = Number(req.params.id);
  const row = db
    .prepare(
      `SELECT ae.*, u.username
       FROM animation_edits ae
       JOIN users u ON ae.user_id = u.id
       WHERE ae.id = ?`,
    )
    .get(editId);
  if (!row) {
    return res.status(404).json({ success: false, message: 'Animation edit not found' });
  }
  if (!caller.is_admin && row.user_id !== caller.id && row.status !== 'APPROVED') {
    return res.status(403).json({ success: false, message: 'Permission denied' });
  }
  try {
    const frames = JSON.parse(zlib.gunzipSync(row.frames_gz).toString('utf8'));
    return res.json({
      success: true,
      edit: {
        id: row.id,
        userId: row.user_id,
        username: row.username,
        word: row.word,
        lang: row.lang,
        sourceType: row.source_type,
        notes: row.notes,
        speedScale: row.speed_scale,
        frameCount: row.frame_count,
        status: row.status,
        reviewNotes: row.review_notes,
        createdAt: row.created_at,
        reviewedAt: row.reviewed_at,
        frames,
      },
    });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to decode saved animation frames.' });
  }
});

app.post('/api/studio/review', async (req, res) => {
  const admin = requireAdminUser(req, res);
  if (!admin) return;

  const editId = Number(req.body?.id);
  const action = req.body?.action === 'APPROVE' ? 'APPROVE' : req.body?.action === 'REJECT' ? 'REJECT' : null;
  const reviewNotes = String(req.body?.reviewNotes || '').trim().slice(0, 400);
  if (!Number.isFinite(editId) || editId <= 0 || !action) {
    return res.status(400).json({ success: false, message: 'Valid edit id and action required.' });
  }

  const row = db.prepare('SELECT * FROM animation_edits WHERE id = ?').get(editId);
  if (!row) {
    return res.status(404).json({ success: false, message: 'Animation edit not found.' });
  }

  if (action === 'REJECT') {
    db.prepare(
      "UPDATE animation_edits SET status = 'REJECTED', reviewer_id = ?, review_notes = ?, reviewed_at = CURRENT_TIMESTAMP WHERE id = ?",
    ).run(admin.id, reviewNotes, editId);
    return res.json({ success: true, id: editId, status: 'REJECTED' });
  }

  try {
    const targetLang = req.body?.lang === 'asl' ? 'asl' : req.body?.lang === 'fsl' ? 'fsl' : (row.lang === 'asl' ? 'asl' : 'fsl');
    let frames = Array.isArray(req.body?.frames)
      ? compactStudioFrames(req.body.frames)
      : JSON.parse(zlib.gunzipSync(row.frames_gz).toString('utf8'));
    const nextGz = zlib.gzipSync(Buffer.from(JSON.stringify(frames), 'utf8'));

    await pushFramesToVm2({ word: row.word, lang: targetLang, frames });

    db.prepare(
      `UPDATE animation_edits
       SET status = 'APPROVED', lang = ?, reviewer_id = ?, review_notes = ?, frame_count = ?, frames_gz = ?, reviewed_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).run(targetLang, admin.id, reviewNotes, frames.length, nextGz, editId);
    publishedSignsCache = null;

    return res.json({
      success: true,
      id: editId,
      word: row.word,
      lang: targetLang,
      frameCount: frames.length,
      status: 'APPROVED',
    });
  } catch (err) {
    return res.status(502).json({
      success: false,
      message: err?.message || 'Failed to push approved skeleton to sign server.',
    });
  }
});

app.post('/api/studio/direct-push', async (req, res) => {
  const admin = requireAdminUser(req, res);
  if (!admin) return;

  const word = sanitizeStudioWord(req.body?.word);
  if (!word) {
    return res.status(400).json({ success: false, message: 'Enter a valid word (letters, numbers, spaces, parentheses).' });
  }
  const lang = req.body?.lang === 'asl' ? 'asl' : 'fsl';
  const sourceType = ['manual', 'video_import', 'webcam', 'blank'].includes(req.body?.sourceType)
    ? req.body.sourceType
    : 'manual';
  const notes = String(req.body?.notes || 'Admin direct studio push').trim().slice(0, 400);
  const speedScale = Math.min(Math.max(Number(req.body?.speedScale) || 1, 0.25), 2.5);

  try {
    const cleanedFrames = compactStudioFrames(req.body?.frames);
    await pushFramesToVm2({ word, lang, frames: cleanedFrames });

    const gzBuffer = zlib.gzipSync(Buffer.from(JSON.stringify(cleanedFrames), 'utf8'));
    const info = db
      .prepare(
        `INSERT INTO animation_edits
          (user_id, word, lang, source_type, notes, speed_scale, frame_count, frames_gz, status, reviewer_id, review_notes, reviewed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', ?, 'Direct admin push', CURRENT_TIMESTAMP)`,
      )
      .run(admin.id, word, lang, sourceType, notes, speedScale, cleanedFrames.length, gzBuffer, admin.id);
    publishedSignsCache = null;

    return res.json({
      success: true,
      id: info.lastInsertRowid,
      word,
      lang,
      frameCount: cleanedFrames.length,
      status: 'APPROVED',
    });
  } catch (err) {
    return res.status(400).json({
      success: false,
      message: err?.message || 'Failed to publish animation override.',
    });
  }
});

setInterval(pruneExpiredCaptchas, 5 * 60 * 1000).unref?.();

app.listen(port, () => { console.log(`Server running at http://localhost:${port}`); });
