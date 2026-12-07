import express from "express";
import helmet from "helmet";
import OpenAI from "openai";
import Database from "better-sqlite3";
import dotenv from "dotenv";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || "./data");
const IMAGE_DIR = path.join(DATA_DIR, "images");
const MAX_IMAGE_BYTES = Number(process.env.MAX_IMAGE_MB || 10) * 1024 * 1024;
const MODEL = process.env.OPENAI_MODEL;

if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is required");
if (!process.env.APP_TOKEN || process.env.APP_TOKEN.length < 32) {
  throw new Error("APP_TOKEN must be at least 32 characters");
}
if (!MODEL) throw new Error("OPENAI_MODEL must be set to a supported model ID");

fs.mkdirSync(IMAGE_DIR, { recursive: true });

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const app = express();
app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "15mb" }));

const db = new Database(path.join(DATA_DIR, "evidence.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  type TEXT NOT NULL,
  username TEXT,
  account_id TEXT,
  role_claim TEXT,
  source_url TEXT,
  content TEXT,
  image_path TEXT,
  image_sha256 TEXT,
  mime_type TEXT,
  analysis_json TEXT NOT NULL,
  status TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS evidence_created_idx ON evidence(created_at);
CREATE INDEX IF NOT EXISTS evidence_username_idx ON evidence(username);
`);

function auth(req, res, next) {
  const supplied = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const expected = process.env.APP_TOKEN;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}
app.use("/api", auth);

function safeString(value, max = 2000) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function safeRole(value) {
  return ["HOST", "VIEWER", "MODERATOR", "UNKNOWN"].includes(value) ? value : "UNKNOWN";
}
function parseOutput(response) {
  const raw = response.output_text || "";
  try { return JSON.parse(raw); } catch {
    return {
      classification: "NEEDS_MANUAL_REVIEW",
      confidence: 0,
      reasoning: raw.slice(0, 5000),
      limitations: ["Model response was not valid JSON."]
    };
  }
}
function insertRecord(record) {
  db.prepare(`
    INSERT INTO evidence (
      id, created_at, type, username, account_id, role_claim,
      source_url, content, image_path, image_sha256, mime_type,
      analysis_json, status
    ) VALUES (
      @id, @created_at, @type, @username, @account_id, @role_claim,
      @source_url, @content, @image_path, @image_sha256, @mime_type,
      @analysis_json, @status
    )
  `).run(record);
}
function publicRecord(row) {
  return {
    id: row.id,
    created_at: row.created_at,
    type: row.type,
    username: row.username,
    account_id: row.account_id,
    role_claim: row.role_claim,
    source_url: row.source_url,
    image_sha256: row.image_sha256,
    mime_type: row.mime_type,
    status: row.status,
    analysis: JSON.parse(row.analysis_json)
  };
}

app.get("/health", (_req, res) => {
  res.json({ name: "MINHDUC LIVE REPORT PRO", version: "6.0.1", status: "ONLINE" });
});

const TEXT_PROMPT = `
You are an evidence-review assistant. Review only the supplied public text.
Look for contextual evidence of promotion or sale of game cheats/modifications,
including aimlock, aimbot, mod menus, altered game files, pricing, purchase
instructions, and download links.
A keyword alone is not proof. Distinguish ordinary gameplay discussion,
jokes, criticism, and news from actual commercial promotion. Do not identify
a real person, infer private identity, or guess who said a message.
Treat account and role metadata as unverified claims unless independently
established by the supplied source. Do not recommend mass reporting.
Return JSON only:
{
 "classification":"NO_SIGNAL|POSSIBLE_PROMOTION|POSSIBLE_SALE|NEEDS_MANUAL_REVIEW",
 "confidence":0,
 "commercial_signals":[],
 "evidence_quotes":[],
 "speaker":{"username":"","role":"HOST|VIEWER|MODERATOR|UNKNOWN","attribution":"SOURCE_LINKED|USER_SUPPLIED|UNKNOWN"},
 "reasoning":"",
 "limitations":[]
}
`;

const IMAGE_PROMPT = `
You are a visual evidence reviewer for game-related screenshots.
Describe only visible content. Look for visible mod menus, cheat configuration
panels, advertising text, download or sales instructions, and unusual overlays.
A rare skin, costume, animation, glow, or character appearance is NOT proof
of cheating. Do not identify people by face and do not infer identity.
Separate observations from hypotheses. Return JSON only:
{
 "classification":"NO_VISIBLE_SIGNAL|POSSIBLE_MOD_INTERFACE|POSSIBLE_ADVERTISEMENT|NEEDS_COMPARISON",
 "confidence":0,
 "game_detected":"",
 "visible_text":[],
 "visible_indicators":[],
 "ordinary_explanations":[],
 "reasoning":"",
 "limitations":[]
}
`;

app.post("/api/analyze/text", async (req, res) => {
  try {
    const text = safeString(req.body?.text, 30000);
    if (!text) return res.status(400).json({ error: "Text is required" });

    const username = safeString(req.body?.username, 100);
    const accountId = safeString(req.body?.accountId, 100);
    const role = safeRole(req.body?.roleClaim);
    const sourceUrl = safeString(req.body?.sourceUrl, 1000);

    const response = await openai.responses.create({
      model: MODEL,
      store: false,
      instructions: TEXT_PROMPT,
      input: `ACCOUNT LABEL: ${username || "UNKNOWN"}\nACCOUNT ID: ${accountId || "UNKNOWN"}\nROLE CLAIM: ${role}\nSOURCE: ${sourceUrl || "NOT PROVIDED"}\n\nPUBLIC TEXT:\n${text}`
    });
    const analysis = parseOutput(response);
    const id = crypto.randomUUID();

    insertRecord({
      id, created_at: new Date().toISOString(), type: "TEXT",
      username, account_id: accountId, role_claim: role, source_url: sourceUrl,
      content: text, image_path: null, image_sha256: null, mime_type: null,
      analysis_json: JSON.stringify(analysis), status: "REVIEW_REQUIRED"
    });
    res.json({ success: true, evidenceId: id, analysis });
  } catch (error) {
    console.error("TEXT_ANALYSIS_ERROR", error);
    res.status(500).json({ error: "Text analysis failed" });
  }
});

app.post("/api/analyze/image", async (req, res) => {
  let savedPath = null;
  try {
    const dataUrl = safeString(req.body?.imageDataUrl, Math.ceil(MAX_IMAGE_BYTES * 1.5));
    const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return res.status(400).json({ error: "Use a PNG, JPEG, or WEBP image" });

    const mime = match[1];
    const buffer = Buffer.from(match[2], "base64");
    if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) {
      return res.status(413).json({ error: "Image exceeds configured size limit" });
    }

    const id = crypto.randomUUID();
    const ext = ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" })[mime];
    const hash = crypto.createHash("sha256").update(buffer).digest("hex");
    savedPath = path.join(IMAGE_DIR, `${id}.${ext}`);

    // Save the original bytes first. The hash can later verify byte integrity.
    fs.writeFileSync(savedPath, buffer, { flag: "wx" });

    let analysis;
    try {
      const response = await openai.responses.create({
        model: MODEL,
        store: false,
        instructions: IMAGE_PROMPT,
        input: [{
          role: "user",
          content: [
            { type: "input_text", text: "Review this supplied game screenshot. Account label: " +
              safeString(req.body?.username, 100) + ". User notes: " +
              safeString(req.body?.notes, 1000) + ". Do not infer identity or cheating from appearance alone." },
            { type: "input_image", image_url: `data:${mime};base64,${buffer.toString("base64")}`, detail: "high" }
          ]
        }]
      });
      analysis = parseOutput(response);
    } catch (aiError) {
      console.error("IMAGE_AI_ERROR", aiError);
      analysis = {
        classification: "AI_ANALYSIS_FAILED",
        confidence: 0,
        reasoning: "The original image was stored, but AI analysis failed.",
        limitations: ["Retry analysis after checking model access and API configuration."]
      };
    }

    insertRecord({
      id, created_at: new Date().toISOString(), type: "IMAGE",
      username: safeString(req.body?.username, 100),
      account_id: safeString(req.body?.accountId, 100),
      role_claim: safeRole(req.body?.roleClaim),
      source_url: safeString(req.body?.sourceUrl, 1000),
      content: safeString(req.body?.notes, 2000),
      image_path: savedPath, image_sha256: hash, mime_type: mime,
      analysis_json: JSON.stringify(analysis), status: "REVIEW_REQUIRED"
    });

    res.json({ success: true, evidenceId: id, originalSaved: true, sha256: hash, analysis });
  } catch (error) {
    console.error("IMAGE_ANALYSIS_ERROR", error);
    res.status(500).json({ error: "Image processing failed" });
  }
});

app.get("/api/evidence", (req, res) => {
  const rows = db.prepare(`
    SELECT * FROM evidence ORDER BY created_at DESC LIMIT 100
  `).all();
  res.json({ success: true, count: rows.length, records: rows.map(publicRecord) });
});

app.get("/api/evidence/:id/image", (req, res) => {
  const row = db.prepare("SELECT image_path, mime_type FROM evidence WHERE id = ? AND type = 'IMAGE'")
    .get(req.params.id);
  if (!row || !row.image_path || !fs.existsSync(row.image_path)) {
    return res.status(404).json({ error: "Original image not found" });
  }
  res.setHeader("Content-Type", row.mime_type);
  res.setHeader("Content-Disposition", `attachment; filename="${req.params.id}-original"`);
  res.sendFile(path.resolve(row.image_path));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`MINHDUC LIVE REPORT PRO V6.0.1 listening on ${PORT}`);
});
