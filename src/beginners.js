// =============================================================================
// מסלול "מתחילים" (כיתה א'): אותיות, ניקוד, הברות, מילים ומשפטים מנוקדים.
// - ההורה בוחר מסלול לכל ילד ומסמן "מה למדנו בכיתה" – המשחקים משתמשים רק בזה
// - "אולפן הקלטות": ההורה מקליט צלילי אותיות והברות בקול שלו
// - "קוראים לדרקון": הקלטה של הילד (עד 30 שניות) + בדיקת AI אם ההורה הפעיל
// =============================================================================
import { readFileSync, existsSync } from 'node:fs';
import { z } from 'zod';
import { query, kvGet, kvSet } from './db.js';
import { isCorrect, checkText } from './spell.js';
import { createHash } from 'node:crypto';
import { callStructured, aiAvailable } from './providers.js';
import { edgeSpeak } from './edge-tts.js';

// ---- אותיות (בסדר הלימוד המקובל) ----
export const B_LETTERS = [
  { id: 'alef', ch: 'א', name: 'אָלֶף', stage: 1, silent: true },
  { id: 'mem', ch: 'מ', name: 'מֵם', stage: 1 },
  { id: 'lamed', ch: 'ל', name: 'לָמֶד', stage: 1 },
  { id: 'bet', ch: 'בּ', name: 'בֵּית', stage: 1 },
  { id: 'shin', ch: 'שׁ', name: 'שִׁין', stage: 1 },
  { id: 'tav', ch: 'ת', name: 'תָּו', stage: 1 },
  { id: 'resh', ch: 'ר', name: 'רֵישׁ', stage: 1 },
  { id: 'nun', ch: 'נ', name: 'נוּן', stage: 1 },
  { id: 'mem-sofit', ch: 'ם', name: 'מֵם סוֹפִית', stage: 1, final: true },
  { id: 'dalet', ch: 'ד', name: 'דָּלֶת', stage: 2 },
  { id: 'gimel', ch: 'ג', name: 'גִּימֶל', stage: 2 },
  { id: 'samekh', ch: 'ס', name: 'סָמֶךְ', stage: 2 },
  { id: 'yod', ch: 'י', name: 'יוֹד', stage: 2 },
  { id: 'he', ch: 'ה', name: 'הֵא', stage: 2 },
  { id: 'kof', ch: 'ק', name: 'קוֹף', stage: 3 },
  { id: 'tet', ch: 'ט', name: 'טֵית', stage: 3 },
  { id: 'het', ch: 'ח', name: 'חֵית', stage: 3 },
  { id: 'ayin', ch: 'ע', name: 'עַיִן', stage: 3, silent: true },
  { id: 'vav', ch: 'ו', name: 'וָו', stage: 3 },
  { id: 'zayin', ch: 'ז', name: 'זַיִן', stage: 3 },
  { id: 'tsadi', ch: 'צ', name: 'צָדִי', stage: 3 },
  { id: 'nun-sofit', ch: 'ן', name: 'נוּן סוֹפִית', stage: 3, final: true },
  { id: 'kaf', ch: 'כּ', name: 'כַּף', stage: 4 },
  { id: 'kaf-sofit', ch: 'ך', name: 'כַף סוֹפִית', stage: 4, final: true },
  { id: 'pe', ch: 'פּ', name: 'פֵּא', stage: 4 },
  { id: 'pe-sofit', ch: 'ף', name: 'פֵא סוֹפִית', stage: 4, final: true },
  { id: 'tsadi-sofit', ch: 'ץ', name: 'צָדִי סוֹפִית', stage: 4, final: true },
  { id: 'vet', ch: 'ב', name: 'בֵית', stage: 4 },
  { id: 'khaf', ch: 'כ', name: 'כַף', stage: 4 },
  { id: 'fe', ch: 'פ', name: 'פֵא', stage: 4 },
  { id: 'sin', ch: 'שׂ', name: 'שִׂין', stage: 4 },
];

// ---- סימני ניקוד ----
export const B_VOWELS = [
  { id: 'kamatz', mark: 'ָ', name: 'קָמָץ', sound: 'a', stage: 1 },
  { id: 'patach', mark: 'ַ', name: 'פַּתָּח', sound: 'a', stage: 1 },
  { id: 'hiriq', mark: 'ִ', name: 'חִירִיק', sound: 'i', stage: 2 },
  { id: 'holam', mark: 'וֹ', name: 'חוֹלָם', sound: 'o', stage: 3, mater: true },
  { id: 'shuruk', mark: 'וּ', name: 'שׁוּרוּק', sound: 'u', stage: 3, mater: true },
  { id: 'kubutz', mark: 'ֻ', name: 'קֻבּוּץ', sound: 'u', stage: 3 },
  { id: 'tsere', mark: 'ֵ', name: 'צֵירֵה', sound: 'e', stage: 4 },
  { id: 'segol', mark: 'ֶ', name: 'סֶגּוֹל', sound: 'e', stage: 4 },
  { id: 'shva', mark: 'ְ', name: 'שְׁוָא', sound: '', stage: 5 },
];

