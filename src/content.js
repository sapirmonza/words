// =============================================================================
// מאגר תוכן: מילים, סיפורי בלש ונושאי כתיבה.
//  - seed: המאגר המקורי
//  - pack: חבילת התוכן (src/content-pack) – נבדקה כולה מול המילון
//  - auto / template / planted: נוצר בשרת בלי AI (offline.js)
//  - ai: נוצר ע"י Gemini/Claude כשיש מפתח, ועובר אימות מילון לפני שמירה
// =============================================================================
import { readFileSync } from 'node:fs';
import { query } from './db.js';
import { normalizeItem, CATEGORIES, guessItemShape } from './categories.js';
import { addExtraWords, cleanHebrewChars, isCorrect } from './spell.js';
import * as ai from './ai.js';
import { ttsWarm } from './beginners.js';
import {
  pack, plantErrors, cleanStory, templatePrompt, autoWords, registerCommon, registerCorpus,
} from './offline.js';

const seed = JSON.parse(readFileSync(new URL('./seed-data.json', import.meta.url), 'utf8'));
const bankTips = new Map(); // מילה -> טיפ זיכרון (משמש גם לשגיאות שתולות ולבדיקה בלי AI)

export function getBankTips() {
  return bankTips;
}

async function insertWord(item, source) {
  const res = await query(
    `INSERT INTO words (word, category, missing_index, options, context, tip, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (word, category) DO NOTHING RETURNING *`,
    [item.word, item.category, item.missingIndex, JSON.stringify(item.options), item.context, item.tip, source],
  );
  if (res.rows[0]) {
    bankTips.set(item.word, item.tip);
    ttsWarm([item.word]); // כל מילה חדשה במאגר מקבלת מיד קול של הילה
  }
  return res.rows[0] || null;
}

export async function seedIfNeeded() {
  // מילות המאגר המקורי נבדקו ידנית – מאשרים אותן גם מול המילון
  const seedWords = Object.values(seed.words).flat().map((w) => w.word);
  addExtraWords(seedWords);

  const existing = await query(`SELECT word, category, source FROM words`);
  const have = new Set(existing.rows.map((r) => `${r.category}:${r.word}`));
  const hasSeed = existing.rows.some((r) => r.source === 'seed');

  let inserted = 0;
  const sources = [];
  if (!hasSeed) sources.push(['seed', seed.words]);
  sources.push(['pack', pack.words]);
  for (const [source, groups] of sources) {
    for (const [category, list] of Object.entries(groups)) {
      for (const raw of list) {
        if (have.has(`${category}:${raw.word}`)) continue;
        const item = normalizeItem(raw, category);
        if (!item) { console.warn(`[seed] skipped invalid ${source} item ${raw.word}`); continue; }
        if (await insertWord(item, source)) inserted++;
      }
    }
  }
  if (inserted) console.log(`[seed] inserted ${inserted} words`);

  // סיפורים ונושאים: מקוריים + חבילת התוכן (מוסיפים רק מה שחסר)
  const pool = await query(`SELECT kind, payload FROM content_pool`);
  const haveStories = new Set(pool.rows.filter((r) => r.kind === 'story').map((r) => r.payload.title));
  const havePrompts = new Set(pool.rows.filter((r) => r.kind === 'prompt').map((r) => (typeof r.payload === 'string' ? r.payload : r.payload.prompt)));
  const toInsert = [
    ...seed.stories.filter((s) => !haveStories.has(s.title)).map((s) => ['story', s, 'seed']),
    ...pack.stories.filter((s) => !haveStories.has(s.title)).map((s) => ['story', s, 'pack']),
    ...seed.prompts.filter((p) => !havePrompts.has(p)).map((p) => ['prompt', p, 'seed']),
    ...pack.prompts.filter((p) => !havePrompts.has(p)).map((p) => ['prompt', p, 'pack']),
  ];
  for (const [kind, payload, source] of toInsert) {
    await query(`INSERT INTO content_pool (kind, payload, source) VALUES ($1, $2, $3)`, [kind, JSON.stringify(payload), source]);
  }
  if (toInsert.length) console.log(`[seed] inserted ${toInsert.length} stories/prompts`);

  // טיפים, מילים נפוצות ומשפטים לזיהוי הקשר (למנוע בלי AI)
  const all = await query(`SELECT word, context, tip FROM words`);
  for (const r of all.rows) bankTips.set(r.word, r.tip);
  registerCommon(all.rows.map((r) => r.word));
  registerCorpus(seed.stories.map(cleanStory));
  registerCorpus(all.rows.map((r) => r.context.replace('___', r.word)).filter((s) => !s.startsWith('✍️') && !s.startsWith('✨')));

  const allowed = await query(`SELECT word FROM allowed_words`);
  addExtraWords(allowed.rows.map((r) => r.word));
}

