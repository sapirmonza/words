// =============================================================================
// בודק איות עברי מהיר, מבוסס על מילון Hspell (חבילת dictionary-he, רישיון AGPL-3.0).
//
// קובץ ה-.dic של Hspell כבר מכיל את כל הנטיות (~340 אלף צורות), וכללי ה-PFX
// בקובץ ה-.aff מוסיפים רק תחיליות (ו, ה, ב, כ, ל, מ, ש וצירופיהן).
// ספריות hunspell ב-JS (nspell) איטיות מאוד עם המילון הזה, ולכן כאן יש
// מימוש ייעודי: Map של כל הצורות + אינדקס של כללי התחיליות.
// =============================================================================
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// החבילה מייצאת רק את index.js, ולכן מאתרים את התיקייה דרכו
const dictDir = path.dirname(fileURLToPath(import.meta.resolve('dictionary-he')));

let words = null;           // Map<word, flags>
let prefixRules = null;     // Map<prefixText, Array<{flag, cond: RegExp}>>
let needAffixFlag = null;
let maxPrefixLen = 0;
// מילים נפוצות שחסרות ב-Hspell (שמבוסס על כללי כתיב ישנים יותר) – תקינות לכל דבר
const BASE_ALLOWED = ['אמא', 'אמיתי', 'אמיתית', 'אמיתיים', 'אמיתיות', 'איתך', 'איתי', 'איתו', 'איתה',
  'איתנו', 'איתם', 'איתן', 'איתכם', 'תיאטרון', 'פארק', 'ספארי', 'שמש', 'כל', 'ביס', 'גואש', 'אוקיי',
  'סבבה', 'מגניב', 'מגניבה', 'מגניבים', 'פיצה', 'גיימינג', 'יוטיוב', 'טיקטוק', 'מיינקראפט', 'פורטנייט',
  'רובלוקס', 'אייפון', 'טאבלט', 'פלייסטיישן', 'נטפליקס', 'בריכה', 'בריכות', 'לשכב', 'פאזל', 'פירות', 'מוזיאון', 'איטי', 'איטית', 'וטרינר', 'וטרינרית', 'פיראטים', 'פיראט', 'למשל', 'אוזניות', 'חלומים'];
const extraWords = new Set(BASE_ALLOWED); // + מילים שאושרו ידנית (שמות, סלנג וכו')

function load() {
  if (words) return;
  const t0 = Date.now();
  words = new Map();
  const dic = readFileSync(path.join(dictDir, 'index.dic'), 'utf8').split('\n');
  for (let i = 1; i < dic.length; i++) {
    const line = dic[i].trim();
    if (!line) continue;
    const slash = line.indexOf('/');
    if (slash === -1) words.set(line, '');
    else words.set(line.slice(0, slash), line.slice(slash + 1));
  }

  prefixRules = new Map();
  const aff = readFileSync(path.join(dictDir, 'index.aff'), 'utf8').split('\n');
  for (const raw of aff) {
    const line = raw.trim();
    if (line.startsWith('NEEDAFFIX')) needAffixFlag = line.split(/\s+/)[1];
    if (!line.startsWith('PFX')) continue;
    const parts = line.split(/\s+/);
    // כותרת: PFX a N 962   |   כלל: PFX a 0 ב [^ו]
    if (parts.length < 5 || parts[2] !== '0') continue;
    const [, flag, , add, cond] = parts;
    const rule = { flag, cond: new RegExp('^' + (cond === '.' ? '' : cond)) };
    if (!prefixRules.has(add)) prefixRules.set(add, []);
    prefixRules.get(add).push(rule);
    maxPrefixLen = Math.max(maxPrefixLen, add.length);
  }
  console.log(`[spell] Hebrew dictionary loaded: ${words.size} forms, ${prefixRules.size} prefixes (${Date.now() - t0}ms)`);
}

/**
 * תווים שנראים כמו אותיות עבריות אבל הם לא (מודלים של AI מכניסים אותם לפעמים):
 * אותיות ערביות בתוך מילה עברית (ل במקום ל, ي במקום י...), ליגטורות של יידיש (ײ = יי),
 * אותיות עם ניקוד מוכן (יִ, שׁ...), ותווים בלתי נראים.
 * הופכים אותם לאותיות עבריות רגילות, ומורידים ניקוד (במשחק כותבים בלי ניקוד).
 * תווי חיבור בלתי נראים (ZWJ) נשארים ליד אימוג'י, כי הם מרכיבים אימוג'י כמו 👨‍🍳.
 */