// אותיות שנשמעות אותו דבר – לא שמים אותן יחד כשמבקשים לפי צליל
export const B_SAME_SOUND = [['mem', 'mem-sofit'], ['nun', 'nun-sofit'], ['khaf', 'kaf-sofit', 'het'], ['fe', 'pe-sofit'], ['tsadi', 'tsadi-sofit'], ['vet', 'vav'], ['tav', 'tet'], ['kof', 'kaf'], ['samekh', 'sin'], ['alef', 'ayin']];
const sameSound = (a, b) => a === b || B_SAME_SOUND.some((g) => g.includes(a) && g.includes(b));

// ---- קול "הילה" (Edge) לכל התוכן: נוצר פעם אחת לכל טקסט, נשמר במסד ומשותף לכולם ----
const TTS_VOICE = 'he-IL-HilaNeural';
const ttsKey = (text) => createHash('sha1').update(`hila|${text}`).digest('hex');
const ttsInflight = new Map(); // אותו טקסט שמתבקש פעמיים במקביל – יוצר פעם אחת
let ttsFailStreak = 0;
let ttsOffUntil = 0;
let ttsRunning = 0;
let ttsUrgent = 0; // בקשות של ילד שמחכה עכשיו – קודמות לחימום ברקע
const ttsMem = new Map(); // הקולות האחרונים בזיכרון – בלי לפנות למסד בכל פעם

function ttsRemember(key, val) {
  ttsMem.delete(key);
  ttsMem.set(key, val);
  if (ttsMem.size > 600) ttsMem.delete(ttsMem.keys().next().value);
}

async function ttsGet(text) {
  const key = ttsKey(text);
  const mem = ttsMem.get(key);
  if (mem) { ttsRemember(key, mem); return mem; }
  const { rows } = await query('SELECT mime, data FROM tts_cache WHERE key = $1', [key]);
  if (!rows[0]) return null;
  const val = { mime: rows[0].mime, buf: Buffer.from(rows[0].data, 'base64') };
  ttsRemember(key, val);
  return val;
}

// בדיקה קלה אם כבר יש קול (בלי לטעון את הקובץ עצמו)
async function ttsHas(text) {
  const key = ttsKey(text);
  if (ttsMem.has(key)) return true;
  const { rows } = await query('SELECT 1 FROM tts_cache WHERE key = $1', [key]);
  return rows.length > 0;
}