// ---------------------------------------------------------------------------
// מילים
// ---------------------------------------------------------------------------
export function rowToItem(r) {
  return {
    id: r.id,
    word: r.word,
    category: r.category,
    missingIndex: r.missing_index,
    options: r.options,
    context: r.context,
    tip: r.tip,
    source: r.source,
  };
}

export async function getWordBank() {
  const { rows } = await query(`SELECT * FROM words ORDER BY id`);
  const bank = Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, []]));
  for (const r of rows) if (bank[r.category]) bank[r.category].push(rowToItem(r));
  return bank;
}

const generating = new Map(); // category -> Promise

/** מוסיף מילים חדשות לקטגוריה: עם AI אם זמין, ואם לא (או שנכשל) – מהמילון והמילים הנפוצות */
export function generateWordsForCategory(category, count = 20, ctx = null) {
  if (generating.has(category)) return generating.get(category);
  const p = (async () => {
    const { rows } = await query(`SELECT word FROM words WHERE category = $1`, [category]);
    const exclude = rows.map((r) => r.word);
    let items = [];
    let source = 'auto';
    let rejected = 0;
    if (ai.aiAvailable(ctx)) {
      try {
        const res = await ai.generateWords({ category, count, exclude }, ctx);
        items = res.accepted;
        rejected = res.rejected.length;
        source = 'ai';
      } catch (err) {
        console.warn(`[content] AI word generation failed (${err.message}) – using offline generator`);
      }
    }
    if (!items.length) {
      items = autoWords(category, count, exclude);
      source = 'auto';
    }
    const added = [];
    for (const item of items) {
      const row = await insertWord({ ...item, category }, source);
      if (row) added.push(rowToItem(row));
    }
    console.log(`[content] ${category}: +${added.length} ${source} words${rejected ? ` (${rejected} rejected by validation)` : ''}`);
    return { added, rejected, source };
  })().finally(() => generating.delete(category));
  generating.set(category, p);
  return p;
}

// ---------------------------------------------------------------------------
// סיפורים ונושאי כתיבה
// ---------------------------------------------------------------------------
const refilling = new Set();
const MIN_FRESH_AI = 3;

async function takeFromPool(kind) {
  const { rows } = await query(
    `UPDATE content_pool SET served_at = now(), served_count = served_count + 1
     WHERE id = (
       SELECT id FROM content_pool WHERE kind = $1
       ORDER BY (served_at IS NOT NULL), (source <> 'ai'), served_at ASC, random()
       LIMIT 1
     ) RETURNING id, payload, source, served_count`,
    [kind],
  );
  return rows[0] || null;
}

export async function nextStory(ctx = null) {
  refillIfLow('story', ctx).catch((e) => console.error('[content] refill story failed:', e.message));
  const row = await takeFromPool('story');
  if (!row) return null;
  const { title } = row.payload;
  // בפעם הראשונה – השגיאות המקוריות (אם יש). מהפעם השנייה – שגיאות חדשות במילים אחרות
  if (row.served_count === 1 && row.payload.fixes?.length) {
    return { id: row.id, source: row.source, title, text: row.payload.text, fixes: row.payload.fixes };
  }
  const clean = row.payload.fixes?.length ? cleanStory(row.payload) : row.payload.text;
  const planted = plantErrors(clean, { seed: row.id * 7919 + row.served_count, bankTips });
  return { id: row.id, source: row.source, title, text: planted.text, fixes: planted.fixes, planted: true };
}

