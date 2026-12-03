// =============================================================================
// חיבור ל-Gemini (לא חובה!). לכל משפחה יש מפתח משלה, שנשמר מוצפן בחשבון שלה.
// משפחה בלי מפתח עובדת במצב "בלי AI" (offline.js).
// כל פלט של המודל עובר אימות מול המילון בהמשך (ai.js).
//
// עמידות (בשכבה החינמית יש הרבה 503 בזמני עומס):
//  - מחזיקים רשימה רחבה של מודלים: Flash ו-Flash-Lite, חדשים וותיקים
//  - מודל עמוס (500/503/504) או בלי מכסה (429) -> הפסקה למודל הזה ומעבר לבא
//  - המודל האחרון שעבד מנוסה ראשון בפעם הבאה
//  - רק אם כל המודלים נכשלו -> עובדים בינתיים בלי AI
//  - 400 על מבנה הבקשה -> מנסים דרך פשוטה יותר להחזיר JSON
// =============================================================================
import crypto from 'node:crypto';
import { z } from 'zod';

export class AiError extends Error {
  constructor(message, { rateLimited = false, badKey = false, overloaded = false, status = null } = {}) {
    super(message);
    this.rateLimited = rateLimited;
    this.badKey = badKey;
    this.overloaded = overloaded;
    this.status = status;
  }
}

const BASE_URL = process.env.GEMINI_BASE_URL || ''; // רק לבדיקות מול שרת מדומה (scripts/mock-ai.js)
const FORCED_MODEL = process.env.GEMINI_MODEL || ''; // קביעת מודל ידנית (לא חובה)
const MAX_MODELS_PER_CALL = 6;
const CALL_TIMEOUT_MS = 30_000;
const keyId = (key) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);

const clients = new Map(); // keyId -> GoogleGenAI
const keyCooldown = new Map(); // keyId -> until (ms) – כל המודלים נכשלו על מגבלה
const modelCooldown = new Map(); // `${keyId}:${model}` -> until (ms)
const lastGood = new Map(); // keyId -> model
let candidates = null; // רשימת המודלים לפי סדר עדיפות (משותפת – זה אותו קטלוג לכולם)

const mk = (key, model) => `${keyId(key)}:${model}`;