// יוצר קול לטקסט (אם עוד אין) – מחזיר Buffer או null אם השירות לא זמין כרגע
async function ttsMake(text, { background = false } = {}) {
  const have = await ttsGet(text);
  if (have) return have;
  if (Date.now() < ttsOffUntil) return null;
  const key = ttsKey(text);
  if (ttsInflight.has(key)) return ttsInflight.get(key);
  const p = (async () => {
    // ברקע: אחת בכל פעם, ורק כשאין ילד שמחכה. ילד שמחכה: עד 3 במקביל
    if (background) {
      while (ttsRunning >= 1 || ttsUrgent > 0) await new Promise((r) => setTimeout(r, 150));
    } else {
      ttsUrgent++;
      try { while (ttsRunning >= 3) await new Promise((r) => setTimeout(r, 50)); } finally { ttsUrgent--; }
    }
    ttsRunning++;
    try {
      let mp3;
      try {
        mp3 = await edgeSpeak(text, { voice: TTS_VOICE, rate: '-15%' });
      } catch (err) {
        if (/HTTP 403/.test(err.message)) mp3 = await edgeSpeak(text, { voice: TTS_VOICE, rate: '-15%' }); // אחרי תיקון שעון
        else throw err;
      }
      await query('INSERT INTO tts_cache (key, text, mime, data) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [key, text, 'audio/mpeg', mp3.toString('base64')]);
      ttsFailStreak = 0;
      const val = { mime: 'audio/mpeg', buf: mp3 };
      ttsRemember(key, val);
      return val;
    } catch (err) {
      ttsFailStreak++;
      if (ttsFailStreak >= 3) {
        ttsOffUntil = Date.now() + 30 * 60 * 1000; // השירות לא זמין – הטלפון מקריא בינתיים
        console.warn('[voice] Hila voice unavailable for 30 min:', err.message);
      }
      return null;
    } finally {
      ttsRunning--;
      ttsInflight.delete(key);
    }
  })();
  ttsInflight.set(key, p);
  return p;
}

// שם האות כפי שנשלח להקראה. י' אחרי חיריק/צירה ("שִׁין", "בֵּית") ההקראה הופכת לפעמים ל"שִׁיַן" –
// לכן שולחים "שִׁן", "בֵּת". ההורה יכול לבחור הגייה אחרת לכל אות באולפן (fixes)
export function letterNameSpeech(l, fixes = {}) {
  return fixes[l.id] || l.name.replace(/^\S+/, (w) => w.replace(/([\u05B4\u05B5][\u05BC\u05C1\u05C2]*)י(?=[\u05D0-\u05EA])/g, '$1'));
}
const letterPhrases = (name) => [name, `אֵיפֹה הָאוֹת ${name}?`, `אֵיפֹה כָּל הָאוֹתִיּוֹת ${name}?`];

// ההברה כפי שנשלחת להקראה: "בָּא" במקום "בָּ" – אחרת המנוע בולע את התנועה
const DAGESH_LETTERS = new Set(['gimel', 'dalet', 'tav']);
export function syllableSpeech(letter, sound) {
  const ch = letter.ch + (DAGESH_LETTERS.has(letter.id) ? 'ּ' : '');
  if (sound === 'a') return `${ch}ָא`;
  if (sound === 'e') return `${ch}ֵה`;
  if (sound === 'i') return `${ch}ִי`;
  if (sound === 'o') return letter.id === 'vav' ? 'ווֹ' : `${ch}וֹ`;
  if (sound === 'u') return letter.id === 'vav' ? 'ווּ' : `${ch}וּ`;
  return ch;
}

// חימום ברקע: כל המילים, המשפטים, הסיפורים, שמות האותיות וההברות – כדי שבזמן המשחק הכול כבר מוכן
const ttsWarmQueue = [];
let ttsWarming = false;
// מוסיף טקסטים לתור יצירת הקול (ברקע, בלי לחכות). משמש גם את המסלול המתקדם
export function ttsWarm(texts) {
  for (const t of texts) if (t && !ttsWarmQueue.includes(t)) ttsWarmQueue.push(t);
  if (ttsWarming) return;
  ttsWarming = true;
  (async () => {
    while (ttsWarmQueue.length) {
      if (Date.now() < ttsOffUntil) { await new Promise((r) => setTimeout(r, 60000)); continue; }
      const t = ttsWarmQueue.shift();
      if (await ttsHas(t)) continue;
      await ttsMake(t, { background: true });
      await new Promise((r) => setTimeout(r, 600)); // בקצב רגוע, כדי לא להעמיס על השירות
    }
    ttsWarming = false;
  })().catch((e) => { ttsWarming = false; console.warn('[voice] warm-up stopped:', e.message); });
}

export const B_GAMES = ['bubbles', 'catch', 'niqqud', 'feed', 'train', 'first', 'drums', 'picture', 'missing', 'build', 'silly', 'monsters', 'read'];
export const B_GAME_LABELS = {
  bubbles: 'בועות אותיות', catch: 'תפוס את האות', niqqud: 'מה אומר הניקוד', feed: 'האכלת המפלצת', train: 'רכבת הצירופים',
  first: 'צליל ראשון', drums: 'תופים של הברות', picture: 'מילה ותמונה', missing: 'הניקוד החסר', build: 'בונים מילה',
  silly: 'משפט מצחיק', monsters: 'שמות למפלצות', read: 'קוראים לדרקון',
};

// ---- פירוק טקסט מנוקד: אילו אותיות וסימני ניקוד הוא צריך ----
const NIQQUD_RE = /[֑-ׇ]/g;
const MARK = { 0x05B0: 'shva', 0x05B1: 'shva', 0x05B2: 'shva', 0x05B3: 'shva', 0x05B4: 'hiriq', 0x05B5: 'tsere', 0x05B6: 'segol', 0x05B7: 'patach', 0x05B8: 'kamatz', 0x05BB: 'kubutz' };
const BASE_ID = { 'א': 'alef', 'ג': 'gimel', 'ד': 'dalet', 'ה': 'he', 'ו': 'vav', 'ז': 'zayin', 'ח': 'het', 'ט': 'tet', 'י': 'yod', 'ל': 'lamed', 'מ': 'mem', 'ם': 'mem-sofit', 'נ': 'nun', 'ן': 'nun-sofit', 'ס': 'samekh', 'ע': 'ayin', 'צ': 'tsadi', 'ץ': 'tsadi-sofit', 'ק': 'kof', 'ר': 'resh', 'ת': 'tav', 'ך': 'kaf-sofit', 'ף': 'pe-sofit' };

export function needs(text) {
  const letters = new Set();
  const vowels = new Set();
  const chars = [...String(text).normalize('NFC')];
  // קבוצות: אות + הסימנים שאחריה
  const groups = [];
  for (const ch of chars) {
    const code = ch.charCodeAt(0);
    if (code >= 0x05D0 && code <= 0x05EA) groups.push({ base: ch, marks: [] });
    else if (code >= 0x0591 && code <= 0x05C7 && groups.length) groups[groups.length - 1].marks.push(code);
    else groups.push(null);
  }
  groups.forEach((g, i) => {
    if (!g) return;
    const m = new Set(g.marks);
    const dagesh = m.has(0x05BC);
    const prev = groups[i - 1];
    // ו של חולם/שורוק היא סימן ניקוד ולא האות ו
    if (g.base === 'ו' && m.has(0x05B9)) { vowels.add('holam'); return; }
    if (g.base === 'ו' && dagesh && ![...m].some((c) => MARK[c])) { vowels.add('shuruk'); return; }
    // י אחרי חיריק/צירה ו-א/ה שקטות בסוף מילה – לא נספרות
    if (g.base === 'י' && !g.marks.length && prev && prev.marks.some((c) => c === 0x05B4 || c === 0x05B5)) return;
    let id;
    if (g.base === 'ב') id = dagesh ? 'bet' : 'vet';
    else if (g.base === 'כ') id = dagesh ? 'kaf' : 'khaf';
    else if (g.base === 'פ') id = dagesh ? 'pe' : 'fe';
    else if (g.base === 'ש') id = m.has(0x05C2) ? 'sin' : 'shin';
    else id = BASE_ID[g.base];
    if (id) letters.add(id);
    for (const c of m) {
      if (MARK[c]) vowels.add(MARK[c]);
      if (c === 0x05B9 || c === 0x05BA) vowels.add('holam');
    }
  });
  return { letters: [...letters], vowels: [...vowels] };
}

// ---- תוכן ----
const PACK = (() => {
  const p = new URL('./content-pack/beginners.json', import.meta.url);
  try {
    if (!existsSync(p)) return { words: [], sentences: [], stories: [] };
    const raw = JSON.parse(readFileSync(p, 'utf8'));
    const tag = (x, key) => ({ ...x, need: needs(x[key]) });
    return {
      words: (raw.words || []).map((w) => tag(w, 'w')),
      sentences: (raw.sentences || []).map((s) => tag(s, 't')),
      stories: (raw.stories || []).map((s) => tag(s, 't')),
    };
  } catch (err) {
    console.error('[beginners] could not load beginners.json:', err.message);
    return { words: [], sentences: [], stories: [] };
  }
})();

const DEFAULT_STAGE = 2;
function learnedOf(meta) {
  const l = meta?.learned;
  if (l && Array.isArray(l.letters) && l.letters.length) return { letters: l.letters, vowels: l.vowels?.length ? l.vowels : ['kamatz', 'patach'] };
  return {
    letters: B_LETTERS.filter((x) => x.stage <= DEFAULT_STAGE).map((x) => x.id),
    vowels: B_VOWELS.filter((x) => x.stage <= DEFAULT_STAGE).map((x) => x.id),
  };
}

// טקסט מנוקד במלואו? (ה-AI מחזיר לפעמים משפט בלי ניקוד – ילד בכיתה א' לא יכול לקרוא אותו)
// בכל מילה: לפחות סימן ניקוד אחד לכל שתי אותיות (דגש בוּ נספר – זה שורוק)
export function fullyPointed(text) {
  return String(text).normalize('NFC').split(/s+/).every((w) => {
    let letters = 0;
    let marks = 0;
    for (const ch of w) {
      const c = ch.charCodeAt(0);
      if (c >= 0x05D0 && c <= 0x05EA) letters++;
      else if (c >= 0x05B0 && c <= 0x05BC) marks++;
    }
    return letters < 2 || marks >= Math.max(1, Math.floor(letters / 2));
  });
}

// כמה "חסר" לפריט: 0 = הכול נלמד
function missingCount(item, learned) {
  const L = new Set(learned.letters);
  const V = new Set(learned.vowels);
  return item.need.letters.filter((x) => !L.has(x)).length + item.need.vowels.filter((x) => !V.has(x)).length;
}
// רק פריטים שמתאימים בדיוק למה שנלמד (כל האותיות וכל סימני הניקוד) ומנוקדים במלואם.
// אם יש מעט – ה-AI כותב עוד ברקע; לא "משלימים" במשהו שהילד עוד לא למד
function fitting(list, learned) {
  return list.filter((x) => missingCount(x, learned) === 0 && fullyPointed(x.w || x.t));
}

const childMeta = async (childId) => {
  const { rows } = await query(`SELECT id, account_id, name, gender, meta FROM children WHERE id = $1`, [childId]);
  const c = rows[0];
  if (c) c.meta = c.meta && typeof c.meta === 'object' ? c.meta : {};
  return c;
};
const saveMeta = (childId, meta) => query(`UPDATE children SET meta = $1 WHERE id = $2`, [JSON.stringify(meta), childId]);

const GenSchema = z.object({
  sentences: z.array(z.object({ t: z.string(), silly: z.boolean() })),
  stories: z.array(z.object({ title: z.string(), t: z.string() })),
});
const ReadSchema = z.object({
  heard: z.string(),
  words: z.array(z.object({ w: z.string(), status: z.enum(['ok', 'almost', 'wrong', 'skipped']), heard: z.string() })),
  praise: z.string(),
});

const strip = (s) => String(s).replace(NIQQUD_RE, '');
function spellOk(text) {
  return checkText(strip(text)).length === 0;
}

// =============================================================================
export function registerBeginnerRoutes(app, deps) {
  // מכינים מראש את הקול של כל התוכן הקבוע (רק מה שעוד חסר)
  setTimeout(() => {
    const texts = [
      ...B_LETTERS.flatMap((l) => letterPhrases(letterNameSpeech(l))),
      ...B_LETTERS.filter((l) => !l.final).flatMap((l) => ['a', 'e', 'i', 'o', 'u'].map((snd) => syllableSpeech(l, snd))),
      ...PACK.words.map((w) => w.w), ...PACK.sentences.map((x) => x.t), ...PACK.stories.map((x) => x.t),
    ];
    ttsWarm(texts);
  }, 5000);

  const { wrap, aiCtx, requireChild, requireParent, requireLogin } = deps;

  // ---- הגדרות ותוכן לילד ----
  app.get('/api/b/config', requireChild, wrap(async (req, res) => {
    const child = await childMeta(req.auth.child.id);
    const learned = learnedOf(child.meta);
    const clips = (await query(`SELECT key FROM audio_clips WHERE account_id = $1`, [child.account_id])).rows.map((r) => r.key);
    res.json({
      letters: B_LETTERS, vowels: B_VOWELS, games: B_GAMES, labels: B_GAME_LABELS, learned, clips,
      aiReading: child.meta.aiReading !== false && aiAvailable(aiCtx(req)),
      breakMin: child.meta.breakMin || 10,
      useMyVoice: child.meta.useMyVoice === true,
      voiceFix: await kvGet(`voicefix:${child.account_id}`, {}),
    });
  }));

  // ---- שמות מומצאים למפלצות (פענוח אמיתי – אי אפשר לנחש מילה מוכרת) ----
  app.get('/api/b/pseudo', requireChild, wrap(async (req, res) => {
    const child = await childMeta(req.auth.child.id);
    const learned = learnedOf(child.meta);
    // בלי אותיות שקטות (א/ע) – שם כמו "אָאַן" לא נקרא טוב
    const letters = B_LETTERS.filter((l) => learned.letters.includes(l.id) && !l.final && !l.silent);
    const finals = B_LETTERS.filter((l) => learned.letters.includes(l.id) && (l.final || ['lamed', 'resh', 'shin', 'tav'].includes(l.id)));
    const vowels = B_VOWELS.filter((v) => learned.vowels.includes(v.id) && v.sound);
    const bySound = {};
    vowels.forEach((v) => { (bySound[v.sound] ||= []).push(v); });
    const sounds = Object.keys(bySound);
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    // בתחילת השם ג/ד/ת עם דגש (דַּ), באמצע בלי
    const syl = (l, v, first) => ({ text: l.ch + (first && ['gimel', 'dalet', 'tav'].includes(l.id) ? 'ּ' : '') + v.mark, key: `S:${l.id}:${v.sound}`, letter: l.id, vowel: v.id });
    const out = [];
    for (let tries = 0; tries < 200 && out.length < 6 && letters.length >= 2 && sounds.length >= 1; tries++) {
      const parts = [syl(pick(letters), pick(vowels), true), syl(pick(letters), pick(vowels))];
      const tail = finals.length && Math.random() < 0.5 ? pick(finals) : null;
      // \u05D0\u05D5\u05EA \u05D0\u05D7\u05E8\u05D5\u05E0\u05D4 \u05D1\u05DC\u05D9 \u05E9\u05D5\u05D5\u05D0 (\u05D1\u05E1\u05D5\u05E3 \u05DE\u05D9\u05DC\u05D4 \u05DC\u05D0 \u05DB\u05D5\u05EA\u05D1\u05D9\u05DD \u05E9\u05D5\u05D5\u05D0)
      const w = parts.map((x) => x.text).join('') + (tail ? tail.ch : '');
      if (isCorrect(strip(w)) || out.some((o) => o.w === w)) continue; // מילה אמיתית – לא מתאים לשם מומצא
      // גרסה "שגויה": אותו שם עם תנועה אחרת באחת ההברות
      let alt = null;
      if (sounds.length >= 2) {
        const i = Math.floor(Math.random() * 2);
        const other = pick(sounds.filter((x) => x !== B_VOWELS.find((v) => v.id === parts[i].vowel).sound));
        const altParts = parts.map((x, j) => (j === i ? syl(B_LETTERS.find((l) => l.id === x.letter), bySound[other][0], j === 0) : x));
        alt = { syl: altParts, changed: i };
      } else {
        const i = Math.floor(Math.random() * 2);
        const other = pick(letters.filter((l) => !sameSound(l.id, parts[i].letter)));
        const altParts = parts.map((x, j) => (j === i ? syl(other, B_VOWELS.find((v) => v.id === x.vowel), j === 0) : x));
        alt = { syl: altParts, changed: i };
      }
      out.push({ w, syl: parts, tail: tail ? { ch: tail.ch, id: tail.id } : null, alt });
    }
    res.json({ items: out });
  }));

  app.get('/api/b/content', requireChild, wrap(async (req, res) => {
    const child = await childMeta(req.auth.child.id);
    const learned = learnedOf(child.meta);
    const pool = (await query(`SELECT kind, payload FROM content_pool WHERE kind IN ('b_sentence', 'b_story')`)).rows;
    const extraS = pool.filter((r) => r.kind === 'b_sentence').map((r) => ({ ...r.payload, need: needs(r.payload.t), ai: true }));
    const extraT = pool.filter((r) => r.kind === 'b_story').map((r) => ({ ...r.payload, need: needs(r.payload.t), ai: true }));
    const words = fitting(PACK.words, learned);
    const sentences = fitting([...PACK.sentences, ...extraS], learned);
    const stories = fitting([...PACK.stories, ...extraT], learned);
    res.json({
      words: words.map(({ need, ...w }) => ({ ...w, letters: need.letters, vowels: need.vowels })),
      sentences: sentences.map(({ need, ...s }) => s),
      stories: stories.map(({ need, ...s }) => s),
    });
    // מעט סיפורים שמתאימים בדיוק? ה-AI כותב עוד ברקע (נבדקים מול המילון ומול מה שנלמד)
    if ((stories.length < 6 || sentences.length < 12) && aiAvailable(aiCtx(req))) generateFor(learned, aiCtx(req)).catch((e) => console.warn('[beginners] generate failed:', e.message));
  }));

  const generating = new Set();
  async function generateFor(learned, ctx) {
    const key = [...learned.letters].sort().join(',') + '|' + [...learned.vowels].sort().join(',');
    if (generating.has(key)) return;
    generating.add(key);
    try {
      const letters = B_LETTERS.filter((l) => learned.letters.includes(l.id)).map((l) => l.ch).join(' ');
      const vowels = B_VOWELS.filter((v) => learned.vowels.includes(v.id)).map((v) => v.name).join(', ');
      const out = await callStructured({
        task: 'תוכן למתחילים',
        keepNiqqud: true,
        schema: GenSchema,
        system: 'You write reading material for a 6-year-old Israeli first grader. Every Hebrew word MUST have full, correct niqqud (including dagesh and shin/sin dots). Simple, concrete, everyday vocabulary. Spelling must be standard.',
        content: `The child knows ONLY these letters: ${letters}
and ONLY these vowel signs: ${vowels}.
Use only words made of those letters and vowels (names like דָּנִי are ok if they fit).
Write 12 short sentences (2-5 words) – about half silly/false ("silly": true, e.g. a fish that flies) and half sensible ("silly": false) – and 3 tiny stories (2-4 very short sentences) with a short title.`,
      }, ctx);
      const learnedSet = { letters: learned.letters, vowels: learned.vowels };
      let added = 0;
      for (const s of out.sentences) {
        const item = { t: s.t.trim(), silly: s.silly };
        if (!item.t || !fullyPointed(item.t) || missingCount({ need: needs(item.t) }, learnedSet) > 0 || !spellOk(item.t)) continue;
        await query(`INSERT INTO content_pool (kind, payload, source) VALUES ('b_sentence', $1, 'gemini')`, [JSON.stringify(item)]);
        added++;
      }
      for (const s of out.stories) {
        const item = { title: s.title.trim(), t: s.t.trim() };
        if (!item.t || !fullyPointed(item.t) || missingCount({ need: needs(item.t) }, learnedSet) > 0 || !spellOk(item.t)) continue;
        await query(`INSERT INTO content_pool (kind, payload, source) VALUES ('b_story', $1, 'gemini')`, [JSON.stringify(item)]);
        added++;
      }
      console.log(`[beginners] AI added ${added} sentences/stories for ${key}`);
    } finally {
      generating.delete(key);
    }
  }

  // ---- קול AI לתוכן ----
  app.get('/api/b/tts', requireLogin, wrap(async (req, res) => {
    const text = String(req.query.t || '').trim().slice(0, 600);
    const got = text ? await ttsMake(text) : null;
    if (!got) return res.status(404).end();
    res.set('Content-Type', got.mime);
    res.set('Cache-Control', 'public, max-age=2592000');
    res.send(got.buf);
  }));

  app.post('/api/b/tts/prefetch', requireLogin, wrap(async (req, res) => {
    const texts = (Array.isArray(req.body?.texts) ? req.body.texts : []).map((t) => String(t).trim().slice(0, 600)).filter(Boolean).slice(0, 120);
    ttsWarm(texts);
    res.json({ queued: texts.length });
  }));

  // ---- התקדמות: כל תשובה נרשמת לפי מיומנות (L:mem, V:hiriq, S:mem:i, W:דָּג, C:read) ----
  app.post('/api/b/attempts', requireChild, wrap(async (req, res) => {
    const list = Array.isArray(req.body?.attempts) ? req.body.attempts.slice(0, 60) : [];
    for (const a of list) {
      const skill = String(a.skill || '').slice(0, 60);
      if (!skill) continue;
      await query(`INSERT INTO b_attempts (child_id, skill, correct, chosen) VALUES ($1, $2, $3, $4)`,
        [req.auth.child.id, skill, Boolean(a.correct), a.chosen ? String(a.chosen).slice(0, 60) : null]);
    }
    res.json({ ok: true });
  }));

  // ---- אולפן הקלטות (ההורה מקליט, כל הילדים במשפחה שומעים) ----
  app.get('/api/b/clip/:key', requireLogin, wrap(async (req, res) => {
    const { rows } = await query(`SELECT mime, data FROM audio_clips WHERE account_id = $1 AND key = $2`, [req.auth.account.id, req.params.key]);
    if (!rows[0]) return res.status(404).json({ error: 'אין הקלטה' });
    res.set('Content-Type', rows[0].mime);
    res.set('Cache-Control', 'private, max-age=86400');
    res.send(Buffer.from(rows[0].data, 'base64'));
  }));

  app.get('/api/parents/b/clips', requireParent, wrap(async (req, res) => {
    const { rows } = await query(`SELECT key, created_at FROM audio_clips WHERE account_id = $1`, [req.auth.account.id]);
    res.json({ clips: rows, letters: B_LETTERS, vowels: B_VOWELS, voiceFix: await kvGet(`voicefix:${req.auth.account.id}`, {}) });
  }));

  // ההורה בוחר איך הילה תגיד שם של אות (למשל "שִׁן" במקום "שִׁין")
  app.put('/api/parents/b/voice-fix', requireParent, wrap(async (req, res) => {
    const l = B_LETTERS.find((x) => x.id === req.body?.letterId);
    if (!l) return res.status(400).json({ error: 'אות לא מוכרת' });
    const fixes = await kvGet(`voicefix:${req.auth.account.id}`, {});
    const text = String(req.body?.text || '').trim().slice(0, 40);
    if (text) fixes[l.id] = text; else delete fixes[l.id];
    await kvSet(`voicefix:${req.auth.account.id}`, fixes);
    ttsWarm(letterPhrases(letterNameSpeech(l, fixes)));
    res.json({ voiceFix: fixes });
  }));

  app.put('/api/parents/b/clip', requireParent, wrap(async (req, res) => {
    const key = String(req.body?.key || '');
    const mime = String(req.body?.mime || '');
    const data = String(req.body?.base64 || '');
    if (!/^[A-Za-z0-9:_-]{2,60}$/.test(key)) return res.status(400).json({ error: 'מפתח לא תקין' });
    if (!/^audio\/[a-z0-9.+-]+/.test(mime)) return res.status(400).json({ error: 'סוג קובץ לא תקין' });
    if (data.length > 600000) return res.status(400).json({ error: 'ההקלטה ארוכה מדי (עד כמה שניות)' });
    await query(
      `INSERT INTO audio_clips (account_id, key, mime, data) VALUES ($1, $2, $3, $4)
       ON CONFLICT (account_id, key) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, created_at = now()`,
      [req.auth.account.id, key, mime, data]);
    res.json({ ok: true });
  }));

  app.delete('/api/parents/b/clip/:key', requireParent, wrap(async (req, res) => {
    await query(`DELETE FROM audio_clips WHERE account_id = $1 AND key = $2`, [req.auth.account.id, req.params.key]);
    res.json({ ok: true });
  }));

  // ---- הגדרות ילד מאזור ההורים: מסלול, מה נלמד בכיתה, בדיקת קריאה ב-AI ----
  app.put('/api/parents/child-settings', requireParent, wrap(async (req, res) => {
    const { rows: [c] } = await query(`SELECT id, meta FROM children WHERE id = $1 AND account_id = $2`, [parseInt(req.body?.childId, 10), req.auth.account.id]);
    if (!c) return res.status(404).json({ error: 'ילד לא נמצא' });
    const meta = c.meta || {};
    if (req.body?.track === 'beginner' || req.body?.track === 'advanced') meta.track = req.body.track;
    if (req.body?.learned) {
      const letters = (req.body.learned.letters || []).filter((id) => B_LETTERS.some((l) => l.id === id));
      const vowels = (req.body.learned.vowels || []).filter((id) => B_VOWELS.some((v) => v.id === id));
      meta.learned = { letters, vowels };
    }
    if (typeof req.body?.aiReading === 'boolean') meta.aiReading = req.body.aiReading;
    if (typeof req.body?.useMyVoice === 'boolean') meta.useMyVoice = req.body.useMyVoice;
    if (req.body?.breakMin !== undefined) meta.breakMin = Math.max(5, Math.min(60, parseInt(req.body.breakMin, 10) || 10));
    await saveMeta(c.id, meta);
    res.json({ track: meta.track || 'advanced', learned: learnedOf(meta), aiReading: meta.aiReading !== false, breakMin: meta.breakMin || 10, useMyVoice: meta.useMyVoice === true });
  }));

  app.get('/api/parents/b/child/:id', requireParent, wrap(async (req, res) => {
    const { rows: [c] } = await query(`SELECT id, name, gender, meta FROM children WHERE id = $1 AND account_id = $2`, [parseInt(req.params.id, 10), req.auth.account.id]);
    if (!c) return res.status(404).json({ error: 'ילד לא נמצא' });
    const meta = c.meta || {};
    const learned = learnedOf(meta);
    // התקדמות לפי אות וניקוד: 10 הניסיונות האחרונים
    const att = (await query(`SELECT skill, correct, chosen, created_at FROM b_attempts WHERE child_id = $1 ORDER BY created_at DESC LIMIT 3000`, [c.id])).rows;
    const stat = (prefix) => {
      const out = {};
      for (const a of att) {
        if (!a.skill.startsWith(prefix)) continue;
        const id = a.skill.slice(prefix.length).split(':')[0];
        const s = (out[id] ||= { total: 0, correct: 0, recent: [], days: new Set() });
        s.total++;
        if (a.correct) s.correct++;
        if (s.recent.length < 10) s.recent.push(a.correct);
        if (a.correct) s.days.add(new Date(a.created_at).toISOString().slice(0, 10));
      }
      return Object.fromEntries(Object.entries(out).map(([id, s]) => {
        const pct = s.recent.length ? Math.round((100 * s.recent.filter(Boolean).length) / s.recent.length) : null;
        const level = !s.recent.length ? 'new' : pct >= 90 && s.recent.length >= 8 && s.days.size >= 2 ? 'mastered' : pct >= 65 ? 'learning' : 'weak';
        return [id, { pct, total: s.total, level }];
      }));
    };
    // זוגות שמתבלבלים השבוע
    const weekAgo = Date.now() - 7 * 86400000;
    const pairs = {};
    for (const a of att) {
      if (a.correct || !a.chosen || new Date(a.created_at).getTime() < weekAgo || !a.skill.startsWith('L:')) continue;
      const k = [a.skill.slice(2), a.chosen].sort().join('↔');
      pairs[k] = (pairs[k] || 0) + 1;
    }
    const recordings = (await query(`SELECT id, text, ms, result, created_at FROM reading_recordings WHERE child_id = $1 ORDER BY created_at DESC LIMIT 30`, [c.id])).rows;
    res.json({
      child: { id: c.id, name: c.name, gender: c.gender }, track: meta.track || 'advanced', learned, aiReading: meta.aiReading !== false, breakMin: meta.breakMin || 10, useMyVoice: meta.useMyVoice === true,
      letters: B_LETTERS, vowels: B_VOWELS, letterStats: stat('L:'), vowelStats: stat('V:'),
      confused: Object.entries(pairs).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([pair, n]) => ({ pair, n })),
      recordings,
    });
  }));

  // ---- קוראים לדרקון: הקלטה (עד 30 שניות) + בדיקת AI ----
  const MAX_AUDIO_B64 = 1_500_000; // בערך 30 שניות של WAV ב-16kHz
  app.post('/api/b/read', requireChild, wrap(async (req, res) => {
    const text = String(req.body?.text || '').slice(0, 600);
    const mime = String(req.body?.mime || '');
    const data = String(req.body?.base64 || '');
    const ms = Math.max(0, Math.min(31000, parseInt(req.body?.ms, 10) || 0));
    if (!text || !/^audio\//.test(mime) || !data) return res.status(400).json({ error: 'הקלטה חסרה' });
    if (data.length > MAX_AUDIO_B64) return res.status(400).json({ error: 'ההקלטה ארוכה מדי' });
    const childId = req.auth.child.id;
    const child = await childMeta(childId);
    const ctx = aiCtx(req);
    let result = null;
    let engine = 'none';
    if (child.meta.aiReading !== false && aiAvailable(ctx)) {
      try {
        const out = await callStructured({
          task: 'בדיקת קריאה',
          keepNiqqud: true,
          schema: ReadSchema,
          system: `You are a warm first-grade Hebrew reading teacher listening to a 6-year-old ${child.gender === 'girl' ? 'girl' : 'boy'} reading aloud a short Hebrew text with niqqud.
First write in "heard" exactly what you hear (in Hebrew letters with niqqud), WITHOUT assuming the child read it correctly.
Then compare word by word to the expected text. For each expected word give "status":
- "ok" – read correctly (reading slowly or syllable by syllable is fine; ignore kamatz/patach and tsere/segol differences, stress, and ח/כ or ע/א pronunciation),
- "almost" – small error but the right word (or the child corrected themselves),
- "wrong" – a different letter or vowel that changes the word,
- "skipped" – not read.
"heard" per word: what the child said for that word ("" if skipped).
"praise": one short, specific, warm Hebrew sentence for the child (addressing ${child.gender === 'girl' ? 'her in feminine forms' : 'him in masculine forms'}), praising effort. Never harsh.
If the audio is silent or not speech, mark all words "skipped".`,
          content: [
            { type: 'audio', mediaType: mime.split(';')[0], base64: data },
            { type: 'text', text: `Expected text (one word per item, in order):\n${text.split(/\s+/).filter(Boolean).join('\n')}` },
          ],
        }, ctx);
        result = out;
        engine = 'ai';
      } catch (err) {
        console.warn('[beginners] AI reading check failed:', err.message);
      }
    }
    await query(`INSERT INTO reading_recordings (child_id, text, mime, data, ms, result) VALUES ($1, $2, $3, $4, $5, $6)`,
      [childId, text, mime, data, ms, result ? JSON.stringify(result) : null]);
    // ניקיון: רק 30 ההקלטות האחרונות, ושום דבר מעבר ל-14 יום
    await query(`DELETE FROM reading_recordings WHERE child_id = $1 AND (created_at < now() - interval '14 days' OR id NOT IN (
      SELECT id FROM reading_recordings WHERE child_id = $1 ORDER BY created_at DESC LIMIT 30))`, [childId]);
    res.json({ engine, result });
  }));

  app.get('/api/parents/b/recording/:id', requireParent, wrap(async (req, res) => {
    const { rows: [r] } = await query(
      `SELECT r.mime, r.data FROM reading_recordings r JOIN children c ON c.id = r.child_id WHERE r.id = $1 AND c.account_id = $2`,
      [parseInt(req.params.id, 10), req.auth.account.id]);
    if (!r) return res.status(404).json({ error: 'לא נמצא' });
    res.set('Content-Type', r.mime);
    res.send(Buffer.from(r.data, 'base64'));
  }));

  app.delete('/api/parents/b/recording/:id', requireParent, wrap(async (req, res) => {
    await query(`DELETE FROM reading_recordings r USING children c WHERE r.child_id = c.id AND r.id = $1 AND c.account_id = $2`,
      [parseInt(req.params.id, 10), req.auth.account.id]);
    res.json({ ok: true });
  }));
}

// בדיקת מילים מנוקדות מול המילון (לשימוש בבדיקות)
export function beginnersWordOk(w) {
  return isCorrect(strip(w));
}