export async function nextPrompt(ctx = null) {
  refillIfLow('prompt', ctx).catch((e) => console.error('[content] refill prompt failed:', e.message));
  const fresh = await query(`SELECT count(*)::int AS n FROM content_pool WHERE kind = 'prompt' AND served_at IS NULL`);
  // כשכל הנושאים כבר הוצגו – לרוב מייצרים נושא חדש מתבנית
  if (fresh.rows[0].n === 0 && Math.random() < 0.6) {
    return { id: null, source: 'template', prompt: templatePrompt() };
  }
  const row = await takeFromPool('prompt');
  if (!row) return { id: null, source: 'template', prompt: templatePrompt() };
  return { id: row.id, source: row.source, prompt: typeof row.payload === 'string' ? row.payload : row.payload.prompt };
}

export async function refillIfLow(kind, ctx = null) {
  if (!ai.aiAvailable(ctx) || refilling.has(kind)) return;
  // שומרים תמיד כמה פריטים חדשים מה-AI שעוד לא הוצגו (הם מוגשים לפני האחרים)
  const { rows } = await query(
    `SELECT count(*)::int AS n FROM content_pool WHERE kind = $1 AND served_at IS NULL AND source = 'ai'`,
    [kind],
  );
  if (rows[0].n >= MIN_FRESH_AI) return;
  refilling.add(kind);
  try {
    const all = await query(`SELECT payload FROM content_pool WHERE kind = $1 ORDER BY id DESC LIMIT 80`, [kind]);
    let items = [];
    if (kind === 'story') {
      const titles = all.rows.map((r) => r.payload.title);
      const texts = new Set(all.rows.map((r) => r.payload.text));
      items = (await ai.generateStories({ count: 3, excludeTitles: titles }, ctx))
        .filter((s) => !titles.includes(s.title) && !texts.has(s.text));
    } else {
      const prev = all.rows.map((r) => (typeof r.payload === 'string' ? r.payload : r.payload.prompt));
      items = await ai.generatePrompts({ count: 8, exclude: prev }, ctx);
    }
    for (const payload of items) {
      await query(`INSERT INTO content_pool (kind, payload, source) VALUES ($1, $2, 'ai')`, [kind, JSON.stringify(payload)]);
    }
    console.log(`[content] pool ${kind}: +${items.length} from AI`);
  } finally {
    refilling.delete(kind);
  }
}

/**
 * תיקון (רץ בכל עלייה, זול – משפחה אחת = מאות שורות): טקסט שנשמר עם תווים זרים בתוך מילים עבריות
 * (ײ במקום יי, יוד עם חיריק כתו אחד, ניקוד, תווים בלתי נראים...).
 * ההשוואה נעשית בקוד (לא ב-regex של מסד הנתונים), כדי שתתנהג אותו דבר בכל מסד.
 */
