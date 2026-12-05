// =============================================================================
// עולם המשחק: משימה יומית ורצף, מפת המפלצות, חנוכה, חנות וחיית כתיב,
// פרסים מההורים, אלבום קלפים, סבב בזק, הכתבה, מכונת השורשים, אתגר חבר,
// וסיכום שבועי להורים.
// כל מה שקשור לכוכבים (קנייה, פרס) נבדק ונעשה בשרת.
// =============================================================================
import { readFileSync, existsSync } from 'node:fs';
import { z } from 'zod';
import { query } from './db.js';
import { CATEGORIES, letterAt } from './categories.js';
import { isCorrect, normalizeWord, stripPrefix, checkText, cleanHebrewChars } from './spell.js';
import { pack } from './offline.js';
import { callStructured, aiAvailable } from './providers.js';
import { B_GAMES, B_GAME_LABELS, ttsWarm } from './beginners.js';

// ---------------------------------------------------------------------------
// ימים (לפי שעון ישראל)
// ---------------------------------------------------------------------------
const DAY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' });
export const israelDay = (d = new Date()) => DAY_FMT.format(d);
const dayToUtc = (day) => new Date(`${day}T12:00:00Z`);
const addDays = (day, n) => { const d = dayToUtc(day); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = (day) => dayToUtc(day).getUTCDay(); // 0 = ראשון
const weekStart = (day) => addDays(day, -weekday(day));
const dayNumber = (day) => Math.floor(dayToUtc(day).getTime() / 86400000);
const hashNum = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];
const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ---------------------------------------------------------------------------
// מצב הילד (meta) ופעילות
// ---------------------------------------------------------------------------
async function getChild(childId) {
  const { rows } = await query(`SELECT id, account_id, name, gender, avatar, stars, difficulty, meta FROM children WHERE id = $1`, [childId]);
  const c = rows[0];
  if (c) c.meta = c.meta && typeof c.meta === 'object' ? c.meta : {};
  return c;
}
const saveMeta = (childId, meta) => query(`UPDATE children SET meta = $1 WHERE id = $2`, [JSON.stringify(meta), childId]);
async function addStarsServer(childId, n) {
  const { rows } = await query(`UPDATE children SET stars = GREATEST(0, stars + $1) WHERE id = $2 RETURNING stars`, [n, childId]);
  return rows[0]?.stars ?? 0;
}
// מוריד כוכבים רק אם יש מספיק. מחזיר את היתרה, או null אם אין מספיק
async function spendStars(childId, n) {
  const { rows } = await query(`UPDATE children SET stars = stars - $1 WHERE id = $2 AND stars >= $1 RETURNING stars`, [n, childId]);
  return rows[0] ? rows[0].stars : null;
}