const ARABIC_TO_HEBREW = {
  'ا': 'א', 'أ': 'א', 'إ': 'א', 'آ': 'א', 'ء': 'א', 'ب': 'ב', 'ت': 'ת', 'ث': 'ת', 'ج': 'ג', 'ح': 'ח', 'خ': 'כ',
  'د': 'ד', 'ذ': 'ד', 'ر': 'ר', 'ز': 'ז', 'س': 'ס', 'ش': 'ש', 'ص': 'צ', 'ض': 'צ', 'ط': 'ט', 'ظ': 'ט',
  'ع': 'ע', 'غ': 'ע', 'ف': 'פ', 'ق': 'ק', 'ك': 'כ', 'ک': 'כ', 'ل': 'ל', 'م': 'מ', 'ن': 'נ', 'ه': 'ה',
  'ة': 'ה', 'و': 'ו', 'ي': 'י', 'ى': 'י', 'ی': 'י',
};
const FINAL_FORM = { 'כ': 'ך', 'מ': 'ם', 'נ': 'ן', 'פ': 'ף', 'צ': 'ץ' };
const ARABIC_NEAR_HEBREW = /(?<=[א-ת])[ء-يکی]|[ء-يکی](?=[א-ת])/g;

export function cleanHebrewChars(s) {
  let out = String(s ?? '')
    .replace(/[יִ-ﭏ]/g, (c) => c.normalize('NFKD')) // אותיות עם ניקוד מוכן -> אות + ניקוד
    .replace(/װ/g, 'וו')
    .replace(/ױ/g, 'וי')
    .replace(/ײ/g, 'יי');
  // אות ערבית שצמודה לאות עברית -> האות העברית המקבילה (כמה סבבים, למקרה של כמה אותיות ברצף)
  for (let round = 0; round < 3; round++) {
    const next = out.replace(ARABIC_NEAR_HEBREW, (c, offset, str) => {
      const heb = ARABIC_TO_HEBREW[c];
      if (!heb) return c;
      const atWordEnd = !/[א-תء-يکی]/.test(str[offset + 1] || '');
      return atWordEnd && FINAL_FORM[heb] ? FINAL_FORM[heb] : heb;
    });
    if (next === out) break;
    out = next;
  }
  return out
    // ניקוד / סימנים מצורפים / תווים בלתי נראים שדבוקים לאות עברית
    .replace(/(?<=[א-ת])[\p{M}\p{Cf}]+/gu, '')
    .replace(/\p{Cf}+(?=[א-ת])/gu, '')
    .replace(/[­​⁠﻿]/g, '');
}

