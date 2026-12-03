// =============================================================================
// חיבור ל-Gemini (לא חובה!). לכל משפחה יש מפתח משלה, שנשמר מוצפן בחשבון שלה.
// משפחה בלי מפתח עובדת במצב "בלי AI" (offline.js).
// כל פלט של המודל עובר אימות מול המילון בהמשך (ai.js).
//
// עמידות:
//  - 429 (מגבלת שימוש)      -> הפסקה של 10 דקות למפתח הזה, עובדים בלי AI
//  - 500/503/504 (עומס)      -> ניסיון חוזר קצר, ואז מעבר למודל Flash אחר
//  - 400 על מבנה הבקשה       -> מנסים דרך פשוטה יותר להחזיר JSON
// =============================================================================
import crypto from 'node:crypto';
import { z } from 'zod';

export class AiError extends Error {
  constructor(message, { rateLimited = false, badKey = false, overloaded = false } = {}) {
    super(message);
    this.rateLimited = rateLimited;
    this.badKey = badKey;
    this.overloaded = overloaded;
  }
}

const BASE_URL = process.env.GEMINI_BASE_URL || ''; // רק לבדיקות מול שרת מדומה (scripts/mock-ai.js)
const FORCED_MODEL = process.env.GEMINI_MODEL || ''; // קביעת מודל ידנית (לא חובה)
const keyId = (key) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const clients = new Map(); // keyId -> GoogleGenAI
const cooldowns = new Map(); // keyId -> until (ms)  – מגבלת שימוש
const modelCooldown = new Map(); // model -> until (ms) – מודל עמוס
let candidates = null; // רשימת המודלים לפי סדר עדיפות
let lastGoodModel = '';

/** ctx = { key } – המפתח של המשפחה (מפוענח). בלי מפתח / בהפסקה בגלל מגבלה -> false */
export function aiAvailable(ctx) {
  if (!ctx?.key) return false;
  return Date.now() >= (cooldowns.get(keyId(ctx.key)) || 0);
}

function startCooldown(key, ms) {
  cooldowns.set(keyId(key), Date.now() + ms);
  console.warn(`[ai] key …${keyId(key).slice(0, 4)} rate limited – offline mode for ${Math.round(ms / 60000)} min`);
}

async function getClient(key) {
  const id = keyId(key);
  if (!clients.has(id)) {
    const { GoogleGenAI } = await import('@google/genai');
    // v1beta: שם נתמכים systemInstruction ו-responseJsonSchema (ב-v1 חלק מהם חסרים)
    clients.set(id, new GoogleGenAI({
      apiKey: key,
      apiVersion: process.env.GEMINI_API_VERSION || 'v1beta',
      ...(BASE_URL ? { httpOptions: { baseUrl: BASE_URL } } : {}),
    }));
  }
  return clients.get(id);
}

/**
 * מודלים יציבים מסדרת Flash (נכללים בשכבה החינמית), לפי סדר עדיפות:
 * Flash מהחדש לישן, ואחריהם Flash-Lite. מודלים "preview"/"exp" לא נכללים.
 */
async function listFlashModels(client) {
  const found = [];
  const pager = await client.models.list();
  for await (const m of pager) {
    const match = /^models\/gemini-(\d+(?:\.\d+)?)-flash(-lite)?$/.exec(m.name || '');
    const actions = m.supportedActions || [];
    if (match && (!actions.length || actions.includes('generateContent'))) {
      found.push({ name: m.name.replace('models/', ''), version: parseFloat(match[1]), lite: Boolean(match[2]) });
    }
  }
  return found
    .sort((a, b) => Number(a.lite) - Number(b.lite) || b.version - a.version)
    .slice(0, 5)
    .map((m) => m.name);
}

async function getCandidates(client) {
  if (FORCED_MODEL) return [FORCED_MODEL];
  if (!candidates?.length) {
    const list = await listFlashModels(client);
    candidates = list.length ? list : ['gemini-flash-latest'];
    console.log(`[ai] Gemini models (in order of preference): ${candidates.join(', ')}`);
  }
  return candidates;
}

function mapError(err, key) {
  const status = err?.status;
  if (status === 429) {
    startCooldown(key, 10 * 60 * 1000);
    return new AiError('הגענו למגבלת השימוש של Gemini – ממשיכים בינתיים בלי AI', { rateLimited: true });
  }
  if (status === 400 && /api key/i.test(err.message)) return new AiError('מפתח Gemini לא תקין', { badKey: true });
  if (status === 401 || status === 403) return new AiError('מפתח Gemini לא מורשה', { badKey: true });
  if ([500, 503, 504].includes(status)) return new AiError(`Gemini עמוס כרגע (${status})`, { overloaded: true });
  return new AiError(`Gemini error ${status || ''}: ${err.message}`);
}

/** בדיקת מפתח לפני שמירה: מחזיר את שם המודל שייבחר, או זורק AiError */
export async function validateKey(key) {
  // פורמט ישן: AIza...   |   פורמט חדש: AQ.xxxx (עם נקודה)
  if (!/^[A-Za-z0-9_.\-]{20,300}$/.test(key)) throw new AiError('המפתח לא נראה כמו מפתח Gemini', { badKey: true });
  const client = await getClient(key);
  try {
    const list = await getCandidates(client);
    return list[0];
  } catch (err) {
    clients.delete(keyId(key));
    throw mapError(err, key);
  }
}

