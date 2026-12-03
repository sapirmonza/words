// בדיקה מהירה של בודק האיות ושל הבדיקה בלי AI: npm run test:spell
import { isCorrect, suggest } from '../src/spell.js';
import { offlineCheckParagraph } from '../src/offline.js';

const shouldPass = ['הייתה', 'עיפרון', 'בכיתה', 'ותודה', 'לקחתי', 'מאוד', 'אוהב', 'עכשיו', 'התלמידים',
  'וכשהגעתי', 'חוויה', 'מחרתיים', 'שלום', 'גאווה', 'כיף', 'בטלפון', 'מכל', 'מחול', 'קשה', 'אוטובוס',
  'טלוויזיה', 'ומתוקה', 'ירושלים', 'בוורד', 'והאוויר', 'שכשהלכנו', 'אבא', 'אמא', 'היום', 'ספארי', 'כדורגל'];
// שגיאות שיוצרות מילה שלא קיימת – המילון תופס
const shouldFail = ['בקיתה', 'וטודה', 'לכחתי', 'אוחב', 'עחשיו', 'הטלמידים', 'חביה', 'גאבה',
  'בטרפון', 'ומטוקה', 'עבא', 'אוטובס', 'תיפות'];
// שגיאות שיוצרות מילה קיימת אחרת – המילון לא יכול לתפוס; מנוע הבדיקה מציע "כדאי לבדוק"
const realWordErrors = [['מעוד', 'מאוד'], ['כסה', 'קשה'], ['טמונה', 'תמונה']];

let bad = 0;
const t0 = Date.now();
for (const w of shouldPass) if (!isCorrect(w)) { bad++; console.log('✗ should pass:', w); }
for (const w of shouldFail) if (isCorrect(w)) { bad++; console.log('✗ should fail:', w); }
console.log(`dictionary: checked ${shouldPass.length + shouldFail.length} words in ${Date.now() - t0}ms`);

for (const w of shouldFail) console.log(`  ${w} → ${suggest(w, 3).join(', ')}`);

for (const [wrong, right] of realWordErrors) {
  const r = offlineCheckParagraph(`היום היה ${wrong} בבית הספר.`);
  const hit = r.suggestions.find((s) => s.wrong === wrong && s.correct === right);
  if (!hit) { bad++; console.log(`✗ offline check missed ${wrong} → ${right}`); }
}
const r = offlineCheckParagraph('עם ירד גשם נשחק בבית. הלכתי אם אבא לים והיתה לי טמונה יפה.');
console.log('offline check:', r.mistakes.map((m) => `${m.wrong}→${m.correct}`), r.suggestions.map((s) => `${s.wrong}→${s.correct} (${s.reason})`));

console.log(bad ? `\n${bad} problem(s)` : '\n✓ all good');
process.exit(bad ? 1 : 0);