/** ctx = { key } – המפתח של המשפחה (מפוענח). בלי מפתח / בהפסקה כללית -> false */
export function aiAvailable(ctx) {
  if (!ctx?.key) return false;
  return Date.now() >= (keyCooldown.get(keyId(ctx.key)) || 0);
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
 * מודלים יציבים מסדרות Flash ו-Flash-Lite (בלי preview/exp), בסדר מעורב:
 * Flash חדש, Lite חדש, Flash קודם, Lite קודם... ובסוף הכינויים "latest".
 * כך אם הסדרה החדשה עמוסה, יש מהר חלופה מסדרה אחרת.
 */
async function listModels(client) {
  const flash = [];
  const lite = [];
  const aliases = [];
  const pager = await client.models.list();
  for await (const m of pager) {
    const name = String(m.name || '').replace('models/', '');
    const actions = m.supportedActions || [];
    if (actions.length && !actions.includes('generateContent')) continue;
    const match = /^gemini-(\d+(?:\.\d+)?)-flash(-lite)?$/.exec(name);
    if (match) (match[2] ? lite : flash).push({ name, version: parseFloat(match[1]) });
    else if (/^gemini-flash(-lite)?-latest$/.test(name)) aliases.push(name);
  }
  const byVersion = (a, b) => b.version - a.version;
  flash.sort(byVersion);
  lite.sort(byVersion);
  const mixed = [];
  for (let i = 0; i < Math.max(flash.length, lite.length); i++) {
    if (flash[i]) mixed.push(flash[i].name);
    if (lite[i]) mixed.push(lite[i].name);
  }
  return [...mixed.slice(0, 8), ...aliases];
}

async function getCandidates(client) {
  if (FORCED_MODEL) return [FORCED_MODEL];
  if (!candidates?.length) {
    const list = await listModels(client);
    candidates = list.length ? list : ['gemini-flash-latest', 'gemini-flash-lite-latest'];
    console.log(`[ai] Gemini models (in order of preference): ${candidates.join(', ')}`);
  }
  return candidates;
}

function mapError(err) {
  const status = err?.status;
  const msg = String(err?.message || '');
  if (status === 429) return new AiError(`מגבלת שימוש (429): ${msg.slice(0, 200)}`, { rateLimited: true, status });
  if (status === 400 && /api key/i.test(msg)) return new AiError('מפתח Gemini לא תקין', { badKey: true, status });
  if (status === 401 || status === 403) return new AiError('מפתח Gemini לא מורשה', { badKey: true, status });
  if ([500, 503, 504].includes(status)) return new AiError(`עמוס כרגע (${status})`, { overloaded: true, status });
  if (status === 'timeout') return new AiError('לא ענה בזמן (timeout)', { overloaded: true, status });
  return new AiError(`Gemini error ${status || ''}: ${msg.slice(0, 300)}`, { status });
}

/** בדיקת מפתח לפני שמירה: מחזיר את שם המודל הראשון ברשימה, או זורק AiError */
export async function validateKey(key) {
  // פורמט ישן: AIza...   |   פורמט חדש: AQ.xxxx (עם נקודה)
  if (!/^[A-Za-z0-9_.\-]{20,300}$/.test(key)) throw new AiError('המפתח לא נראה כמו מפתח Gemini', { badKey: true });
  const client = await getClient(key);
  try {
    return (await getCandidates(client))[0];
  } catch (err) {
    clients.delete(keyId(key));
    throw mapError(err);
  }
}

function toJsonSchema(schema) {
  const json = z.toJSONSchema(schema);
  delete json.$schema;
  return json;
}

function withTimeout(promise) {
  let t;
  const timeout = new Promise((_, reject) => {
    t = setTimeout(() => reject(Object.assign(new Error('timeout'), { status: 'timeout' })), CALL_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

/** קריאה למודל אחד, עם 3 דרכים לקבל JSON (מהמדויקת לגמישה) */
async function callModel(client, model, { system, parts, schema }) {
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
      res = await withTimeout(client.models.generateContent({ model, ...build() }));
    } catch (err) {
      const mapped = mapError(err);
      // רק שגיאה על מבנה הבקשה (400/404) שווה ניסיון בדרך אחרת; השאר עולות למעלה
      if (mapped.rateLimited || mapped.badKey || mapped.overloaded || ![400, 404].includes(err?.status)) throw mapped;
      console.warn(`[ai] ${model} strategy ${i + 1} failed (${err.status}): ${String(err.message).slice(0, 300)}`);
      lastErr = mapped;
      continue;
    }
    const text = String(res.text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    if (!text) {
      lastErr = new AiError(`תשובה ריקה (finishReason: ${res.candidates?.[0]?.finishReason || 'unknown'})`);
      continue;
    }
    try {
      return schema.parse(JSON.parse(text));
    } catch (err) {
      console.warn(`[ai] ${model} strategy ${i + 1}: unexpected JSON: ${String(err.message).slice(0, 300)}`);
      lastErr = new AiError(`JSON לא צפוי: ${String(err.message).slice(0, 200)}`);
    }
  }
  throw lastErr || new AiError('Gemini call failed');
}

/** סדר הניסיון לבקשה הזו: המודל שעבד לאחרונה, ואחריו כל השאר שלא בהפסקה */
function orderFor(key, models) {
  const now = Date.now();
  const good = lastGood.get(keyId(key));
  const ordered = good && models.includes(good) ? [good, ...models.filter((m) => m !== good)] : [...models];
  const usable = ordered.filter((m) => (modelCooldown.get(mk(key, m)) || 0) <= now);
  return usable.length ? usable : ordered.slice(0, 2); // כולם בהפסקה – מנסים בכל זאת את הראשונים
}

function coolModel(key, model, err) {
  // 429 על מודל מסוים = בדרך כלל אין לו מכסה בשכבה החינמית -> הפסקה ארוכה יותר
  const minutes = err.rateLimited ? 30 : 5;
  modelCooldown.set(mk(key, model), Date.now() + minutes * 60 * 1000);
  console.warn(`[ai] ${model}: ${err.message} – skipping it for ${minutes} min`);
}

/** content: string | Array<{type:'text', text} | {type:'image', mediaType, base64}> */
export async function callStructured({ system, content, schema }, ctx) {
  if (!ctx?.key) throw new AiError('AI is not configured for this family');
  if (!aiAvailable(ctx)) throw new AiError('ה-AI בהפסקה קצרה – ממשיכים בינתיים בלי AI', { rateLimited: true });
  const client = await getClient(ctx.key);
  let models;
  try {
    models = await getCandidates(client);
  } catch (err) {
    return fail(ctx, mapError(err));
  }
  const parts = (typeof content === 'string' ? [{ type: 'text', text: content }] : content)
    .map((c) => (c.type === 'image' ? { inlineData: { mimeType: c.mediaType, data: c.base64 } } : { text: c.text }));

  const tried = [];
  let allRateLimited = true;
  for (const model of orderFor(ctx.key, models).slice(0, MAX_MODELS_PER_CALL)) {
    try {
      const out = await callModel(client, model, { system, parts, schema });
      if (lastGood.get(keyId(ctx.key)) !== model) console.log(`[ai] using model ${model}`);
      lastGood.set(keyId(ctx.key), model);
      modelCooldown.delete(mk(ctx.key, model));
      lastErrors.delete(keyId(ctx.key));
      return out;
    } catch (err) {
      if (err.badKey) return fail(ctx, err);
      tried.push(`${model}: ${err.message}`);
      if (!err.rateLimited) allRateLimited = false;
      if (err.overloaded || err.rateLimited || err.status === 404) coolModel(ctx.key, model, err);
      else return fail(ctx, err); // שגיאה אחרת (למשל JSON) – לא נוגעים בשאר המודלים
    }
  }
  // כל המודלים נכשלו. אם כולם על מגבלה – הפסקה קצרה לכל המפתח
  if (allRateLimited) keyCooldown.set(keyId(ctx.key), Date.now() + 2 * 60 * 1000);
  return fail(ctx, new AiError(
    `כל מודלי Gemini לא זמינים כרגע – ממשיכים בינתיים בלי AI. (${tried.join(' | ')})`,
    { overloaded: !allRateLimited, rateLimited: allRateLimited },
  ));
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

/**
 * בדיקת חיבור מאזור ההורים: שאלה קטנה לכל אחד מהמודלים ברשימה, ודוח מלא.
 * מעדכן גם את ההפסקות: מודל שעבד חוזר לרשימה, מודל שנכשל נכנס להפסקה.
 */
export async function testConnection(ctx) {
  const client = await getClient(ctx.key);
  const models = await getCandidates(client).catch((err) => { throw mapError(err); });
  const schema = z.object({ ok: z.boolean(), word: z.string() });
  const parts = [{ text: 'Return ok=true and the Hebrew word for "hello" in the field word.' }];
  const results = [];
  for (const model of models) {
    const t0 = Date.now();
    try {
      const out = await callModel(client, model, { system: 'You are a connection test. Answer in Hebrew.', parts, schema });
      results.push({ model, ok: true, ms: Date.now() - t0, word: out.word });
      modelCooldown.delete(mk(ctx.key, model));
      if (!results.some((r, i) => r.ok && i < results.length - 1)) lastGood.set(keyId(ctx.key), model);
    } catch (err) {
      results.push({ model, ok: false, ms: Date.now() - t0, error: err.message });
      if (err.badKey) break;
      if (err.overloaded || err.rateLimited) coolModel(ctx.key, model, err);
    }
  }
  const working = results.find((r) => r.ok) || null;
  if (working) {
    keyCooldown.delete(keyId(ctx.key));
    lastErrors.delete(keyId(ctx.key));
  }
  return { working: working?.model || null, results };
}

export function modelName(ctx) {
  const key = ctx?.key;
  if (key && lastGood.get(keyId(key))) return lastGood.get(keyId(key));
  return candidates?.[0] || FORCED_MODEL || '(auto)';
}
