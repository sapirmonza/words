// הגדרת 5 קבוצות הבלבול + כלים לבניית/תיקון פריט מילה
export const CATEGORIES = {
  ahe: { name: 'הצלילים הגרוניים (א / ע / ה)', letters: ['א', 'ע', 'ה'], desc: 'א, ע, ה – אותיות שנשמעות כמעט אותו דבר' },
  kh: { name: 'הצליל החיכי (כ / ח)', letters: ['כ', 'ח'], desc: 'כ (רפה) / ך סופית לעומת ח' },
  qk: { name: 'הצליל הקופי (ק / כּ)', letters: ['ק', 'כ'], desc: 'ק לעומת כּ (דגושה)' },
  bv: { name: 'צליל V (ב / ו)', letters: ['ב', 'ו'], desc: 'ב (רפה) לעומת ו / וו' },
  tt: { name: "אותיות ת' ו-ט' (ת / ט)", letters: ['ת', 'ט'], desc: 'ת לעומת ט' },
  ss: { name: 'הצליל השורק (שׂ / ס)', letters: ['ש', 'ס'], desc: 'שׂ (שין שמאלית, נשמעת כמו ס) לעומת ס' },
};

const FINAL_TO_BASE = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
const CONFUSION_GROUPS = [
  { cat: 'ahe', chars: ['א', 'ע', 'ה'] },
  { cat: 'tt', chars: ['ת', 'ט'] },
  { cat: 'kh', chars: ['ח', 'ך'] },
  { cat: 'qk', chars: ['ק'] },
  { cat: 'bv', chars: ['ב', 'ו'] },
  { cat: 'kh', chars: ['כ'] },
  // ש בדרך כלל נשמעת sh, לכן רק ס מסמנת את הקבוצה הזו כשמנחשים
  { cat: 'ss', chars: ['ס'] },
];

export function letterAt(word, idx) {
  const ch = word[idx];
  return FINAL_TO_BASE[ch] || ch;
}

/**
 * מוודא שהאות החסרה באמת נמצאת באפשרויות. אם לא – מחפש את המיקום הראשון במילה
 * שהאות בו שייכת לאפשרויות. מחזיר null אם אין מיקום כזה.
 */
export function fixMissingIndex(word, missingIndex, options) {
  const ok = (i) => i >= 0 && i < word.length && options.includes(letterAt(word, i));
  if (Number.isInteger(missingIndex) && ok(missingIndex)) return missingIndex;
  // המיקום הקרוב ביותר למיקום המקורי (אינדקס מחוץ לטווח = כנראה האות האחרונה)
  const target = Number.isInteger(missingIndex) ? Math.min(Math.max(missingIndex, 0), word.length - 1) : 0;
  for (let d = 0; d < word.length; d++) {
    if (ok(target + d)) return target + d;
    if (ok(target - d)) return target - d;
  }
  return null;
}

/** בונה פריט תרגול למילה שאין לה פרטים (מילים מהמחברת / פסקה) */
export function guessItemShape(word) {
  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    const group = CONFUSION_GROUPS.find((g) => g.chars.includes(ch));
    if (group) {
      return { category: group.cat, missingIndex: i, options: CATEGORIES[group.cat].letters };
    }
  }
  return { category: 'ahe', missingIndex: 0, options: [letterAt(word, 0), 'א', 'ע'].filter((v, i, a) => a.indexOf(v) === i) };
}

// זוג (אות נכונה, אות שהילד כתב) -> קבוצת בלבול
function pairCategory(right, wrong) {
  for (const [cat, def] of Object.entries(CATEGORIES)) {
    if (def.letters.includes(right) && def.letters.includes(wrong)) return cat;
  }
  if (right === 'ו' || wrong === 'ו') return 'bv';
  return null;
}

/**
 * בונה פריט תרגול מתוך תיקון (כתבת "בקיתה" -> "בכיתה", מילת בסיס "כיתה"):
 * האות החסרה בתרגול תהיה בדיוק האות שבה הילד טעה.
 */
export function itemFromCorrection(wrong, correct, base) {
  base = base || correct;
  const prefixLen = correct.endsWith(base) ? correct.length - base.length : 0;
  if (wrong.length === correct.length) {
    for (let i = 0; i < correct.length; i++) {
      if (correct[i] === wrong[i]) continue;
      const j = i - prefixLen;
      if (j < 0) break;
      const cat = pairCategory(letterAt(correct, i), letterAt(wrong, i));
      if (!cat) break;
      return { word: base, category: cat, missingIndex: j, options: CATEGORIES[cat].letters };
    }
  }
  return { word: base, ...guessItemShape(base) };
}

/** מנרמל ומאמת פריט מילה. מחזיר פריט תקין או null */
export function normalizeItem(raw, category) {
  if (!raw || typeof raw.word !== 'string') return null;
  const word = raw.word.replace(/[֑-ׇ]/g, '').trim();
  if (!/^[א-ת]{2,}$/.test(word)) return null;
  const options = CATEGORIES[category]?.letters || raw.options;
  if (!Array.isArray(options) || options.length < 2) return null;
  const idx = fixMissingIndex(word, raw.missingIndex, options);
  if (idx === null) return null;
  let context = String(raw.context || '').trim();
  if (!context.includes('___')) {
    if (context.includes(word)) context = context.replace(word, '___');
    else return null;
  }
  const tip = String(raw.tip || '').trim();
  if (!tip) return null;
  return { word, category, missingIndex: idx, options, context, tip };
}