export async function recordActivity(childId, kind) {
  await query(`INSERT INTO activity (child_id, day, kind) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [childId, israelDay(), String(kind).slice(0, 20)]);
}

/** הימים שבהם הילד שיחק (פעילות + ניסיונות במשחק המילים), מיום מסוים */
async function playedDays(childId, fromDay) {
  const days = new Set();
  const act = await query(`SELECT DISTINCT day FROM activity WHERE child_id = $1 AND day >= $2`, [childId, fromDay]);
  act.rows.forEach((r) => days.add(r.day));
  const att = await query(`SELECT created_at FROM attempts WHERE child_id = $1 AND created_at > now() - interval '70 days'`, [childId]);
  att.rows.forEach((r) => { const d = israelDay(new Date(r.created_at)); if (d >= fromDay) days.add(d); });
  return days;
}

/** רצף ימים, עם "יום חופש" אחד בשבוע ששומר על הרצף */
function computeStreak(days, today) {
  const freezeDays = new Set();
  const usedWeeks = new Set();
  let streak = 0;
  let d = days.has(today) ? today : addDays(today, -1);
  for (let i = 0; i < 400; i++) {
    if (days.has(d)) { streak++; d = addDays(d, -1); continue; }
    const wk = weekStart(d);
    if (!usedWeeks.has(wk) && days.has(addDays(d, -1))) {
      usedWeeks.add(wk);
      freezeDays.add(d);
      d = addDays(d, -1);
      continue;
    }
    break;
  }
  return { streak, freezeDays };
}

// ---------------------------------------------------------------------------
// המשימה של היום
// ---------------------------------------------------------------------------
const TASKS = {
  corrections: 'סבב מ"התיקון שלי"',
  game: 'סבב מילים אחד',
  detective: 'סיפור בלש אחד',
  dictation: 'הכתבה קצרה',
  roots: 'מכונת השורשים',
  speed: 'סבב בזק',
  boss: 'קרב במפת המפלצות',
  writer: 'פסקה קצרה',
};
// מתחילים: 3 משחקים שמתחלפים כל יום (תמיד אחד של קריאה)
function beginnerMission(childId, day) {
  const h = hashNum(`b${childId}:${day}`);
  const sound = ['bubbles', 'niqqud', 'feed', 'first', 'catch', 'drums'];
  const word = ['train', 'picture', 'missing', 'build', 'monsters'];
  const read = ['silly', 'read'];
  return [`b-${sound[h % sound.length]}`, `b-${word[(h >>> 3) % word.length]}`, `b-${read[(h >>> 7) % read.length]}`];
}

function missionKinds(childId, day, hasMistakes) {
  const h = hashNum(`${childId}:${day}`);
  return [
    hasMistakes ? 'corrections' : 'game',
    ['detective', 'dictation', 'roots'][h % 3],
    ['speed', 'boss', 'writer'][(h >>> 3) % 3],
  ];
}

// ---------------------------------------------------------------------------
// מפת המפלצות
// ---------------------------------------------------------------------------
export const MAP_ORDER = ['tt', 'bv', 'ss', 'kh', 'qk', 'ahe'];
const BOSSES = {
  tt: { name: 'טַטַה-תַתַה', color: '#F59E0B' },
  bv: { name: 'בּוּבּוּ-וָוו', color: '#38BDF8' },
  ss: { name: 'סוּשִׂי-שׂוּסִי', color: '#2DD4BF' },
  kh: { name: 'החַכְחְכָן', color: '#4ADE80' },
  qk: { name: 'קוקי-כפכף', color: '#F472B6' },
  ahe: { name: 'אֶהע-הָע', color: '#A78BFA' },
  final: { name: 'שְׁגִיאוֹן הַגָּדוֹל', color: '#EF4444' },
};
const LETTERS_OF = (cat) => (cat === 'final' ? 'כל האותיות' : cat === 'ss' ? 'שׂ/ס' : CATEGORIES[cat].letters.join('/'));
// האיים לפי הסדר, ובסוף "טירת שגיאון" – הבוס האחרון עם המילים הכי קשות
function mapState(meta) {
  const done = new Set(meta.bosses || []);
  const current = MAP_ORDER.find((c) => !done.has(c)) || null;
  const islands = MAP_ORDER.map((cat) => ({
    cat, letters: LETTERS_OF(cat), ...BOSSES[cat],
    state: done.has(cat) ? 'done' : cat === current ? 'current' : 'locked',
  }));
  islands.push({
    cat: 'final', letters: LETTERS_OF('final'), ...BOSSES.final, castle: true,
    state: meta.finalWon ? 'done' : current ? 'locked' : 'current',
  });
  return islands;
}

// ---------------------------------------------------------------------------
// חנוכה
// ---------------------------------------------------------------------------
const HANUKKAH_START = { 2025: '2025-12-14', 2026: '2026-12-04', 2027: '2027-12-24', 2028: '2028-12-12', 2029: '2029-12-01', 2030: '2030-12-20' };
function hanukkahFor(today) {
  for (const start of Object.values(HANUKKAH_START)) {
    const end = addDays(start, 7);
    if (today >= start && today <= end) return { start, end, night: dayNumber(today) - dayNumber(start) + 1 };
  }
  return null;
}

// ---------------------------------------------------------------------------
// החנות וחיית הכתיב
// ---------------------------------------------------------------------------
export const SHOP = [
  // כובעים
  { id: 'hat-party', kind: 'hat', name: 'כובע מסיבה', icon: '🥳', price: 25 },
  { id: 'hat-cap', kind: 'hat', name: 'כובע מצחייה', icon: '🧢', price: 30 },
  { id: 'hat-beanie', kind: 'hat', name: 'כובע גרב', icon: '🧶', price: 35 },
  { id: 'hat-top', kind: 'hat', name: 'כובע צילינדר', icon: '🎩', price: 40 },
  { id: 'hat-flowers', kind: 'hat', name: 'זר פרחים', icon: '🌸', price: 40 },
  { id: 'hat-chef', kind: 'hat', name: 'כובע שף', icon: '🍳', price: 45 },
  { id: 'hat-cowboy', kind: 'hat', name: 'כובע בוקרים', icon: '🤠', price: 55 },
  { id: 'hat-headphones', kind: 'hat', name: 'אוזניות', icon: '🎧', price: 60 },
  { id: 'hat-pirate', kind: 'hat', name: 'כובע פיראטים', icon: '🏴', price: 65 },
  { id: 'hat-wizard', kind: 'hat', name: 'כובע קוסמים', icon: '🧙', price: 70 },
  { id: 'hat-unicorn', kind: 'hat', name: 'קרן של חד-קרן', icon: '🦄', price: 85 },
  { id: 'hat-viking', kind: 'hat', name: 'קסדת ויקינגים', icon: '⚔️', price: 90 },
  { id: 'hat-crown', kind: 'hat', name: 'כתר', icon: '👑', price: 120 },
  { id: 'hat-halo', kind: 'hat', name: 'הילה זוהרת', icon: '😇', price: 150 },
  // פנים
  { id: 'hat-glasses', kind: 'face', name: 'משקפי שמש', icon: '🕶️', price: 25 },
  { id: 'face-nerd', kind: 'face', name: 'משקפי חנון', icon: '🤓', price: 30 },
  { id: 'face-patch', kind: 'face', name: 'רטייה של פיראט', icon: '🏴', price: 35 },
  { id: 'face-3d', kind: 'face', name: 'משקפי תלת-ממד', icon: '🎬', price: 40 },
  { id: 'face-stars', kind: 'face', name: 'משקפי כוכבים', icon: '🤩', price: 45 },
  { id: 'face-monocle', kind: 'face', name: 'מונוקל', icon: '🧐', price: 50 },
  { id: 'face-mask', kind: 'face', name: 'מסכת גיבור-על', icon: '🦸', price: 60 },
  // צוואר
  { id: 'hat-bow', kind: 'neck', name: 'פפיון', icon: '🎀', price: 25 },
  { id: 'neck-bandana', kind: 'neck', name: 'בנדנה', icon: '🔶', price: 30 },
  { id: 'neck-bell', kind: 'neck', name: 'פעמון', icon: '🔔', price: 30 },
  { id: 'neck-scarf', kind: 'neck', name: 'צעיף', icon: '🧣', price: 35 },
  { id: 'neck-necklace', kind: 'neck', name: 'שרשרת פנינים', icon: '📿', price: 45 },
  { id: 'neck-cape', kind: 'neck', name: 'גלימת גיבור', icon: '🦸', price: 90 },
  { id: 'neck-medal', kind: 'neck', name: 'מדליית זהב', icon: '🏅', price: 100 },
  // צבע לדרקון
  { id: 'skin-sky', kind: 'skin', name: 'כחול שמיים', icon: '💙', price: 60 },
  { id: 'skin-pink', kind: 'skin', name: 'ורוד', icon: '💗', price: 60 },
  { id: 'skin-purple', kind: 'skin', name: 'סגול', icon: '💜', price: 60 },
  { id: 'skin-red', kind: 'skin', name: 'אדום אש', icon: '🔥', price: 120 },
  { id: 'skin-gold', kind: 'skin', name: 'זהב', icon: '💛', price: 200 },
  { id: 'skin-galaxy', kind: 'skin', name: 'גלקסיה', icon: '🌌', price: 250 },
  { id: 'skin-rainbow', kind: 'skin', name: 'קשת בענן', icon: '🌈', price: 300 },
  // רקעים
  { id: 'theme-space', kind: 'theme', name: 'חלל', icon: '🚀', price: 60 },
  { id: 'theme-ocean', kind: 'theme', name: 'אוקיינוס', icon: '🌊', price: 60 },
  { id: 'theme-candy', kind: 'theme', name: 'ממתקים', icon: '🍭', price: 60 },
  { id: 'theme-forest', kind: 'theme', name: 'יער', icon: '🌲', price: 60 },
  { id: 'theme-sunset', kind: 'theme', name: 'שקיעה', icon: '🌅', price: 70 },
  { id: 'theme-snow', kind: 'theme', name: 'שלג', icon: '❄️', price: 70 },
  { id: 'theme-night', kind: 'theme', name: 'מצב לילה', icon: '🌙', price: 80 },
  { id: 'theme-lava', kind: 'theme', name: 'הר געש', icon: '🌋', price: 90 },
  // צלילים
  { id: 'sound-bells', kind: 'sound', name: 'פעמונים', icon: '🔔', price: 40 },
  { id: 'sound-piano', kind: 'sound', name: 'פסנתר', icon: '🎹', price: 45 },
  { id: 'sound-8bit', kind: 'sound', name: '8-ביט', icon: '👾', price: 50 },
  { id: 'sound-arcade', kind: 'sound', name: 'מכונת משחקים', icon: '🕹️', price: 50 },
  { id: 'sound-drums', kind: 'sound', name: 'תופים', icon: '🥁', price: 55 },
  { id: 'sound-cartoon', kind: 'sound', name: 'סרט מצויר', icon: '🤪', price: 55 },
  { id: 'sound-robot', kind: 'sound', name: 'רובוט', icon: '🤖', price: 55 },
  { id: 'sound-laser', kind: 'sound', name: 'לייזר בחלל', icon: '🛸', price: 60 },
  { id: 'sound-magic', kind: 'sound', name: 'קסם', icon: '✨', price: 65 },
  // קונפטי
  { id: 'confetti-stars', kind: 'confetti', name: 'גשם כוכבים', icon: '⭐', price: 40 },
  { id: 'confetti-hearts', kind: 'confetti', name: 'לבבות', icon: '💖', price: 40 },
  { id: 'confetti-snow', kind: 'confetti', name: 'פתיתי שלג', icon: '❄️', price: 45 },
  { id: 'confetti-party', kind: 'confetti', name: 'מסיבה', icon: '🎉', price: 50 },
  { id: 'confetti-dino', kind: 'confetti', name: 'דרקונים', icon: '🐉', price: 60 },
  { id: 'confetti-gems', kind: 'confetti', name: 'יהלומים', icon: '💎', price: 80 },
];
export const EQUIP_KINDS = ['hat', 'face', 'neck', 'skin', 'theme', 'sound', 'confetti'];
// פריט שנשמר בעבר במשבצת לא נכונה (משקפיים ופפיון היו פעם "כובעים") עובר למשבצת שלו
function normalizeEquip(equip) {
  const out = {};
  for (const id of Object.values(equip || {})) {
    const item = SHOP.find((i) => i.id === id);
    if (item) out[item.kind] = id;
  }
  return out;
}
const PET_STAGES = [
  { at: 0, icon: '🥚', name: 'ביצה קסומה' },
  { at: 3, icon: '🐣', name: 'דרקון שבוקע' },
  { at: 8, icon: '🐲', name: 'דרקון תינוק' },
  { at: 15, icon: '🐲', name: 'דרקון צעיר' },
  { at: 25, icon: '🐉', name: 'דרקון ענק' },
]
const FEED_PRICE = 10;
function petState(meta, days, today) {
  const pet = meta.pet || { name: 'דרקי', feeds: 0 };
  let stage = 0;
  PET_STAGES.forEach((s, i) => { if (pet.feeds >= s.at) stage = i; });
  const next = PET_STAGES[stage + 1];
  const sleeping = ![today, addDays(today, -1), addDays(today, -2)].some((d) => days.has(d));
  return {
    name: pet.name, feeds: pet.feeds, stage: stage + 1, stages: PET_STAGES.length, icon: PET_STAGES[stage].icon,
    stageName: PET_STAGES[stage].name, nextAt: next ? next.at : null, prevAt: PET_STAGES[stage].at, sleeping, feedPrice: FEED_PRICE,
  };
}

// ---------------------------------------------------------------------------
// אלבום הקלפים
// ---------------------------------------------------------------------------
async function albumFor(childId, meta) {
  const att = await query(`SELECT word, category, created_at FROM attempts WHERE child_id = $1 AND correct = true`, [childId]);
  const byWord = new Map();
  for (const r of att.rows) {
    if (!CATEGORIES[r.category]) continue;
    const e = byWord.get(r.word) || { word: r.word, category: r.category, days: new Set() };
    e.days.add(israelDay(new Date(r.created_at)));
    byWord.set(r.word, e);
  }
  const mastered = await query(`SELECT word, category FROM mistakes WHERE child_id = $1 AND mastered = true`, [childId]);
  const gold = new Set(mastered.rows.map((r) => r.word));
  for (const r of mastered.rows) {
    if (!byWord.has(r.word) && CATEGORIES[r.category]) byWord.set(r.word, { word: r.word, category: r.category, days: new Set(['a', 'b']) });
  }
  const totals = await query(`SELECT category, count(*)::int AS n FROM words GROUP BY category`);
  const cats = Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, { total: 0, cards: [], almost: 0 }]));
  totals.rows.forEach((r) => { if (cats[r.category]) cats[r.category].total = r.n; });
  for (const e of byWord.values()) {
    const c = cats[e.category];
    if (e.days.size >= 2 || gold.has(e.word)) {
      c.cards.push({ word: e.word, rarity: gold.has(e.word) ? 'gold' : e.word.length >= 6 ? 'rare' : 'common' });
    } else {
      c.almost++;
    }
  }
  const order = { gold: 0, rare: 1, common: 2 };
  Object.values(cats).forEach((c) => {
    c.cards.sort((a, b) => order[a.rarity] - order[b.rarity] || a.word.localeCompare(b.word, 'he'));
    c.total = Math.max(c.total, c.cards.length + c.almost);
  });
  const specials = [
    ...(meta.bosses || []).map((cat) => ({ id: `boss-${cat}`, kind: 'boss', cat, name: BOSSES[cat]?.name, color: BOSSES[cat]?.color })),
    ...(meta.specials || []).map((id) => ({ id, kind: 'special', name: id.startsWith('dreidel') ? 'סביבון זהב' : id === 'crown' ? 'כתר אלוף הכתיב' : id })),
  ];
  const count = Object.values(cats).reduce((s, c) => s + c.cards.length, 0);
  return { categories: cats, specials, count };
}

// ---------------------------------------------------------------------------
// סבב בזק: מילה נכונה או מילה עם טעות אחת
// ---------------------------------------------------------------------------
const TO_FINAL = { 'כ': 'ך', 'מ': 'ם', 'נ': 'ן', 'פ': 'ף', 'צ': 'ץ' };
function corruptWord(item) {
  const options = Array.isArray(item.options) ? item.options : [];
  const i = item.missing_index;
  const actual = letterAt(item.word, i);
  const others = options.filter((o) => o !== actual);
  if (!others.length) return null;
  let ch = pickRandom(others);
  if (i === item.word.length - 1 && TO_FINAL[ch]) ch = TO_FINAL[ch];
  const wrong = item.word.slice(0, i) + ch + item.word.slice(i + 1);
  if (wrong === item.word || isCorrect(wrong)) return null; // טעות שהיא בעצם מילה אחרת – לא מתאימה
  return wrong;
}

// ---------------------------------------------------------------------------
// הכתבה
// ---------------------------------------------------------------------------
const NIQQUD = /[֑-ׇ]/g;
const tokenizeWords = (s) => cleanHebrewChars(String(s)).replace(NIQQUD, '').split(/\s+/)
  .map((w) => w.replace(/^[^א-ת0-9]+|[^א-ת0-9]+$/g, '')).filter(Boolean);
export const STORY_SENTENCES = (() => {
  const out = [];
  for (const s of pack.stories || []) {
    for (const sent of String(s.text || '').split(/(?<=[.!?])\s+/)) {
      const clean = sent.replace(/[\u{1F300}-\u{1FAFF}☀-➿]/gu, '').replace(/["״׳']/g, '').trim();
      const n = tokenizeWords(clean).length;
      if (n >= 4 && n <= 10 && !/[0-9]/.test(clean)) out.push(clean);
    }
  }
  return out;
})();

const DictationSchema = z.object({
  sentences: z.array(z.object({ text: z.string(), vocalized: z.string() })),
});

/** מיישר בין המילים שצריך היה לכתוב למה שהילד כתב (כמו השוואת טקסטים) */
function alignWords(expected, typed) {
  const n = expected.length; const m = typed.length;
  const eq = (a, b) => normalizeWord(a) === normalizeWord(b);
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 0; i <= n; i++) dp[i][0] = i;
  for (let j = 0; j <= m; j++) dp[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      dp[i][j] = Math.min(dp[i - 1][j - 1] + (eq(expected[i - 1], typed[j - 1]) ? 0 : 1), dp[i - 1][j] + 1, dp[i][j - 1] + 1);
    }
  }
  const out = [];
  let i = n; let j = m;
  while (i > 0) {
    if (j > 0 && dp[i][j] === dp[i - 1][j - 1] + (eq(expected[i - 1], typed[j - 1]) ? 0 : 1)) {
      out.unshift({ expected: expected[i - 1], typed: typed[j - 1], ok: eq(expected[i - 1], typed[j - 1]) });
      i--; j--;
    } else if (dp[i][j] === dp[i - 1][j] + 1) {
      out.unshift({ expected: expected[i - 1], typed: null, ok: false });
      i--;
    } else {
      j--;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// מכונת השורשים
// ---------------------------------------------------------------------------
const ROOTS = (() => {
  const p = new URL('./content-pack/roots.json', import.meta.url);
  try {
    if (!existsSync(p)) return [];
    return JSON.parse(readFileSync(p, 'utf8')).filter((r) => Array.isArray(r.root) && Array.isArray(r.words) && r.words.length >= 3);
  } catch (err) {
    console.error('[roots] could not load roots.json:', err.message);
    return [];
  }
})();
const TRICKY = { ahe: ['א', 'ע', 'ה'], kh: ['כ', 'ח'], qk: ['ק', 'כ'], bv: ['ב', 'ו'], tt: ['ת', 'ט'], ss: ['ש', 'ס'] };
const baseOf = (ch) => ({ 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' }[ch] || ch);
// האותיות של השורש מופיעות במילה לפי הסדר (ניחוש כשאין AI)
function hasRootLetters(word, root) {
  let k = 0;
  for (const ch of word) if (k < root.length && baseOf(ch) === baseOf(root[k])) k++;
  return k === root.length;
}
const RootSchema = z.object({ belongs: z.boolean(), explanation: z.string() });

// ---------------------------------------------------------------------------
// אתגר חבר
// ---------------------------------------------------------------------------
const CODE_WORDS = ['דרקון', 'נמר', 'ינשוף', 'דולפין', 'פנדה', 'שועל', 'קוף', 'אריה', 'צב', 'לוויתן', 'פיל', 'זברה', 'ג׳ירפה', 'תוכי', 'נשר'];
const codeKey = (s) => String(s || '').replace(/[^א-ת0-9]/g, '');
const REACTIONS = ['fire', 'laugh', 'crown', 'wow'];

// ---------------------------------------------------------------------------
// סיכום שבועי להורים
// ---------------------------------------------------------------------------
const TALK_IDEAS = {
  ahe: (he) => `"איך ${he ? 'אתה זוכר' : 'את זוכרת'} מתי כותבים א' ומתי ע'?" – אפשר לחפש יחד מילה מאותה משפחה (עזרה ← עוזר).`,
  kh: (he) => `"איך ${he ? 'אתה יודע' : 'את יודעת'} מתי כותבים כ' ומתי ח'?"`,
  qk: (he) => `"מה הטריק ${he ? 'שלך' : 'שלך'} להבדיל בין ק' ל-כ'?" – משפחת המילה עוזרת (קרא, קריאה, מקרא).`,
  bv: (he) => `"מתי כותבים ב' ומתי ו' באמצע מילה?" – ${he ? 'הוא יכול' : 'היא יכולה'} ללמד אתכם את הטריק.`,
  tt: (he) => `"איך זוכרים שטיול כתוב עם ט'?" – מטיילים, טיילת: כל המשפחה עם ט'.`,
  ss: (he) => `"איך ${he ? 'אתה יודע' : 'את יודעת'} מתי כותבים שׂ ומתי ס'?" – משפחת המילה עוזרת (שמחה, שמח, משמח).`,
};

// =============================================================================
// הנתיבים
// =============================================================================
export function registerGameRoutes(app, deps) {
  const { wrap, aiCtx, requireChild, requireParent, upsertMistake, saveParagraphMistake, findBankItem, getMistakes } = deps;

  // ---- רישום פעילות (מצב שהסתיים) ----
  const KINDS = new Set(['game', 'corrections', 'detective', 'writer', 'boss', 'speed', 'dictation', 'roots', 'challenge', ...B_GAMES.map((g) => `b-${g}`)]);
  app.post('/api/activity', requireChild, wrap(async (req, res) => {
    const kind = String(req.body?.kind || '');
    if (!KINDS.has(kind)) return res.status(400).json({ error: 'סוג פעילות לא מוכר' });
    await recordActivity(req.auth.child.id, kind);
    res.json({ ok: true });
  }));

  // ---- מסך הבית: משימה, שבוע, רצף, חנוכה, חיה ----
  app.get('/api/home', requireChild, wrap(async (req, res) => {
    const child = await getChild(req.auth.child.id);
    const meta = child.meta;
    const today = israelDay();
    const days = await playedDays(child.id, addDays(today, -70));
    const todayKinds = new Set((await query(`SELECT kind FROM activity WHERE child_id = $1 AND day = $2`, [child.id, today])).rows.map((r) => r.kind));
    const { rows: [mc] } = await query(`SELECT count(*)::int AS n FROM mistakes WHERE child_id = $1 AND mastered = false`, [child.id]);
    const beginner = meta.track === 'beginner';
    const fresh = beginner ? beginnerMission(child.id, today) : missionKinds(child.id, today, mc.n > 0);
    // משימה ששמורה מהמסלול השני (ההורה החליף מסלול) – בונים מחדש
    const saved = meta.mission?.day === today && meta.mission.kinds;
    const kinds = saved && saved.every((k) => k.startsWith('b-') === beginner) ? saved : fresh;
    if (meta.mission?.day !== today || meta.mission.kinds !== kinds) { meta.mission = { day: today, kinds }; await saveMeta(child.id, meta); }
    const tasks = kinds.map((k) => ({ kind: k, label: TASKS[k] || B_GAME_LABELS[k.slice(2)], done: todayKinds.has(k) || (k === 'game' && todayKinds.has('corrections')) }));
    const chest = (meta.chests || {})[today] || null;

    const { streak, freezeDays } = computeStreak(days, today);
    const ws = weekStart(today);
    const week = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(ws, i);
      let state = 'missed';
      if (days.has(d)) state = 'done';
      else if (freezeDays.has(d)) state = 'freeze';
      else if (d === today) state = 'today';
      else if (d > today) state = 'future';
      return { day: d, label: ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'][i], state, isToday: d === today };
    });

    let hanukkah = null;
    const h = hanukkahFor(today);
    if (h) {
      let candles = 0;
      for (let d = h.start; d <= h.end; d = addDays(d, 1)) if (days.has(d)) candles++;
      const idx = dayNumber(today);
      const special = `dreidel-${h.start.slice(0, 4)}`;
      if (candles >= 8 && !(meta.specials || []).includes(special)) {
        meta.specials = [...(meta.specials || []), special];
        await saveMeta(child.id, meta);
      }
      hanukkah = {
        night: h.night, candles, playedToday: days.has(today),
        dreidel: { letter: ['נ', 'ג', 'ה', 'ש'][idx % 4], cat: MAP_ORDER[idx % MAP_ORDER.length] },
        golden: (meta.specials || []).includes(special),
      };
    }

    res.json({
      stars: child.stars,
      mission: { tasks, done: tasks.filter((t) => t.done).length, total: tasks.length, chest, chestReady: !chest && tasks.every((t) => t.done) },
      week, streak, hanukkah,
      pet: petState(meta, days, today),
      equip: normalizeEquip(meta.equip),
      title: meta.title || null,
    });
  }));

  // ---- תיבת האוצר בסוף המשימה היומית ----
  app.post('/api/home/chest', requireChild, wrap(async (req, res) => {
    const child = await getChild(req.auth.child.id);
    const meta = child.meta;
    const today = israelDay();
    if ((meta.chests || {})[today]) return res.json({ reward: meta.chests[today], stars: child.stars });
    const todayKinds = new Set((await query(`SELECT kind FROM activity WHERE child_id = $1 AND day = $2`, [child.id, today])).rows.map((r) => r.kind));
    const kinds = meta.mission?.day === today ? meta.mission.kinds : [];
    const allDone = kinds.length && kinds.every((k) => todayKinds.has(k) || (k === 'game' && todayKinds.has('corrections')));
    if (!allDone) return res.status(400).json({ error: 'קודם מסיימים את כל המשימות של היום' });

    const owned = new Set(meta.owned || []);
    const cheap = SHOP.filter((i) => !owned.has(i.id) && i.price <= 60);
    let reward;
    let stars = child.stars;
    if (cheap.length && Math.random() < 0.35) {
      const item = pickRandom(cheap);
      meta.owned = [...owned, item.id];
      reward = { type: 'item', id: item.id, name: item.name, icon: item.icon };
    } else {
      const n = 10 + Math.floor(Math.random() * 11);
      stars = await addStarsServer(child.id, n);
      reward = { type: 'stars', amount: n };
    }
    meta.chests = { ...Object.fromEntries(Object.entries(meta.chests || {}).filter(([d]) => d >= addDays(today, -14))), [today]: reward };
    await saveMeta(child.id, meta);
    res.json({ reward, stars });
  }));

  // ---- מפת המפלצות ----
  app.get('/api/map', requireChild, wrap(async (req, res) => {
    const child = await getChild(req.auth.child.id);
    res.json({ islands: mapState(child.meta), title: child.meta.title || null });
  }));

  app.post('/api/boss/result', requireChild, wrap(async (req, res) => {
    const cat = req.body?.cat;
    const won = Boolean(req.body?.won);
    if (!BOSSES[cat]) return res.status(400).json({ error: 'אי לא מוכר' });
    const child = await getChild(req.auth.child.id);
    const meta = child.meta;
    const state = mapState(meta).find((i) => i.cat === cat).state;
    if (state === 'locked') return res.status(400).json({ error: 'האי הזה עוד נעול' });
    await recordActivity(child.id, 'boss');
    if (!won) return res.json({ won: false, stars: child.stars });
    const firstWin = state === 'current';
    const isFinal = cat === 'final';
    const prize = firstWin ? (isFinal ? 50 : 20) : (isFinal ? 10 : 5);
    if (firstWin) {
      if (isFinal) {
        meta.finalWon = true;
        meta.specials = [...new Set([...(meta.specials || []), 'crown'])];
      } else {
        meta.bosses = [...(meta.bosses || []), cat];
      }
      meta.title = cat;
      await saveMeta(child.id, meta);
    }
    const stars = await addStarsServer(child.id, prize);
    res.json({ won: true, firstWin, starsAdded: prize, stars, islands: mapState(meta) });
  }));

  // הבוס האחרון: המילים הכי קשות – הטעויות של הילד עצמו, ומילים ארוכות ומסובכות מכל הקבוצות
  app.get('/api/boss/final', requireChild, wrap(async (req, res) => {
    const child = await getChild(req.auth.child.id);
    const state = mapState(child.meta).find((i) => i.cat === 'final').state;
    if (state === 'locked') return res.status(400).json({ error: 'הטירה נפתחת אחרי שמנצחים את כל האיים' });
    const own = (await query(
      `SELECT word, category, missing_index, options, context, tip FROM mistakes
       WHERE child_id = $1 ORDER BY mastered ASC, times_failed DESC, updated_at DESC LIMIT 6`, [child.id])).rows;
    const hard = (await query(
      `SELECT word, category, missing_index, options, context, tip FROM words
       WHERE length(word) >= 6 ORDER BY random() LIMIT 30`)).rows;
    const seen = new Set();
    const items = [];
    for (const r of [...own, ...hard]) {
      if (items.length >= 13 || seen.has(r.word) || !CATEGORIES[r.category]) continue;
      seen.add(r.word);
      items.push({ word: r.word, category: r.category, missingIndex: r.missing_index, options: r.options, context: r.context, tip: r.tip });
    }
    res.json({ items: shuffle(items) });
  }));

  // ---- החנות ----
  app.get('/api/shop', requireChild, wrap(async (req, res) => {
    const child = await getChild(req.auth.child.id);
    const today = israelDay();
    const days = await playedDays(child.id, addDays(today, -3));
    res.json({ items: SHOP, owned: child.meta.owned || [], equip: normalizeEquip(child.meta.equip), stars: child.stars, pet: petState(child.meta, days, today) });
  }));

  app.post('/api/shop/buy', requireChild, wrap(async (req, res) => {
    const item = SHOP.find((i) => i.id === req.body?.id);
    if (!item) return res.status(400).json({ error: 'פריט לא מוכר' });
    const child = await getChild(req.auth.child.id);
    const meta = child.meta;
    if ((meta.owned || []).includes(item.id)) return res.status(400).json({ error: 'כבר יש לך את זה' });
    const stars = await spendStars(child.id, item.price);
    if (stars === null) return res.status(400).json({ error: `צריך ${item.price} כוכבים` });
    meta.owned = [...(meta.owned || []), item.id];
    meta.equip = { ...normalizeEquip(meta.equip), [item.kind]: item.id };
    await saveMeta(child.id, meta);
    res.json({ stars, owned: meta.owned, equip: meta.equip });
  }));

  app.post('/api/shop/equip', requireChild, wrap(async (req, res) => {
    const child = await getChild(req.auth.child.id);
    const meta = child.meta;
    const kind = EQUIP_KINDS.includes(req.body?.kind) ? req.body.kind : null;
    if (!kind) return res.status(400).json({ error: 'סוג לא מוכר' });
    const id = req.body?.id || null;
    if (id && !(meta.owned || []).includes(id)) return res.status(400).json({ error: 'הפריט לא שלך' });
    if (id && SHOP.find((i) => i.id === id)?.kind !== kind) return res.status(400).json({ error: 'הפריט לא מתאים למקום הזה' });
    meta.equip = { ...normalizeEquip(meta.equip), [kind]: id };
    await saveMeta(child.id, meta);
    res.json({ equip: meta.equip });
  }));

  app.post('/api/pet/feed', requireChild, wrap(async (req, res) => {
    const child = await getChild(req.auth.child.id);
    const stars = await spendStars(child.id, FEED_PRICE);
    if (stars === null) return res.status(400).json({ error: `צריך ${FEED_PRICE} כוכבים כדי להאכיל` });
    const meta = child.meta;
    const before = petState(meta, new Set([israelDay()]), israelDay()).stage;
    meta.pet = { name: meta.pet?.name || 'דרקי', feeds: (meta.pet?.feeds || 0) + 1 };
    await saveMeta(child.id, meta);
    const pet = petState(meta, new Set([israelDay()]), israelDay());
    res.json({ stars, pet, grew: pet.stage > before });
  }));

  app.post('/api/pet/name', requireChild, wrap(async (req, res) => {
    const name = cleanHebrewChars(String(req.body?.name || '')).trim().slice(0, 16);
    if (!name) return res.status(400).json({ error: 'צריך שם' });
    const child = await getChild(req.auth.child.id);
    child.meta.pet = { feeds: child.meta.pet?.feeds || 0, name };
    await saveMeta(child.id, child.meta);
    res.json({ name });
  }));

  // ---- פרסים מההורים (צד הילד) ----
  app.get('/api/rewards', requireChild, wrap(async (req, res) => {
    const items = (await query(`SELECT id, title, price FROM reward_items WHERE account_id = $1 ORDER BY price`, [req.auth.account.id])).rows;
    const requests = (await query(`SELECT id, title, price, status, created_at FROM reward_requests WHERE child_id = $1 ORDER BY created_at DESC LIMIT 10`, [req.auth.child.id])).rows;
    res.json({ items, requests });
  }));

  app.post('/api/rewards/:id/request', requireChild, wrap(async (req, res) => {
    const { rows: [item] } = await query(`SELECT * FROM reward_items WHERE id = $1 AND account_id = $2`, [parseInt(req.params.id, 10), req.auth.account.id]);
    if (!item) return res.status(404).json({ error: 'הפרס לא נמצא' });
    const { rows: pend } = await query(`SELECT 1 FROM reward_requests WHERE child_id = $1 AND item_id = $2 AND status = 'pending'`, [req.auth.child.id, item.id]);
    if (pend.length) return res.status(400).json({ error: 'כבר ביקשת את הפרס הזה – מחכים להורים' });
    const stars = await spendStars(req.auth.child.id, item.price);
    if (stars === null) return res.status(400).json({ error: `צריך ${item.price} כוכבים` });
    await query(`INSERT INTO reward_requests (child_id, item_id, title, price) VALUES ($1, $2, $3, $4)`, [req.auth.child.id, item.id, item.title, item.price]);
    res.json({ stars });
  }));

  // ---- פרסים מההורים (צד ההורה) ----
  app.get('/api/parents/rewards', requireParent, wrap(async (req, res) => {
    const acc = req.auth.account.id;
    const items = (await query(`SELECT id, title, price FROM reward_items WHERE account_id = $1 ORDER BY price`, [acc])).rows;
    const requests = (await query(
      `SELECT r.id, r.title, r.price, r.status, r.created_at, c.name AS child_name
       FROM reward_requests r JOIN children c ON c.id = r.child_id
       WHERE c.account_id = $1 ORDER BY (r.status = 'pending') DESC, r.created_at DESC LIMIT 30`, [acc])).rows;
    res.json({ items, requests });
  }));

  app.post('/api/parents/rewards', requireParent, wrap(async (req, res) => {
    const title = String(req.body?.title || '').trim().slice(0, 60);
    const price = Math.max(10, Math.min(5000, parseInt(req.body?.price, 10) || 0));
    if (!title) return res.status(400).json({ error: 'צריך שם לפרס' });
    await query(`INSERT INTO reward_items (account_id, title, price) VALUES ($1, $2, $3)`, [req.auth.account.id, title, price]);
    res.json({ ok: true });
  }));

  app.delete('/api/parents/rewards/:id', requireParent, wrap(async (req, res) => {
    await query(`DELETE FROM reward_items WHERE id = $1 AND account_id = $2`, [parseInt(req.params.id, 10), req.auth.account.id]);
    res.json({ ok: true });
  }));

  app.post('/api/parents/rewards/requests/:id', requireParent, wrap(async (req, res) => {
    const action = req.body?.action === 'approve' ? 'approved' : req.body?.action === 'decline' ? 'declined' : null;
    if (!action) return res.status(400).json({ error: 'פעולה לא מוכרת' });
    const { rows: [r] } = await query(
      `SELECT r.* FROM reward_requests r JOIN children c ON c.id = r.child_id
       WHERE r.id = $1 AND c.account_id = $2 AND r.status = 'pending'`, [parseInt(req.params.id, 10), req.auth.account.id]);
    if (!r) return res.status(404).json({ error: 'הבקשה לא נמצאה' });
    await query(`UPDATE reward_requests SET status = $1, decided_at = now() WHERE id = $2`, [action, r.id]);
    if (action === 'declined') await addStarsServer(r.child_id, r.price); // הכוכבים חוזרים לילד
    res.json({ ok: true });
  }));

  // ---- אלבום ----
  app.get('/api/album', requireChild, wrap(async (req, res) => {
    const child = await getChild(req.auth.child.id);
    res.json(await albumFor(child.id, child.meta));
  }));

  // ---- סבב בזק ----
  app.get('/api/speed/round', requireChild, wrap(async (req, res) => {
    const { rows } = await query(`SELECT word, category, missing_index, options FROM words ORDER BY random() LIMIT 90`);
    const items = [];
    for (const r of rows) {
      if (items.length >= 45) break;
      if (Math.random() < 0.5) {
        const wrong = corruptWord(r);
        if (wrong) { items.push({ shown: wrong, word: r.word, category: r.category, correct: false }); continue; }
      }
      items.push({ shown: r.word, word: r.word, category: r.category, correct: true });
    }
    const child = await getChild(req.auth.child.id);
    res.json({ items, best: child.meta.speedBest || 0, seconds: 60 });
  }));

  app.post('/api/speed/result', requireChild, wrap(async (req, res) => {
    const score = Math.max(0, Math.min(200, parseInt(req.body?.score, 10) || 0));
    const missed = (Array.isArray(req.body?.missed) ? req.body.missed : []).slice(0, 10).map(normalizeWord).filter(Boolean);
    const child = await getChild(req.auth.child.id);
    const meta = child.meta;
    const best = meta.speedBest || 0;
    const isRecord = score > best;
    if (isRecord) { meta.speedBest = score; await saveMeta(child.id, meta); }
    const starsAdded = Math.floor(score / 3) + (isRecord && best > 0 ? 5 : 0);
    const stars = starsAdded ? await addStarsServer(child.id, starsAdded) : child.stars;
    // מילים שהילד טעה בהן נכנסות לתרגול
    for (const w of missed) {
      const item = await findBankItem(w);
      if (item) await upsertMistake(child.id, item, 'speed');
    }
    await recordActivity(child.id, 'speed');
    res.json({ best: Math.max(best, score), isRecord, starsAdded, stars, mistakes: await getMistakes(child.id) });
  }));

  // ---- הכתבה ----
  app.get('/api/dictation', requireChild, wrap(async (req, res) => {
    const child = await getChild(req.auth.child.id);
    const ctx = aiCtx(req);
    const mistakeWords = (await query(`SELECT word FROM mistakes WHERE child_id = $1 AND mastered = false ORDER BY updated_at DESC LIMIT 6`, [child.id])).rows.map((r) => r.word);
    let sentences = [];
    let engine = 'offline';
    if (aiAvailable(ctx)) {
      try {
        const out = await callStructured({
          task: 'הכתבה',
          schema: DictationSchema,
          system: 'You write short Hebrew dictation sentences for Israeli kids aged 8-12. Spell perfectly (Hebrew Academy full spelling). Everyday vocabulary, fun topics, no names of real people.',
          content: `Write 6 different sentences, each 5-9 words long.${mistakeWords.length ? `\nUse these practice words (one per sentence, as is or with a prefix): ${mistakeWords.join(', ')}` : ''}
- "text": the sentence WITHOUT niqqud, with a final period.
- "vocalized": the exact same sentence WITH full niqqud (so a speech engine reads it correctly).`,
        }, ctx);
        sentences = out.sentences.map((s) => {
          const text = cleanHebrewChars(s.text.replace(NIQQUD, '')).trim();
          const spoken = s.vocalized && s.vocalized.replace(NIQQUD, '').replace(/\s+/g, ' ').trim() === text.replace(/\s+/g, ' ') ? s.vocalized : text;
          return { text, spoken };
        }).filter((s) => {
          const n = tokenizeWords(s.text).length;
          return n >= 3 && n <= 12 && checkText(s.text).length === 0; // כל מילה עברה את המילון
        });
        if (sentences.length >= 3) engine = 'ai';
        ttsWarm(sentences.map((x) => x.spoken)); // משפטי הכתבה חדשים – בקול של הילה
      } catch (err) {
        console.warn('[dictation] AI failed, using story sentences:', err.message);
      }
    }
    if (sentences.length < 3) {
      const withMistake = shuffle(STORY_SENTENCES.filter((s) => mistakeWords.some((w) => tokenizeWords(s).some((t) => stripPrefix(t) === w || t === w))));
      sentences = [...withMistake.slice(0, 2), ...shuffle(STORY_SENTENCES)].filter((s, i, a) => a.indexOf(s) === i).slice(0, 5).map((text) => ({ text, spoken: text }));
    }
    res.json({ sentences: sentences.slice(0, 5), engine });
  }));

  app.post('/api/dictation/check', requireChild, wrap(async (req, res) => {
    const text = String(req.body?.text || '').slice(0, 300);
    const typed = String(req.body?.typed || '').slice(0, 400);
    const expected = tokenizeWords(text);
    const got = tokenizeWords(typed);
    if (!expected.length) return res.status(400).json({ error: 'משפט חסר' });
    const words = alignWords(expected, got);
    let saved = 0;
    for (const w of words) {
      // נשמר לתרגול רק כשהילד כתב את המילה בכתיב שגוי (לא כשדילג על מילה או כתב מילה אחרת שקיימת)
      if (!w.ok && w.typed && isCorrect(w.expected) && !isCorrect(w.typed) && Math.abs(w.typed.length - w.expected.length) <= 2) {
        const row = await saveParagraphMistake(req.auth.child.id, text, { wrong: w.typed, correct: w.expected, tip: `בהכתבה כתבת "${w.typed}" – הכתיב הנכון הוא "${w.expected}"` });
        if (row?.inserted) saved++;
      }
    }
    const correct = words.filter((w) => w.ok).length;
    await recordActivity(req.auth.child.id, 'dictation');
    res.json({ words, correct, total: words.length, perfect: correct === words.length, saved, mistakes: await getMistakes(req.auth.child.id) });
  }));

  // ---- מכונת השורשים ----
  app.get('/api/roots/today', requireChild, wrap(async (req, res) => {
    if (!ROOTS.length) return res.status(503).json({ error: 'השורשים עוד לא מוכנים' });
    const offset = parseInt(req.query.next, 10) || 0;
    const root = ROOTS[(dayNumber(israelDay()) + req.auth.child.id * 7 + offset) % ROOTS.length];
    const letters = TRICKY[root.tricky] || [];
    const withTricky = root.words.filter((w) => [...w].some((ch) => letters.includes(baseOf(ch))));
    const target = pickRandom(withTricky.length ? withTricky : root.words);
    const idx = [...target].findIndex((ch) => letters.includes(baseOf(ch)));
    const hintPool = root.words.filter((w) => w !== target);
    res.json({
      id: root.id,
      root: root.root,
      tip: root.tip,
      goal: Math.min(5, root.words.length),
      sample: root.words.length,
      detective: idx >= 0 ? {
        display: `${target.slice(0, idx)}?${target.slice(idx + 1)}`,
        answer: baseOf(target[idx]),
        options: letters,
        word: target,
        hint: pickRandom(hintPool.length ? hintPool : root.words),
      } : null,
    });
  }));

  app.post('/api/roots/check', requireChild, wrap(async (req, res) => {
    const root = ROOTS.find((r) => r.id === req.body?.id);
    if (!root) return res.status(400).json({ error: 'שורש לא מוכר' });
    const word = normalizeWord(req.body?.word);
    if (!word) return res.status(400).json({ error: 'צריך מילה' });
    if (!isCorrect(word)) return res.json({ ok: false, reason: 'spelling', word });
    if (root.words.includes(word) || root.words.includes(stripPrefix(word))) return res.json({ ok: true, word, how: 'list' });
    const ctx = aiCtx(req);
    if (aiAvailable(ctx)) {
      try {
        const out = await callStructured({
          task: 'שורשים',
          schema: RootSchema,
          system: 'You are a Hebrew grammar teacher. Decide strictly whether a Hebrew word is derived from a given 3-letter root (same word family / שורש). Prefixes like ו, ה, ב, ל, מ, ש are allowed. "explanation": one short kid-friendly Hebrew sentence.',
          content: `Root: ${root.root.join('-')}\nWord: ${word}`,
        }, ctx);
        return res.json({ ok: out.belongs, word, how: 'ai', explanation: out.explanation.slice(0, 160), reason: out.belongs ? null : 'family' });
      } catch (err) {
        console.warn('[roots] AI check failed, using letters check:', err.message);
      }
    }
    const ok = hasRootLetters(word, root.root);
    res.json({ ok, word, how: 'letters', reason: ok ? null : 'family' });
  }));

  app.post('/api/roots/done', requireChild, wrap(async (req, res) => {
    const found = Math.max(0, Math.min(10, parseInt(req.body?.found, 10) || 0));
    const detective = Boolean(req.body?.detective);
    const starsAdded = found * 2 + (detective ? 2 : 0);
    const stars = starsAdded ? await addStarsServer(req.auth.child.id, starsAdded) : (await getChild(req.auth.child.id)).stars;
    await recordActivity(req.auth.child.id, 'roots');
    res.json({ starsAdded, stars });
  }));

  // ---- אתגר חבר ----
  app.post('/api/challenge', requireChild, wrap(async (req, res) => {
    const mode = req.body?.mode === 'hard' ? 'hard' : 'easy';
    const { rows } = await query(`SELECT word, category, missing_index, options, context, tip FROM words ORDER BY random() LIMIT 10`);
    const items = rows.map((r) => ({ word: r.word, category: r.category, missingIndex: r.missing_index, options: r.options, context: r.context, tip: r.tip }));
    let code = null;
    for (let i = 0; i < 30 && !code; i++) {
      const c = `${pickRandom(CODE_WORDS)}-${10 + Math.floor(Math.random() * 90)}`;
      const { rows: ex } = await query(`SELECT 1 FROM challenges WHERE code_key = $1`, [codeKey(c)]);
      if (!ex.length) code = c;
    }
    if (!code) return res.status(500).json({ error: 'לא הצלחנו ליצור קוד, נסו שוב' });
    await query(`INSERT INTO challenges (code, code_key, creator_child_id, mode, items) VALUES ($1, $2, $3, $4, $5)`,
      [code, codeKey(code), req.auth.child.id, mode, JSON.stringify(items)]);
    res.json({ code, mode, items });
  }));

  app.get('/api/challenge/:code', requireChild, wrap(async (req, res) => {
    const { rows: [ch] } = await query(
      `SELECT ch.*, c.name AS creator_name FROM challenges ch LEFT JOIN children c ON c.id = ch.creator_child_id WHERE ch.code_key = $1`,
      [codeKey(req.params.code)]);
    if (!ch) return res.status(404).json({ error: 'לא מצאנו אתגר עם הקוד הזה' });
    const { rows: mine } = await query(`SELECT score FROM challenge_results WHERE code = $1 AND child_id = $2`, [ch.code, req.auth.child.id]);
    res.json({ code: ch.code, mode: ch.mode, items: ch.items, creator: ch.creator_name, isMine: ch.creator_child_id === req.auth.child.id, played: mine.length > 0 });
  }));

  app.post('/api/challenge/:code/result', requireChild, wrap(async (req, res) => {
    const { rows: [ch] } = await query(`SELECT code, items FROM challenges WHERE code_key = $1`, [codeKey(req.params.code)]);
    if (!ch) return res.status(404).json({ error: 'האתגר לא נמצא' });
    const total = Array.isArray(ch.items) ? ch.items.length : 10;
    const score = Math.max(0, Math.min(total, parseInt(req.body?.score, 10) || 0));
    const ms = Math.max(0, Math.min(3600000, parseInt(req.body?.ms, 10) || 0));
    await query(`INSERT INTO challenge_results (code, child_id, score, total, ms) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (code, child_id) DO NOTHING`,
      [ch.code, req.auth.child.id, score, total, ms]);
    await recordActivity(req.auth.child.id, 'challenge');
    res.json({ ok: true });
  }));

  async function challengeResults(code) {
    const { rows } = await query(
      `SELECT r.child_id, c.name, r.score, r.total, r.ms, r.reactions FROM challenge_results r JOIN children c ON c.id = r.child_id
       WHERE r.code = $1 ORDER BY r.score DESC, r.ms ASC`, [code]);
    return rows.map((r) => ({ childId: r.child_id, name: r.name, score: r.score, total: r.total, ms: r.ms, reactions: r.reactions || [] }));
  }

  app.get('/api/challenges', requireChild, wrap(async (req, res) => {
    const me = req.auth.child.id;
    const { rows } = await query(
      `SELECT DISTINCT ch.code, ch.created_at, ch.creator_child_id, c.name AS creator_name FROM challenges ch
       LEFT JOIN children c ON c.id = ch.creator_child_id
       LEFT JOIN challenge_results r ON r.code = ch.code AND r.child_id = $1
       WHERE ch.creator_child_id = $1 OR r.child_id IS NOT NULL
       ORDER BY ch.created_at DESC LIMIT 8`, [me]);
    const list = [];
    for (const ch of rows) list.push({ code: ch.code, creator: ch.creator_name, isMine: ch.creator_child_id === me, results: await challengeResults(ch.code) });
    res.json({ me, challenges: list });
  }));

  app.post('/api/challenge/:code/react', requireChild, wrap(async (req, res) => {
    const reaction = REACTIONS.includes(req.body?.reaction) ? req.body.reaction : null;
    const to = parseInt(req.body?.to, 10);
    if (!reaction || !to || to === req.auth.child.id) return res.status(400).json({ error: 'תגובה לא תקינה' });
    const { rows: [ch] } = await query(`SELECT code FROM challenges WHERE code_key = $1`, [codeKey(req.params.code)]);
    if (!ch) return res.status(404).json({ error: 'האתגר לא נמצא' });
    const { rows: [mine] } = await query(`SELECT 1 FROM challenge_results WHERE code = $1 AND child_id = $2`, [ch.code, req.auth.child.id]);
    const { rows: [creator] } = await query(`SELECT 1 FROM challenges WHERE code = $1 AND creator_child_id = $2`, [ch.code, req.auth.child.id]);
    if (!mine && !creator) return res.status(403).json({ error: 'אפשר להגיב רק באתגר ששיחקת בו' });
    const { rows: [target] } = await query(`SELECT reactions FROM challenge_results WHERE code = $1 AND child_id = $2`, [ch.code, to]);
    if (!target) return res.status(404).json({ error: 'לא נמצא' });
    const reactions = (target.reactions || []).filter((r) => r.from !== req.auth.child.id);
    reactions.push({ from: req.auth.child.id, name: req.auth.child.name, reaction });
    await query(`UPDATE challenge_results SET reactions = $1 WHERE code = $2 AND child_id = $3`, [JSON.stringify(reactions.slice(-12)), ch.code, to]);
    res.json({ results: await challengeResults(ch.code) });
  }));

  // ---- סיכום שבועי להורים ----
  app.get('/api/parents/weekly', requireParent, wrap(async (req, res) => {
    const { rows: [child] } = await query(`SELECT id, name, gender, meta FROM children WHERE id = $1 AND account_id = $2`, [parseInt(req.query.child, 10), req.auth.account.id]);
    if (!child) return res.status(404).json({ error: 'ילד לא נמצא' });
    const today = israelDay();
    const from = addDays(today, -6);
    const prevFrom = addDays(today, -13);
    const days = await playedDays(child.id, from);
    const att = (await query(`SELECT word, category, correct, created_at FROM attempts WHERE child_id = $1 AND created_at > now() - interval '15 days'`, [child.id])).rows
      .map((r) => ({ ...r, day: israelDay(new Date(r.created_at)) }));
    const week = att.filter((a) => a.day >= from);
    const prev = att.filter((a) => a.day >= prevFrom && a.day < from);
    const acc = (list) => {
      const out = {};
      for (const a of list) { out[a.category] ||= { total: 0, correct: 0 }; out[a.category].total++; if (a.correct) out[a.category].correct++; }
      return out;
    };
    const thisAcc = acc(week);
    const prevAcc = acc(prev);
    const categories = Object.keys(CATEGORIES).map((cat) => {
      const t = thisAcc[cat]; const p = prevAcc[cat];
      return {
        cat, letters: CATEGORIES[cat].letters.join('/'),
        total: t?.total || 0, pct: t?.total ? Math.round((100 * t.correct) / t.total) : null,
        prevPct: p?.total >= 5 ? Math.round((100 * p.correct) / p.total) : null,
      };
    });
    const solid = categories.filter((c) => c.total >= 5);
    const improved = solid.filter((c) => c.prevPct !== null).sort((a, b) => (b.pct - b.prevPct) - (a.pct - a.prevPct))[0];
    const hardest = [...solid].sort((a, b) => a.pct - b.pct)[0];

    // מילים שנלמדו השבוע: הצלחה ביום שני ושונה בתוך השבוע, או מילה שיצאה מ"התיקון שלי"
    const allCorrect = (await query(`SELECT word, created_at FROM attempts WHERE child_id = $1 AND correct = true`, [child.id])).rows;
    const daysByWord = new Map();
    for (const r of allCorrect) {
      const d = israelDay(new Date(r.created_at));
      if (!daysByWord.has(r.word)) daysByWord.set(r.word, new Set());
      daysByWord.get(r.word).add(d);
    }
    const learned = new Set();
    for (const [w, ds] of daysByWord) {
      const sorted = [...ds].sort();
      if (sorted.length >= 2 && sorted[1] >= from) learned.add(w);
    }
    (await query(`SELECT word FROM mistakes WHERE child_id = $1 AND mastered = true AND updated_at > now() - interval '7 days'`, [child.id])).rows.forEach((r) => learned.add(r.word));

    const he = child.gender !== 'girl';
    const focus = improved && improved.pct > improved.prevPct ? improved : hardest;
    const goal = child.meta?.goal || null;
    res.json({
      child: { id: child.id, name: child.name, gender: child.gender },
      from, to: today,
      daysPracticed: [...days].filter((d) => d >= from).length,
      wordsPracticed: new Set(week.map((a) => a.word)).size,
      attempts: week.length,
      learned: [...learned].slice(0, 30),
      categories,
      improved: improved && improved.pct > improved.prevPct ? improved.cat : null,
      hardest: hardest ? hardest.cat : null,
      talk: focus ? TALK_IDEAS[focus.cat](he) : null,
      goal,
    });
  }));

  app.put('/api/parents/goal', requireParent, wrap(async (req, res) => {
    const { rows: [child] } = await query(`SELECT id, meta FROM children WHERE id = $1 AND account_id = $2`, [parseInt(req.body?.childId, 10), req.auth.account.id]);
    if (!child) return res.status(404).json({ error: 'ילד לא נמצא' });
    const meta = child.meta || {};
    const reward = String(req.body?.reward || '').trim().slice(0, 60);
    const daysGoal = Math.max(1, Math.min(7, parseInt(req.body?.days, 10) || 5));
    meta.goal = reward ? { days: daysGoal, reward } : null;
    await saveMeta(child.id, meta);
    res.json({ goal: meta.goal });
  }));
}