/** ניקוי מילה: תווים דומים לעברית, ניקוד, גרש/גרשיים עבריים, פיסוק בקצוות */
export function normalizeWord(w) {
  return cleanHebrewChars(w)
    .replace(/[֑-ׇ]/g, '')
    .replace(/[׳`’']/g, "'")
    .replace(/[״“”]/g, '"')
    .replace(/^[^א-ת]+|[^א-ת'"]+$/g, '')
    .replace(/["']+$/g, (m) => (m === "'" ? m : ''))
    .trim();
}

function isHebrew(w) {
  return /^[א-ת][א-ת'"]*$/.test(w);
}

function hasFlag(flags, flag) {
  return flags != null && flags.includes(flag);
}

/** האם המילה תקינה לפי המילון (כולל תחיליות)? */
export function isCorrect(rawWord) {
  load();
  const w = normalizeWord(rawWord);
  if (!w) return true;
  if (!/[א-ת]/.test(w)) return true; // מספרים / אנגלית – לא בודקים
  if (!isHebrew(w)) return false; // עברית מעורבת בתווים זרים (למשל ערבית) – לא תקין
  if (extraWords.has(w)) return true;

  const direct = words.get(w);
  if (direct !== undefined && !hasFlag(direct, needAffixFlag)) return true;

  for (let L = 1; L <= Math.min(maxPrefixLen, w.length - 1); L++) {
    const rules = prefixRules.get(w.slice(0, L));
    if (!rules) continue;
    const stem = w.slice(L);
    const flags = words.get(stem);
    if (flags !== undefined) {
      for (const r of rules) {
        if (hasFlag(flags, r.flag) && r.cond.test(stem)) return true;
      }
    }
    if (extraWords.has(stem)) return true;
  }
  return false;
}

// החלפות פונטיות טיפוסיות של ילדים (אות -> אותיות שנשמעות אותו דבר)
const SWAPS = {
  'א': ['ע', 'ה'], 'ע': ['א', 'ה'], 'ה': ['א', 'ע'],
  'כ': ['ק', 'ח'], 'ק': ['כ'], 'ח': ['כ', 'ה'],
  'ך': ['ח', 'כ'],
  'ב': ['ו', 'וו'], 'ו': ['ב'],
  'ת': ['ט'], 'ט': ['ת'],
  'ס': ['ש', 'ז'], 'ש': ['ס'], 'ז': ['ס'],
  'צ': ['ץ'], 'ג': ['ק'],
};
const FINALS = { 'כ': 'ך', 'מ': 'ם', 'נ': 'ן', 'פ': 'ף', 'צ': 'ץ' };
const UNFINALS = Object.fromEntries(Object.entries(FINALS).map(([a, b]) => [b, a]));

function fixFinals(w) {
  if (!w) return w;
  let out = w.split('').map((c, i) => (i < w.length - 1 && UNFINALS[c] ? UNFINALS[c] : c)).join('');
  const last = out[out.length - 1];
  if (FINALS[last]) out = out.slice(0, -1) + FINALS[last];
  return out;
}

function oneEdit(w) {
  const out = new Set();
  for (let i = 0; i < w.length; i++) {
    const ch = w[i];
    for (const alt of SWAPS[ch] || []) out.add(w.slice(0, i) + alt + w.slice(i + 1));
    // ו/י חסרות או מיותרות (כתיב מלא)
    if (ch === 'ו' || ch === 'י') out.add(w.slice(0, i) + w.slice(i + 1));
    if (i > 0 && w[i - 1] === ch && (ch === 'ו' || ch === 'י')) out.add(w.slice(0, i) + w.slice(i + 1));
    if (i > 0) {
      out.add(w.slice(0, i) + 'ו' + w.slice(i));
      out.add(w.slice(0, i) + 'י' + w.slice(i));
    }
    if (ch === 'ו' && w[i + 1] !== 'ו') out.add(w.slice(0, i) + 'וו' + w.slice(i + 1));
    if (ch === 'י' && w[i + 1] !== 'י') out.add(w.slice(0, i) + 'יי' + w.slice(i + 1));
  }
  out.add(w + 'ה');
  if (w.endsWith('ה')) out.add(w.slice(0, -1));
  return [...out].map(fixFinals);
}

/**
 * הצעות תיקון פונטיות (ממוינות: עריכה אחת קודם, אחר כך שתיים).
 * מחזיר עד `limit` מילים תקינות לפי המילון.
 */
export function suggest(rawWord, limit = 5) {
  load();
  const w = normalizeWord(rawWord);
  if (!w || isCorrect(w)) return [];
  const found = [];
  const seen = new Set([w]);
  const finalsFixed = fixFinals(w);
  if (finalsFixed !== w && isCorrect(finalsFixed)) found.push(finalsFixed);
  seen.add(finalsFixed);

  const level1 = oneEdit(w);
  for (const c of level1) {
    if (seen.has(c)) continue;
    seen.add(c);
    if (isCorrect(c)) found.push(c);
    if (found.length >= limit) return found;
  }
  if (found.length) return found;
  if (w.length > 9) return found;
  for (const c1 of level1) {
    for (const c of oneEdit(c1)) {
      if (seen.has(c)) continue;
      seen.add(c);
      if (isCorrect(c)) found.push(c);
      if (found.length >= limit) return found;
    }
  }
  return found;
}

/** כל המילים התקינות שנמצאות במרחק החלפה פונטית אחת מהמילה (לזיהוי "מילה נכונה במקום הלא נכון") */
export function phoneticVariants(rawWord) {
  load();
  const w = normalizeWord(rawWord);
  if (!w) return [];
  return [...new Set(oneEdit(w))].filter((c) => c !== w && isCorrect(c));
}

/** מפרק טקסט למילים עבריות ומחזיר את אלה שלא במילון, עם הצעות */
export function checkText(text) {
  load();
  const tokens = String(text || '').split(/[\s־\-–—/]+/);
  const result = [];
  const seen = new Set();
  for (const tok of tokens) {
    const w = normalizeWord(tok);
    if (!w || seen.has(w) || !isHebrew(w)) continue;
    if (w.replace(/[^א-ת]/g, '').length < 2) continue; // אות בודדת / ראשי תיבות קצרים
    seen.add(w);
    if (!isCorrect(w)) result.push({ word: w, suggestions: suggest(w, 4) });
  }
  return result;
}

/**
 * מסיר תחיליות (ו/ה/ב/כ/ל/מ/ש) ממילה תקינה ומחזיר את מילת הבסיס,
 * למשל "בכיתה" -> "כיתה", "ותודה" -> "תודה". אם אין תחילית – מחזיר את המילה.
 */
export function stripPrefix(rawWord) {
  load();
  const w = normalizeWord(rawWord);
  const direct = words.get(w);
  if ((direct !== undefined && !hasFlag(direct, needAffixFlag)) || extraWords.has(w)) {
    // גם מילה תקינה בפני עצמה יכולה להיות תחילית+מילה ("בכל"); מעדיפים את המילה המלאה
    return w;
  }
  for (let L = 1; L <= Math.min(maxPrefixLen, w.length - 2); L++) {
    const rules = prefixRules.get(w.slice(0, L));
    if (!rules) continue;
    const stem = w.slice(L);
    const flags = words.get(stem);
    if (extraWords.has(stem)) return stem;
    if (flags !== undefined && rules.some((r) => hasFlag(flags, r.flag) && r.cond.test(stem))) {
      // תחילית לפני ו' מכפילה אותה ("ב"+"ורד" = "בוורד") – מחזירים את הבסיס עם ו' אחת
      return stem;
    }
  }
  return w;
}

/** מוסיף מילים שהורה אישר כתקינות (שמות פרטיים, כינויים) */
export function addExtraWords(list) {
  for (const w of list || []) {
    const n = normalizeWord(w);
    if (n) extraWords.add(n);
  }
}

export function warmup() {
  load();
}
