// =============================================================================
// מנוע "בלי AI": כל מה שהמערכת יודעת לעשות לבד, בלי שום שירות חיצוני.
//  - שתילת שגיאות כתיב בסיפורים (כל פעם במילים אחרות)
//  - נושאי כתיבה מתבניות
//  - מילים חדשות למאגר מתוך רשימת המילים הנפוצות + המילון
//  - בדיקת פסקה: מילון + רשימת מילים נפוצות + כללים לזוגות מבלבלים
// =============================================================================
import { readFileSync, existsSync } from 'node:fs';
import { isCorrect, normalizeWord, stripPrefix, suggest } from './spell.js';
import { CATEGORIES, letterAt } from './categories.js';

const packDir = new URL('./content-pack/', import.meta.url);
function loadPackFile(name, fallback) {
  const p = new URL(name, packDir);
  if (!existsSync(p)) return fallback;
  const raw = readFileSync(p, 'utf8');
  return name.endsWith('.json') ? JSON.parse(raw) : raw;
}

export const pack = {
  stories: loadPackFile('stories.json', []),
  prompts: loadPackFile('prompts.json', []),
  words: loadPackFile('words.json', {}),
  confusions: loadPackFile('confusions.json', {}),
  common: String(loadPackFile('common-words.txt', '')).split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
};


// -----------------------------------------------------------------------------
// מילים נפוצות (לזיהוי "מילה נדירה שכנראה נכתבה בטעות")
// -----------------------------------------------------------------------------
const COMMON = new Set();
const corpusSentences = [];

export function registerCommon(words) {
  for (const w of words) {
    const n = normalizeWord(w);
    if (!n) continue;
    COMMON.add(n);
  }
}

export function registerCorpus(texts) {
  for (const t of texts) {
    const sentences = String(t).split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 10 && s.length < 120);
    corpusSentences.push(...sentences);
    registerCommon(tokenize(t).map((tok) => stripPrefix(tok.word)));
  }
}

export function isCommon(word) {
  const w = normalizeWord(word);
  return COMMON.has(w) || COMMON.has(stripPrefix(w));
}

registerCommon(pack.common);
registerCorpus(pack.stories.map((s) => s.text));
registerCorpus(pack.prompts);
registerCommon(Object.values(pack.words).flat().map((w) => w.word));