export async function repairForeignChars() {
  const stats = { fixed: 0, removed: 0 };
  for (const table of ['mistakes', 'words']) await repairItems(table, stats);

  // היסטוריית הפסקאות (אזור ההורים) ומאגר הסיפורים/הנושאים שומרים עותק משלהם של הטקסט
  const paragraphs = await query(`SELECT id, corrected_text, mistakes, feedback FROM paragraphs`);
  for (const p of paragraphs.rows) {
    const next = {
      corrected_text: p.corrected_text == null ? null : cleanHebrewChars(p.corrected_text),
      mistakes: p.mistakes == null ? null : cleanJson(p.mistakes),
      feedback: p.feedback == null ? null : cleanHebrewChars(p.feedback),
    };
    const changed = next.corrected_text !== p.corrected_text || next.feedback !== p.feedback
      || (p.mistakes != null && next.mistakes !== JSON.stringify(p.mistakes));
    if (changed) {
      await query(`UPDATE paragraphs SET corrected_text = $1, mistakes = $2, feedback = $3 WHERE id = $4`,
        [next.corrected_text, next.mistakes, next.feedback, p.id]);
      stats.fixed++;
    }
    reportOddChars(`paragraph ${p.id}`, `${next.corrected_text || ''} ${next.mistakes || ''}`);
  }
  const pool = await query(`SELECT id, payload FROM content_pool`);
  for (const p of pool.rows) {
    const next = cleanJson(p.payload);
    if (next !== JSON.stringify(p.payload)) {
      await query(`UPDATE content_pool SET payload = $1 WHERE id = $2`, [next, p.id]);
      stats.fixed++;
    }
  }
  console.log(`[content] foreign-character check: ${stats.fixed} fixed, ${stats.removed} removed`);
}

async function repairItems(table, stats) {
  const { rows } = await query(`SELECT * FROM ${table}`);
  for (const row of rows) {
    if (/^[א-ת'"]+$/.test(row.word)) {
      // המילה תקינה – רק מנקים את המשפט והטיפ אם צריך
      const context = cleanHebrewChars(row.context);
      const tip = cleanHebrewChars(row.tip);
      if (context !== row.context || tip !== row.tip) {
        await query(`UPDATE ${table} SET context = $1, tip = $2 WHERE id = $3`, [context, tip, row.id]);
        stats.fixed++;
      }
      continue;
    }
    const word = cleanHebrewChars(row.word).replace(/[֑-ׇ]/g, '');
    let done = false;
    if (/^[א-ת'"]+$/.test(word) && isCorrect(word)) {
      const before = cleanHebrewChars(row.word.slice(0, row.missing_index)).replace(/[֑-ׇ]/g, '').length;
      const keepIndex = word[before] === row.word[row.missing_index];
      const shape = keepIndex ? { missingIndex: before, category: row.category, options: row.options } : guessItemShape(word);
      if (shape) {
        try {
          await query(
            `UPDATE ${table} SET word = $1, missing_index = $2, category = $3, options = $4, context = $5, tip = $6 WHERE id = $7`,
            [word, shape.missingIndex, shape.category, JSON.stringify(shape.options), cleanHebrewChars(row.context), cleanHebrewChars(row.tip), row.id],
          );
          stats.fixed++;
          done = true;
        } catch { /* המילה המתוקנת כבר קיימת – מוחקים את הכפולה */ }
      }
    }
    if (!done) {
      await query(`DELETE FROM ${table} WHERE id = $1`, [row.id]);
      stats.removed++;
      console.warn(`[content] removed ${table} word ${JSON.stringify(row.word)} (${codepoints(row.word)})`);
    }
  }
}

/** אם נשאר תו מוזר צמוד לאות עברית – כותבים ללוג בדיוק איזה, כדי שיהיה אפשר להוסיף טיפול */
const ODD = /(?<=[א-ת])[^\sא-ת'"׳״\-־.,!?:;()[\]{}…–—/\\0-9_]|[^\sא-ת'"׳״\-־.,!?:;()[\]{}…–—/\\0-9_](?=[א-ת])/gu;
function reportOddChars(where, text) {
  const odd = new Set();
  for (const m of String(text).matchAll(ODD)) odd.add(m[0]);
  if (odd.size) console.warn(`[content] ${where}: odd characters next to Hebrew letters: ${[...odd].map(codepoints).join(', ')}`);
}

function cleanJson(value) {
  const cleanStrings = (v) => {
    if (typeof v === 'string') return cleanHebrewChars(v);
    if (Array.isArray(v)) return v.map(cleanStrings);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanStrings(x)]));
    return v;
  };
  return JSON.stringify(cleanStrings(value));
}

const codepoints = (s) => [...String(s)].map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join(' ');