function toJsonSchema(schema) {
  const json = z.toJSONSchema(schema);
  delete json.$schema;
  return json;
}

/** קריאה למודל אחד, עם 3 דרכים לקבל JSON (מהמדויקת לגמישה) */
async function callModel(client, model, ctx, { system, parts, schema }) {
  const jsonSchema = toJsonSchema(schema);
  const schemaText = `\n\nReturn ONLY a JSON object (no markdown) that matches this JSON Schema:\n${JSON.stringify(jsonSchema)}`;
  const strategies = [
    () => ({ contents: [{ role: 'user', parts }], config: { systemInstruction: system, responseMimeType: 'application/json', responseJsonSchema: jsonSchema } }),
    () => ({ contents: [{ role: 'user', parts }], config: { systemInstruction: system + schemaText, responseMimeType: 'application/json' } }),
    () => ({ contents: [{ role: 'user', parts: [{ text: system + schemaText }, ...parts] }], config: { responseMimeType: 'application/json' } }),
  ];
  let lastErr = null;
  for (const [i, build] of strategies.entries()) {
    let res;
    try {
      res = await client.models.generateContent({ model, ...build() });
    } catch (err) {
      const mapped = mapError(err, ctx.key);
      // רק שגיאה על מבנה הבקשה (400/404) שווה ניסיון בדרך אחרת; השאר עולות למעלה
      if (mapped.rateLimited || mapped.badKey || ![400, 404].includes(err?.status)) throw mapped;
      console.warn(`[ai] ${model} strategy ${i + 1} failed (${err.status}): ${String(err.message).slice(0, 300)}`);
      lastErr = mapped;
      continue;
    }
    const text = String(res.text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    if (!text) {
      lastErr = new AiError(`Gemini returned an empty response (finishReason: ${res.candidates?.[0]?.finishReason || 'unknown'})`);
      continue;
    }
    try {
      return schema.parse(JSON.parse(text));
    } catch (err) {
      console.warn(`[ai] ${model} strategy ${i + 1}: unexpected JSON: ${String(err.message).slice(0, 300)}`);
      lastErr = new AiError(`Gemini returned unexpected JSON: ${String(err.message).slice(0, 200)}`);
    }
  }
  throw lastErr || new AiError('Gemini call failed');
}

/** content: string | Array<{type:'text', text} | {type:'image', mediaType, base64}> */
export async function callStructured({ system, content, schema }, ctx) {
  if (!ctx?.key) throw new AiError('AI is not configured for this family');
  if (!aiAvailable(ctx)) throw new AiError('AI temporarily paused (rate limit)', { rateLimited: true });
  const client = await getClient(ctx.key);
  let models;
  try {
    models = await getCandidates(client);
  } catch (err) {
    return fail(ctx, mapError(err, ctx.key));
  }
  const parts = (typeof content === 'string' ? [{ type: 'text', text: content }] : content)
    .map((c) => (c.type === 'image' ? { inlineData: { mimeType: c.mediaType, data: c.base64 } } : { text: c.text }));

  // מודלים שלא בהפסקת עומס; אם כולם בהפסקה – מנסים בכל זאת את הראשון
  const now = Date.now();
  let usable = models.filter((m) => (modelCooldown.get(m) || 0) <= now);
  if (!usable.length) usable = models.slice(0, 1);

  let lastErr = null;
  for (const model of usable.slice(0, 3)) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const out = await callModel(client, model, ctx, { system, parts, schema });
        if (lastGoodModel !== model) console.log(`[ai] using model ${model}`);
        lastGoodModel = model;
        lastErrors.delete(keyId(ctx.key));
        return out;
      } catch (err) {
        if (!err.overloaded) return fail(ctx, err);
        lastErr = err;
        if (attempt === 0) await sleep(1200);
      }
    }
    // המודל עמוס – הפסקה של 5 דקות ומעבר למודל הבא
    modelCooldown.set(model, Date.now() + 5 * 60 * 1000);
    console.warn(`[ai] ${model} overloaded – switching to the next model for 5 minutes`);
  }
  return fail(ctx, new AiError(`כל מודלי Gemini עמוסים כרגע – ממשיכים בינתיים בלי AI (${lastErr?.message || ''})`, { overloaded: true }));
}

// השגיאה האחרונה של כל מפתח – מוצגת באזור ההורים כדי שאפשר יהיה להבין מה קרה
const lastErrors = new Map();
function fail(ctx, err) {
  lastErrors.set(keyId(ctx.key), { message: err.message, at: new Date().toISOString() });
  console.warn(`[ai] call failed: ${err.message}`);
  throw err;
}

export function lastError(ctx) {
  return ctx?.key ? lastErrors.get(keyId(ctx.key)) || null : null;
}

/** בדיקת חיבור קטנה מאזור ההורים: קריאה אמיתית למודל עם תשובה מובנית */
export async function testConnection(ctx) {
  const t0 = Date.now();
  const out = await callStructured({
    system: 'You are a connection test. Answer in Hebrew.',
    content: 'Return ok=true and the Hebrew word for "hello" in the field word.',
    schema: z.object({ ok: z.boolean(), word: z.string() }),
  }, ctx);
  return { ok: out.ok, word: out.word, model: lastGoodModel, ms: Date.now() - t0 };
}

export function modelName() {
  if (lastGoodModel) return lastGoodModel;
  const now = Date.now();
  return candidates?.find((m) => (modelCooldown.get(m) || 0) <= now) || FORCED_MODEL || '(auto)';
}
