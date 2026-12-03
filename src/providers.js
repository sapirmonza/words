// =============================================================================
// חיבור ל-Gemini (לא חובה!). לכל משפחה יש מפתח משלה, שנשמר מוצפן בחשבון שלה.
// משפחה בלי מפתח עובדת במצב "בלי AI" (offline.js).
// כל פלט של המודל עובר אימות מול המילון בהמשך (ai.js).
// =============================================================================
import crypto from 'node:crypto';
import { z } from 'zod';

export class AiError extends Error {
  constructor(message, { rateLimited = false, badKey = false } = {}) {
    super(message);
    this.rateLimited = rateLimited;
    this.badKey = badKey;
  }
}

const BASE_URL = process.env.GEMINI_BASE_URL || ''; // רק לבדיקות מול שרת מדומה (scripts/mock-ai.js)
const keyId = (key) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);

const clients = new Map(); // keyId -> GoogleGenAI
const cooldowns = new Map(); // keyId -> until (ms)
let pickedModel = process.env.GEMINI_MODEL || '';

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
    clients.set(id, new GoogleGenAI({ apiKey: key, ...(BASE_URL ? { httpOptions: { baseUrl: BASE_URL } } : {}) }));
  }
  return clients.get(id);
}

/** בוחר את מודל ה-Flash היציב העדכני ביותר (נכלל בשכבה החינמית). מחזיר רשימה גם לבדיקת מפתח. */
async function listFlashModels(client) {
  const versions = [];
  const pager = await client.models.list();
  for await (const m of pager) {
    const match = /^models\/gemini-(\d+(?:\.\d+)?)-flash$/.exec(m.name || '');
    const actions = m.supportedActions || [];
    if (match && (!actions.length || actions.includes('generateContent'))) versions.push([parseFloat(match[1]), m.name.replace('models/', '')]);
  }
  return versions.sort((a, b) => b[0] - a[0]).map((v) => v[1]);
}

function mapError(err, key) {
  const status = err?.status;
  if (status === 429) {
    startCooldown(key, 10 * 60 * 1000);
    return new AiError('הגענו למגבלת השימוש של Gemini – ממשיכים בינתיים בלי AI', { rateLimited: true });
  }
  if (status === 400 && /api key/i.test(err.message)) return new AiError('מפתח Gemini לא תקין', { badKey: true });
  if (status === 401 || status === 403) return new AiError('מפתח Gemini לא מורשה', { badKey: true });
  return new AiError(`Gemini error ${status || ''}: ${err.message}`);
}

/** בדיקת מפתח לפני שמירה: מחזיר את שם המודל שייבחר, או זורק AiError */
export async function validateKey(key) {
  // פורמט ישן: AIza...   |   פורמט חדש: AQ.xxxx (עם נקודה)
  if (!/^[A-Za-z0-9_.\-]{20,300}$/.test(key)) throw new AiError('המפתח לא נראה כמו מפתח Gemini', { badKey: true });
  const client = await getClient(key);
  try {
    const models = await listFlashModels(client);
    if (!pickedModel && models.length) pickedModel = models[0];
    return pickedModel || models[0] || 'gemini-flash-latest';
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

/** content: string | Array<{type:'text', text} | {type:'image', mediaType, base64}> */
export async function callStructured({ system, content, schema }, ctx) {
  if (!ctx?.key) throw new AiError('AI is not configured for this family');
  if (!aiAvailable(ctx)) throw new AiError('AI temporarily paused (rate limit)', { rateLimited: true });
  const client = await getClient(ctx.key);
  if (!pickedModel) {
    try {
      pickedModel = (await listFlashModels(client))[0] || 'gemini-flash-latest';
      console.log(`[ai] Gemini model auto-selected: ${pickedModel}`);
    } catch (err) {
      throw mapError(err, ctx.key);
    }
  }
  const parts = (typeof content === 'string' ? [{ type: 'text', text: content }] : content)
    .map((c) => (c.type === 'image' ? { inlineData: { mimeType: c.mediaType, data: c.base64 } } : { text: c.text }));
  let res;
  try {
    res = await client.models.generateContent({
      model: pickedModel,
      contents: [{ role: 'user', parts }],
      config: { systemInstruction: system, responseMimeType: 'application/json', responseJsonSchema: toJsonSchema(schema) },
    });
  } catch (err) {
    throw mapError(err, ctx.key);
  }
  const text = res.text;
  if (!text) throw new AiError('Gemini returned an empty response (maybe blocked by safety filters)');
  try {
    return schema.parse(JSON.parse(text));
  } catch (err) {
    throw new AiError(`Gemini returned unexpected JSON: ${err.message}`);
  }
}

export function modelName() {
  return pickedModel || '(auto)';
}