// -----------------------------------------------------------------------------
// כלים
// -----------------------------------------------------------------------------
export function rng(seed = Date.now()) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (arr, r) => arr[Math.floor(r() * arr.length)];
function shuffle(arr, r) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** מפרק טקסט לטוקנים עם מיקום, שומר פיסוק */
export function tokenize(text) {
  const out = [];
  const re = /[א-ת][א-ת'"׳״]*[א-ת]|[א-ת]/g;
  let m;
  while ((m = re.exec(text))) out.push({ word: m[0], start: m.index, end: m.index + m[0].length });
  return out;
}

const FINAL = { 'כ': 'ך', 'מ': 'ם', 'נ': 'ן', 'פ': 'ף', 'צ': 'ץ' };
const UNFINAL = Object.fromEntries(Object.entries(FINAL).map(([a, b]) => [b, a]));
function fixFinals(w) {
  const chars = w.split('').map((c, i) => (i < w.length - 1 && UNFINAL[c] ? UNFINAL[c] : c));
  const last = chars.length - 1;
  if (FINAL[chars[last]]) chars[last] = FINAL[chars[last]];
  return chars.join('');
}

// -----------------------------------------------------------------------------
// 1. שתילת שגיאות בסיפור
// -----------------------------------------------------------------------------
// אילו החלפות ילדים עושים באמת (אות נכונה -> מה שכותבים בטעות)
function plantOptions(base, i) {
  const ch = base[i];
  const isFirst = i === 0;
  const isLast = i === base.length - 1;
  switch (ch) {
    case 'א': return ['ע', 'ה'];
    case 'ע': return ['א'];
    case 'ה': return isFirst ? ['א', 'ע'] : [];
    case 'כ': return ['ק', 'ח'];
    case 'ך': return ['ח'];
    case 'ק': return ['כ'];
    case 'ח': return isLast ? ['ך'] : ['כ'];
    case 'ב': return isFirst ? [] : ['ו', 'וו'];
    case 'ו': return isFirst && base[1] !== 'ו' ? ['ב'] : [];
    case 'ת': return ['ט'];
    case 'ט': return ['ת'];
    default: return [];
  }
}

const LETTER_NAME = (ch) => `${UNFINAL[ch] || ch}'`;

function corruptWord(token, r, bankTips) {
  const w = token;
  if (w.length < 3 || /['"׳״]/.test(w) || !isCorrect(w)) return null;
  const base = stripPrefix(w);
  if (!w.endsWith(base) || base.length < 3) return null;
  const prefix = w.slice(0, w.length - base.length);
  const options = [];
  for (let i = 0; i < base.length; i++) {
    for (const alt of plantOptions(base, i)) {
      // "וו" באמצע מילה -> ב'  (אוויר -> אביר)
      let mutated;
      if (base[i] === 'ו' && base[i + 1] === 'ו') continue;
      mutated = fixFinals(base.slice(0, i) + alt + base.slice(i + 1));
      options.push({ mutated, i, alt });
    }
    if (base[i] === 'ו' && base[i + 1] === 'ו' && i > 0) {
      options.push({ mutated: fixFinals(base.slice(0, i) + 'ב' + base.slice(i + 2)), i, alt: 'ב' });
    }
  }
  for (const o of shuffle(options, r)) {
    const wrong = prefix + o.mutated;
    if (wrong === w || isCorrect(wrong)) continue; // השגיאה חייבת להיות חד-משמעית
    const right = letterAt(base, o.i);
    const tip = bankTips.get(base)
      || `ב"${base}" כותבים ${LETTER_NAME(base[o.i])} ולא ${LETTER_NAME(o.alt[0])}!`;
    return { wrong, correct: w, tip, letter: right };
  }
  return null;
}

/**
 * מקבל טקסט נקי ומחזיר אותו עם 3–4 שגיאות שתולות.
 * מעדיף מילים נפוצות (שהילד מכיר), כל מילה פעם אחת לכל היותר.
 */
export function plantErrors(cleanText, { seed, count, bankTips = new Map() } = {}) {
  const r = rng(seed ?? Date.now());
  const want = count ?? (r() < 0.5 ? 3 : 4);
  const tokens = tokenize(cleanText);
  const counts = new Map();
  tokens.forEach((t) => counts.set(t.word, (counts.get(t.word) || 0) + 1));
  const candidates = shuffle(tokens, r)
    .filter((t) => counts.get(t.word) === 1)
    .sort((a, b) => Number(isCommon(b.word)) - Number(isCommon(a.word)));

  const fixes = [];
  const used = new Set();
  const replacements = [];
  for (const t of candidates) {
    if (fixes.length >= want) break;
    // לא שתי שגיאות צמודות
    if (replacements.some((x) => Math.abs(x.idx - tokens.indexOf(t)) <= 1)) continue;
    const c = corruptWord(t.word, r, bankTips);
    if (!c || used.has(c.wrong)) continue;
    used.add(c.wrong);
    fixes.push({ wrong: c.wrong, correct: c.correct, tip: c.tip });
    replacements.push({ ...t, idx: tokens.indexOf(t), wrong: c.wrong });
  }
  let text = cleanText;
  for (const rep of replacements.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, rep.start) + rep.wrong + text.slice(rep.end);
  }
  return { text, fixes };
}

/** מסיפור עם שגיאות + רשימת תיקונים -> טקסט נקי */
export function cleanStory(story) {
  let text = story.text;
  for (const f of story.fixes || []) {
    text = text.replace(new RegExp(`(^|[^\\u05D0-\\u05EA])${f.wrong}(?=$|[^\\u05D0-\\u05EA])`), `$1${f.correct}`);
  }
  return text;
}

// -----------------------------------------------------------------------------
// 2. נושאי כתיבה מתבניות
// -----------------------------------------------------------------------------
const CHARACTERS = [
  { t: 'דרקון קטן', g: 'm', e: '🐉' }, { t: 'רובוט שמח', g: 'm', e: '🤖' }, { t: 'חתולה סקרנית', g: 'f', e: '🐱' },
  { t: 'כלב שובב', g: 'm', e: '🐕' }, { t: 'אסטרונאוטית אמיצה', g: 'f', e: '👩‍🚀' }, { t: 'קוסם מבולבל', g: 'm', e: '🎩' },
  { t: 'ינשוף חכם', g: 'm', e: '🦉' }, { t: 'צב זקן', g: 'm', e: '🐢' }, { t: 'שחקנית כדורגל', g: 'f', e: '⚽' },
  { t: 'פינגווין', g: 'm', e: '🐧' }, { t: 'דינוזאור ענק', g: 'm', e: '🦖' }, { t: 'פיה קטנה', g: 'f', e: '🧚' },
  { t: 'שוער מהקבוצה', g: 'm', e: '🧤' }, { t: 'מדענית צעירה', g: 'f', e: '🔬' }, { t: 'ארנב מהיר', g: 'm', e: '🐇' },
  { t: 'שודד ים', g: 'm', e: '🏴‍☠️' }, { t: 'גיבורת על', g: 'f', e: '🦸‍♀️' }, { t: 'חייזר ירוק', g: 'm', e: '👽' },
  { t: 'דוב חמוד', g: 'm', e: '🐻' }, { t: 'מורה חדשה', g: 'f', e: '👩‍🏫' }, { t: 'תוכי מדבר', g: 'm', e: '🦜' },
  { t: 'ילד מהכיתה', g: 'm', e: '🧒' }, { t: 'ילדה מהשכונה', g: 'f', e: '👧' }, { t: 'שף מפורסם', g: 'm', e: '👨‍🍳' },
];
const ACTIONS = [
  ['מצא', 'מצאה'], ['גילה', 'גילתה'], ['קיבל', 'קיבלה'], ['בנה', 'בנתה'], ['איבד', 'איבדה'], ['המציא', 'המציאה'],
];
const OBJECTS = [
  'מפה עתיקה', 'ביצה זוהרת', 'מפתח זהב', 'כדור קסום', 'מכונת זמן', 'קופסה נעולה', 'משקפיים מיוחדים',
  'מטרייה מעופפת', 'ספר שמדבר', 'נעליים שרצות לבד', 'עיפרון קסום', 'טלפון מהעתיד', 'זרע של עץ ענק',
  'מכתב סודי', 'כובע שעושה משאלות', 'אופניים עם כנפיים', 'מצלמה שמצלמת חלומות', 'שעון שעוצר את הזמן',
];
const PLACES = [
  'בחצר בית הספר', 'על הירח', 'בתחתית הים', 'בספרייה', 'בחוף הים', 'ביער הגדול', 'במגרש הכדורגל',
  'בגן החיות', 'על הגג', 'במטבח של סבתא', 'במערה חשוכה', 'בתוך משחק מחשב', 'בפארק השכונתי', 'בתחנת חלל',
  'במדבר', 'בשלג על ההר', 'בקרקס', 'בארמון',
];
const QUESTIONS_M = ['מה קרה אחר כך?', 'איך הסיפור נגמר?', 'מי עזר לו, ואיך?', 'איזו הרפתקה התחילה?', 'מה הוא עשה עם זה?', 'מה הייתה ההפתעה הגדולה?'];
const QUESTIONS_F = ['מה קרה אחר כך?', 'איך הסיפור נגמר?', 'מי עזר לה, ואיך?', 'איזו הרפתקה התחילה?', 'מה היא עשתה עם זה?', 'מה הייתה ההפתעה הגדולה?'];
const OPINIONS = [
  ['🤔', 'מה עדיף לדעתך:', [['לעוף', 'להיות בלתי נראה'], ['ים', 'בריכה'], ['קיץ', 'חורף'], ['כלב', 'חתול'], ['ספר', 'סרט'], ['לגור בחלל', 'לגור מתחת למים'], ['לדבר עם חיות', 'לדבר בכל השפות']]],
];

export function templatePrompt(seed) {
  const r = rng(seed ?? Date.now());
  if (r() < 0.2) {
    const [emoji, lead, pairs] = OPINIONS[0];
    const [a, b] = pick(pairs, r);
    return `${emoji} ${lead} ${a} או ${b}? כתוב למה, עם שתי סיבות טובות.`;
  }
  const c = pick(CHARACTERS, r);
  const verb = pick(ACTIONS, r)[c.g === 'f' ? 1 : 0];
  const q = pick(c.g === 'f' ? QUESTIONS_F : QUESTIONS_M, r);
  return `${c.e} ${c.t} ${verb} ${pick(OBJECTS, r)} ${pick(PLACES, r)}. ${q}`;
}

// -----------------------------------------------------------------------------
// 3. מילים חדשות למאגר בלי AI
// -----------------------------------------------------------------------------
/** האם בחירת אות אחרת מהקבוצה במיקום i יוצרת מילה תקינה אחרת? (אז השאלה דו-משמעית) */
function isAmbiguous(word, i, letters) {
  const right = letterAt(word, i);
  return letters.some((l) => l !== right && isCorrect(fixFinals(word.slice(0, i) + l + word.slice(i + 1))));
}

// בקבוצת שׂ/ס בלי ניקוד אי אפשר לדעת אם ש היא שׂ או שׁ – לכן מחפשים רק ס
const targetLetters = (category) => (category === 'ss' ? ['ס'] : CATEGORIES[category].letters);

export function bestMissingIndex(word, category) {
  const letters = CATEGORIES[category].letters;
  const targets = targetLetters(category);
  const positions = [];
  for (let i = 0; i < word.length; i++) if (targets.includes(letterAt(word, i))) positions.push(i);
  return positions.find((i) => !isAmbiguous(word, i, letters)) ?? null;
}

function findContext(word) {
  const re = new RegExp(`(^|[^\\u05D0-\\u05EA])([ובהכלמש]{0,3})${word}(?=$|[^\\u05D0-\\u05EA])`);
  const candidates = corpusSentences.filter((s) => re.test(s));
  if (!candidates.length) return null;
  const s = candidates[Math.floor(Math.random() * candidates.length)];
  return s.replace(re, (_m, pre, prefix) => `${pre}${prefix}___`);
}

/** פריט תרגול למילה שההורה הוסיף, בלי AI: האות הכי "מסוכנת" + משפט מהמאגר אם יש */
export function offlineItem(word, shape) {
  const idx = bestMissingIndex(word, shape.category);
  return {
    word,
    category: shape.category,
    missingIndex: idx ?? shape.missingIndex,
    options: CATEGORIES[shape.category]?.letters || shape.options,
    context: findContext(word) || '📓 מילה מהמחברת – איך כותבים נכון? ___',
    tip: `צלם בעיניים את המילה "${word}" ושים לב לאותיות שלה!`,
  };
}

export function autoWords(category, count, exclude) {
  const ex = new Set(exclude);
  const letters = CATEGORIES[category].letters;
  const pool = shuffle([...COMMON], rng())
    .filter((w) => w.length >= 3 && w.length <= 8 && !ex.has(w) && /^[א-ת]+$/.test(w))
    .filter((w) => stripPrefix(w) === w && isCorrect(w))
    .filter((w) => w.split('').some((ch, i) => targetLetters(category).includes(letterAt(w, i))));
  const out = [];
  for (const word of pool) {
    if (out.length >= count) break;
    const idx = bestMissingIndex(word, category);
    if (idx === null) continue;
    const ctx = findContext(word);
    const letter = LETTER_NAME(word[idx]);
    out.push({
      word,
      category,
      missingIndex: idx,
      options: letters,
      context: ctx || `✨ מילה חדשה לאוסף: ___`,
      tip: `ב"${word}" כותבים ${letter} – צלם את המילה בעיניים!`,
    });
  }
  return out;
}

// -----------------------------------------------------------------------------
// 4. בדיקת פסקה בלי AI
// -----------------------------------------------------------------------------
const COMPANIONS = new Set(['אבא', 'אמא', 'ההורים', 'הורים', 'חברים', 'החברים', 'חבר', 'החבר', 'חברה', 'החברה', 'המשפחה',
  'משפחה', 'הכלב', 'הכלבה', 'אחי', 'אחותי', 'סבא', 'סבתא', 'כולם', 'המורה', 'הכיתה', 'הילדים', 'ילדים', 'אחיי',
  'חבריי', 'חברותיי', 'החתול', 'הקבוצה', 'השכנים', 'אבי', 'אמי', 'הדוד', 'הדודה', 'בני', 'עצמי']);

function sentenceStartIndexes(text, tokens) {
  const starts = new Set([0]);
  tokens.forEach((t, i) => {
    if (i === 0) return;
    const between = text.slice(tokens[i - 1].end, t.start);
    if (/[.!?\n]/.test(between)) starts.add(i);
  });
  return starts;
}

const looksFuture = (w) => /^[יתנא]/.test(w) && w.length >= 3 && isCorrect(w);

function homophoneHints(text, tokens) {
  const hints = [];
  const starts = sentenceStartIndexes(text, tokens);
  tokens.forEach((t, i) => {
    const next = tokens[i + 1]?.word;
    const prev = tokens[i - 1]?.word;
    if (t.word === 'אם' && next && (COMPANIONS.has(next) || prev === 'ביחד' || prev === 'יחד')) {
      hints.push({ wrong: 'אם', correct: 'עם', tip: 'כשמתכוונים ל"ביחד" (עם חברים) כותבים ע\'. "אם" זה תנאי – אם ירד גשם...' });
    }
    if (t.word === 'עם' && starts.has(i) && next && (looksFuture(next) || ['יש', 'אין', 'לא', 'כבר', 'רק'].includes(next))) {
      hints.push({ wrong: 'עם', correct: 'אם', tip: 'מילת תנאי ("במקרה ש...") נכתבת עם א\': אם ירד גשם, נישאר בבית.' });
    }
    if (t.word === 'קרה' && next && ['ספר', 'סיפור', 'את', 'בספר', 'לי', 'לנו', 'בשם', 'בקול'].includes(next)) {
      hints.push({ wrong: 'קרה', correct: 'קרא', tip: 'קריאה של ספר נכתבת עם א\': קרא, קורא, קריאה.' });
    }
    if (t.word === 'קרא' && prev && ['מה', 'זה', 'פתאום', 'ואז'].includes(prev) && (!next || /[?.!]/.test(text.slice(t.end, t.end + 2)))) {
      hints.push({ wrong: 'קרא', correct: 'קרה', tip: 'כשמשהו מתרחש ("מה קרה?") כותבים ה\' בסוף.' });
    }
    if (t.word === 'עור' && next && ['השמש', 'הירח', 'בחדר', 'חזק', 'נדלק', 'כבה'].includes(next)) {
      hints.push({ wrong: 'עור', correct: 'אור', tip: 'אור שמאיר כותבים עם א\'. עור (ע\') הוא העור של הגוף.' });
    }
  });
  return hints;
}

const ENCOURAGE_CLEAN = {
  girl: ['פסקה מעולה, בלי שגיאות כתיב! 🌟', 'וואו, כתבת בלי אף טעות! 🏆', 'כל המילים כתובות נכון – אלופה! ⭐'],
  boy: ['פסקה מעולה, בלי שגיאות כתיב! 🌟', 'וואו, כתבת בלי אף טעות! 🏆', 'כל המילים כתובות נכון – אלוף! ⭐'],
};
const ENCOURAGE_FIX = {
  girl: ['כתבת פסקה יפה! בואי נתקן כמה מילים קטנות:', 'רעיון מגניב! נשארו רק כמה תיקונים קטנים:', 'כמעט מושלם! בואי נסתכל על המילים האלה:'],
  boy: ['כתבת פסקה יפה! בוא נתקן כמה מילים קטנות:', 'רעיון מגניב! נשארו רק כמה תיקונים קטנים:', 'כמעט מושלם! בוא נסתכל על המילים האלה:'],
};

// רק החלפת אות באות שנשמעת אותו דבר (בלי הוספה/מחיקה – כדי לא לסמן נטיות תקינות כמו "הלכתי")
const SOUND_ALIKE = {
  'א': ['ע', 'ה'], 'ע': ['א', 'ה'], 'ה': ['א', 'ע'],
  'כ': ['ק', 'ח'], 'ק': ['כ'], 'ח': ['כ'], 'ך': ['ח'],
  'ב': ['ו'], 'ו': ['ב'], 'ת': ['ט'], 'ט': ['ת'],
};
function swapVariants(w) {
  const out = new Set();
  for (let i = 0; i < w.length; i++) {
    for (const alt of SOUND_ALIKE[w[i]] || []) {
      const v = fixFinals(w.slice(0, i) + alt + w.slice(i + 1));
      if (v !== w && isCorrect(v)) out.add(v);
    }
  }
  return [...out];
}

function prefixOf(w) {
  const base = stripPrefix(w);
  return w.endsWith(base) ? w.slice(0, w.length - base.length) : '';
}

/** האם candidate = wrong + ו'/י' אחת שנוספה (תיקון כתיב חסר) */
function isMissingVowelLetter(wrong, candidate) {
  if (candidate.length !== wrong.length + 1) return false;
  for (let i = 0; i < candidate.length; i++) {
    if (candidate[i] !== wrong[i]) {
      return (candidate[i] === 'י' || candidate[i] === 'ו') && candidate.slice(i + 1) === wrong.slice(i);
    }
  }
  return false;
}

function letterDiffTip(wrong, correct) {
  if (wrong.length === correct.length) {
    for (let i = 0; i < correct.length; i++) {
      if (wrong[i] !== correct[i]) return `ב"${correct}" כותבים ${LETTER_NAME(correct[i])} ולא ${LETTER_NAME(wrong[i])}.`;
    }
  }
  return `כתבת "${wrong}" – הכתיב הנכון הוא "${correct}".`;
}

/**
 * בדיקת פסקה בלי AI.
 * mistakes  = שגיאות ודאיות (המילה לא קיימת במילון ויש תיקון סביר) – נשמרות ל"תיקון שלי"
 * suggestions = "כדאי לבדוק" (מילה קיימת אבל כנראה לא זו שהתכוונת אליה) – הילד מחליט
 */
export function offlineCheckParagraph(text, { bankTips = new Map(), gender = 'boy' } = {}) {
  const tokens = tokenize(text);
  const mistakes = [];
  const suggestions = [];
  const seen = new Set();

  for (const t of tokens) {
    const w = normalizeWord(t.word);
    if (!w || seen.has(w) || w.replace(/['"׳״]/g, '').length < 2) continue;
    seen.add(w);
    if (!isCorrect(w)) {
      const sugg = suggest(w, 8);
      // דירוג: קודם השלמת ו/י חסרה (כתיב מלא: היתה -> הייתה), אחר כך מילים נפוצות
      const score = (s) => (isCommon(s) ? 0 : 2) + (isMissingVowelLetter(w, s) ? 0 : 1);
      const ranked = [...sugg].sort((a, b) => score(a) - score(b));
      if (ranked.length && (isCommon(ranked[0]) || ranked.length === 1)) {
        const correct = ranked[0];
        const base = stripPrefix(correct);
        mistakes.push({ wrong: w, correct, baseWord: base, tip: bankTips.get(base) || letterDiffTip(w, correct), verifiedBy: 'dictionary' });
      } else {
        suggestions.push({ wrong: w, correct: ranked[0] || null, options: ranked.slice(0, 3), reason: 'unknown', tip: ranked.length ? 'המילה לא מוכרת למילון. אולי התכוונת לאחת מאלה?' : 'המילה לא מוכרת למילון – אם זה שם, הכול בסדר!' });
      }
      continue;
    }
    // מילה תקינה – אבל אולי לא זו שהתכוונו אליה
    const base = stripPrefix(w);
    const prefix = w.endsWith(base) ? w.slice(0, w.length - base.length) : '';
    // לפי הבסיס רק אם המילה המלאה לא נפוצה (אחרת "לשחק" -> "שחק" היה מסומן בטעות)
    const conf = pack.confusions[w] || (!COMMON.has(w) ? pack.confusions[base] : null);
    if (conf) {
      const correct = pack.confusions[w] ? conf : prefix + conf;
      suggestions.push({ wrong: w, correct, options: [correct], reason: 'confusion', tip: bankTips.get(stripPrefix(correct)) || letterDiffTip(w, correct) });
      continue;
    }
    if (w.length >= 3 && COMMON.size > 1500 && !isCommon(w)) {
      // הגרסה החלופית חייבת להיות נפוצה עם אותה תחילית (אחרת "מבשלת" -> "מ"+"ב"+"שלט")
      const wPrefix = prefixOf(w);
      const variants = swapVariants(w).filter((v) => COMMON.has(v) || (prefixOf(v) === wPrefix && COMMON.has(stripPrefix(v))));
      if (variants.length === 1) {
        suggestions.push({ wrong: w, correct: variants[0], options: variants, reason: 'rare', tip: letterDiffTip(w, variants[0]) });
      }
    }
  }
  for (const h of homophoneHints(text, tokens)) {
    if (!suggestions.some((s) => s.wrong === h.wrong)) suggestions.push({ ...h, options: [h.correct], reason: 'homophone' });
  }

  let correctedText = text;
  for (const m of mistakes) {
    correctedText = correctedText.replace(new RegExp(`(^|[^\\u05D0-\\u05EA])${m.wrong}(?=$|[^\\u05D0-\\u05EA])`, 'g'), `$1${m.correct}`);
  }
  const r = rng();
  return {
    isClean: mistakes.length === 0,
    mistakes,
    suggestions,
    correctedText,
    encouragement: pick((mistakes.length ? ENCOURAGE_FIX : ENCOURAGE_CLEAN)[gender === 'girl' ? 'girl' : 'boy'], r),
    engine: 'offline',
  };
}
