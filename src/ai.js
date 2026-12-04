// =============================================================================
// משימות AI (בדיקת פסקה, יצירת תוכן, סריקת מחברת) – עובדות עם Gemini או Claude
// (ראו providers.js). כל פלט של המודל עובר אימות מול המילון (spell.js)
// לפני שהוא מגיע לילד – מילה שלא עוברת אימות לא נכנסת למאגר.
// =============================================================================
import { z } from 'zod';
import { isCorrect, checkText, normalizeWord, suggest, stripPrefix } from './spell.js';
import { CATEGORIES, normalizeItem, guessItemShape } from './categories.js';
import { callStructured, AiError, aiAvailable, modelName } from './providers.js';

// ctx = { key, gender } – המפתח של המשפחה ומין הילד (לפנייה נכונה בעברית)
const childOf = (ctx) => (ctx?.gender === 'girl'
  ? 'a 10-year-old girl (address her in feminine Hebrew forms: את, כתבת, הצלחת)'
  : 'a 10-year-old boy (address him in masculine Hebrew forms: אתה, כתבת, הצלחת)');

// -----------------------------------------------------------------------------
// 1. בדיקת פסקה חופשית
// -----------------------------------------------------------------------------
const ParagraphSchema = z.object({
  isClean: z.boolean(),
  mistakes: z.array(z.object({
    wrong: z.string(),
    correct: z.string(),
    baseWord: z.string(),
    tip: z.string(),
  })),
  correctedText: z.string(),
  encouragement: z.string(),
});

const paragraphSystem = (ctx) => `You are a warm, encouraging Hebrew spelling teacher checking a short paragraph written by ${childOf(ctx)}.

Find EVERY Hebrew spelling (orthography) mistake, including:
- Letter swaps between letters that sound alike: א/ע/ה, כ/ח/ק (and final ך), ב/ו (and וו in mid-word), ת/ט, ס/ש/שׂ, צ/ץ.
- Mistakes hidden behind prefixes (ב, ה, ו, כ, ל, מ, ש and combinations), e.g. בקיתה → בכיתה, לקל → לכל, וטודה → ותודה.
- Homophones used in the wrong sense: עם/אם, על/אל, קרא/קרה, עור/אור, קול/כל.
- Missing or extra ו/י according to the Hebrew Academy full spelling (כתיב מלא), e.g. היתה → הייתה, עפרון → עיפרון.
- Wrong final letters (ך ם ן ף ץ) and missing ה at the end of words.

Do NOT correct style, grammar, word choice or punctuation – only spelling. Do not flag names, numbers, English, or kids' slang that is spelled reasonably.
You also receive a list of words that an automatic dictionary did not recognise. Treat that list only as a hint: some are real mistakes, some are names or words missing from the dictionary. Decide each one yourself from context.

Output rules:
- "wrong": the word exactly as the child wrote it in the text (with its prefix).
- "correct": the corrected word (with the same prefix).
- "baseWord": the corrected word WITHOUT prefixes (e.g. for בקיתה → בכיתה, baseWord is כיתה).
- "tip": one short, friendly memory tip in Hebrew (max ~15 words) that helps remember the correct spelling.
- "correctedText": the full paragraph with only the spelling fixed.
- "encouragement": 1–2 warm Hebrew sentences that first praise something specific about the content/idea, then (if there are mistakes) say how many small words to fix. Never mention scores or criticize.
- "isClean": true only if there are no spelling mistakes.`;

export async function checkParagraph({ text, prompt, targetWords = [] }, ctx) {
  const suspects = checkText(text);

  const hint = suspects.length
    ? suspects.map((s) => `${s.word}${s.suggestions.length ? ` (dictionary suggests: ${s.suggestions.join(', ')})` : ''}`).join('\n')
    : '(none)';

  const out = await callStructuredCtx(ctx, { task: 'פסקה',
    schema: ParagraphSchema,
    system: paragraphSystem(ctx),
    content: `Writing task given to the child: ${prompt || '(free writing)'}
Target words the child was asked to use: ${targetWords.join(', ') || '(none)'}

Words the dictionary did not recognise:
${hint}

The child's paragraph:
"""
${text}
"""`,
  });

  // אימות: כל תיקון חייב להופיע בטקסט, והכתיב המתוקן חייב לעבור את המילון
  const textTokens = new Set(text.split(/[\s־\-–—/]+/).map(normalizeWord).filter(Boolean));
  const seen = new Set();
  const mistakes = [];
  for (const m of out.mistakes) {
    const wrong = normalizeWord(m.wrong);
    const correct = normalizeWord(m.correct);
    if (!wrong || !correct || wrong === correct || seen.has(wrong)) continue;
    if (!textTokens.has(wrong)) continue;
    if (!isCorrect(correct)) {
      console.warn(`[ai] dropped unverified correction ${wrong} → ${correct}`);
      continue;
    }
    seen.add(wrong);
    const base = normalizeWord(m.baseWord);
    mistakes.push({
      wrong,
      correct,
      baseWord: base && isCorrect(base) && correct.endsWith(base) ? base : stripPrefix(correct),
      tip: m.tip,
      verifiedBy: 'gemini+dictionary',
    });
  }
  return {
    isClean: mistakes.length === 0,
    mistakes,
    correctedText: out.correctedText || text,
    encouragement: out.encouragement,
    engine: 'gemini',
  };
}

// -----------------------------------------------------------------------------
// 2. יצירת מילים חדשות למאגר
// -----------------------------------------------------------------------------
const WordsSchema = z.object({
  words: z.array(z.object({
    word: z.string(),
    missingIndex: z.number().int(),
    context: z.string(),
    tip: z.string(),
  })),
});

export async function generateWords({ category, count = 20, exclude = [] }, ctx) {
  const cat = CATEGORIES[category];
  if (!cat) throw new AiError('unknown category');
  const ask = Math.ceil(count * 1.4);

  const out = await callStructuredCtx(ctx, { task: 'מילים',
    schema: WordsSchema,
    system: `You create Hebrew spelling practice items for ${childOf(ctx)} in Israel.
Every Hebrew word and sentence you write must be spelled 100% correctly according to the Hebrew Academy full spelling rules (כתיב מלא), without niqqud.`,
    content: `Create ${ask} NEW practice words for the confusion group: ${cat.name} – ${cat.desc}.
Each word must contain at least one of these letters at a spot where a child could confuse it with the other letters of the group: ${cat.letters.join(', ')}.${category === 'ss' ? ' For ש, use ONLY a sin (שׂ, sounds like s, e.g. שמחה, שמלה, משחק) – never a shin (sh).' : ''}

Requirements per item:
- "word": a common everyday Hebrew word a 4th–5th grader knows and uses (nouns, verbs, adjectives; varied topics: school, sport, nature, food, home, feelings, technology, animals). No niqqud, no prefixes attached (write כיתה, not בכיתה).
- "missingIndex": 0-based index (counted by characters, from the right/first letter) of the tricky letter, which must be one of ${cat.letters.join(', ')} (or the final form ך for כ).
- "context": one short, fun Hebrew sentence (6–12 words) with an emoji at the end, where the target word is replaced by exactly three underscores ___ . The sentence must make only this word fit.
- "tip": a short Hebrew memory tip (max ~15 words) explaining why this letter is used (word family/root, related words, a rule).

Do NOT use any of these words (already in the bank): ${exclude.join(', ') || '(none)'}`,
  });

  const excludeSet = new Set(exclude);
  const accepted = [];
  const rejected = [];
  for (const raw of out.words) {
    const item = normalizeItem(raw, category);
    if (!item) { rejected.push([raw.word, 'shape']); continue; }
    if (excludeSet.has(item.word) || accepted.some((a) => a.word === item.word)) { rejected.push([item.word, 'duplicate']); continue; }
    if (!isCorrect(item.word)) { rejected.push([item.word, 'not in dictionary']); continue; }
    const ctxIssues = checkText(item.context.replace('___', item.word));
    if (ctxIssues.length) { rejected.push([item.word, `context: ${ctxIssues.map((x) => x.word).join(',')}`]); continue; }
    accepted.push(item);
    if (accepted.length >= count) break;
  }
  if (rejected.length) console.log(`[ai] generateWords(${category}): rejected`, rejected);
  return { accepted, rejected };
}

// -----------------------------------------------------------------------------
// 3. סיפורים ל"בלש פסקאות"
// -----------------------------------------------------------------------------
const StoriesSchema = z.object({
  stories: z.array(z.object({
    title: z.string(),
    text: z.string(),
    fixes: z.array(z.object({ wrong: z.string(), correct: z.string(), tip: z.string() })),
  })),
});

function tokenize(text) {
  return text.split(/\s+/).map(normalizeWord).filter(Boolean);
}

export function validateStory(story) {
  const problems = [];
  const tokens = tokenize(story.text);
  const fixes = [];
  for (const f of story.fixes || []) {
    const wrong = normalizeWord(f.wrong);
    const correct = normalizeWord(f.correct);
    if (!wrong || !correct || wrong === correct) { problems.push(`bad fix ${f.wrong}`); continue; }
    const occurrences = tokens.filter((t) => t === wrong).length;
    if (occurrences !== 1) { problems.push(`"${wrong}" appears ${occurrences} times`); continue; }
    if (!isCorrect(correct)) { problems.push(`correction "${correct}" not in dictionary`); continue; }
    fixes.push({ wrong, correct, tip: f.tip });
  }
  if (fixes.length < 2) problems.push('too few valid fixes');
  // אחרי התיקון, אסור שיישארו בסיפור מילים לא מוכרות (שגיאות "לא מתוכננות")
  let fixedText = story.text;
  for (const f of fixes) fixedText = fixedText.replace(new RegExp(`(^|[^\\u05D0-\\u05EA])${f.wrong}(?=$|[^\\u05D0-\\u05EA])`), `$1${f.correct}`);
  const leftovers = checkText(fixedText).map((x) => x.word);
  if (leftovers.length) problems.push(`unknown words after fixing: ${leftovers.join(', ')}`);
  return { ok: problems.length === 0, problems, story: { title: story.title, text: story.text, fixes } };
}

export async function generateStories({ count = 3, excludeTitles = [] }, ctx) {
  const out = await callStructuredCtx(ctx, { task: 'סיפורים',
    schema: StoriesSchema,
    system: `You write short Hebrew proofreading exercises ("בלש פסקאות") for ${childOf(ctx)}. Apart from the deliberately planted mistakes, every word must be spelled 100% correctly (Hebrew Academy full spelling, no niqqud).`,
    content: `Write ${count + 1} short, funny stories (4–5 sentences each, 45–70 words) on varied topics kids love (football, space, gaming, animals, trips, science, magic, food, holidays, friendship, robots, the sea...).
In each story plant exactly 3 or 4 classic spelling mistakes of the kind 10-year-olds make: letter swaps א/ע/ה, כ/ח/ק, ב/ו (וו), ת/ט, sometimes inside a word with a prefix (בטיק, הטלמידים, וכשט, לכחתי) or a homophone in the wrong meaning (עם/אם, על/אל).
Rules:
- Each wrong word must appear exactly once in the story, and must be the only change from the correct word.
- "fixes": list each planted mistake: "wrong" exactly as it appears in the text (with prefix), "correct" (with the same prefix), and a short friendly Hebrew "tip" (max ~12 words).
- "title": an emoji + a short Hebrew title.
- Avoid names of real people and brand names.
Avoid these titles/topics already used: ${excludeTitles.slice(-30).join(' | ') || '(none)'}`,
  });
  const accepted = [];
  for (const s of out.stories) {
    const v = validateStory(s);
    if (v.ok) accepted.push(v.story);
    else console.log(`[ai] story rejected "${s.title}":`, v.problems.join('; '));
    if (accepted.length >= count) break;
  }
  return accepted;
}

// -----------------------------------------------------------------------------
// 4. נושאי כתיבה יצירתיים
// -----------------------------------------------------------------------------
const PromptsSchema = z.object({ prompts: z.array(z.string()) });

export async function generatePrompts({ count = 8, exclude = [] }, ctx) {
  const out = await callStructuredCtx(ctx, { task: 'נושאים',
    schema: PromptsSchema,
    system: `You invent creative writing prompts in Hebrew for ${childOf(ctx)}. Spell every word correctly (Hebrew Academy full spelling, no niqqud).`,
    content: `Write ${count + 2} fresh, imaginative writing prompts for a 3–5 sentence paragraph. Each prompt: one emoji at the start + one or two short Hebrew sentences (max 22 words) that spark a story or opinion. Mix: fantasy, everyday life, sports, animals, inventions, "what if", feelings, family, school, nature, games.
Do not repeat or closely paraphrase these: ${exclude.slice(-40).join(' | ') || '(none)'}`,
  });
  const accepted = [];
  for (const p of out.prompts) {
    const text = p.trim();
    if (!text || exclude.includes(text)) continue;
    const issues = checkText(text);
    if (issues.length) { console.log(`[ai] prompt rejected (${issues.map((i) => i.word).join(',')}): ${text}`); continue; }
    accepted.push(text);
    if (accepted.length >= count) break;
  }
  return accepted;
}

// -----------------------------------------------------------------------------
// 5. סריקת דף מחברת (Vision)
// -----------------------------------------------------------------------------
const ScanSchema = z.object({
  transcription: z.string(),
  words: z.array(z.object({ wrong: z.string(), correct: z.string(), tip: z.string() })),
});

export async function scanNotebook({ base64, mediaType }, ctx) {
  const out = await callStructuredCtx(ctx, { task: 'צילום מחברת',
    schema: ScanSchema,
    system: `You help a parent find spelling mistakes in a photo of a notebook page handwritten in Hebrew by ${childOf(ctx)}.`,
    content: [
      { type: 'image', mediaType, base64 },
      {
        type: 'text',
        text: `1. Transcribe the handwritten Hebrew text as written (keep the child's spelling, including mistakes) into "transcription".
2. List ONLY words the child misspelled (spelling, not grammar/style). For each: "wrong" as the child wrote it, "correct" spelling (Hebrew Academy full spelling), and a short friendly Hebrew memory "tip" (max ~15 words).
If a word is unreadable, skip it rather than guess. If there are no mistakes, return an empty list.`,
      },
    ],
  });
  return {
    transcription: out.transcription,
    words: out.words
      .map((w) => ({ wrong: normalizeWord(w.wrong), correct: normalizeWord(w.correct), tip: w.tip }))
      .filter((w) => w.correct && w.wrong !== w.correct)
      .map((w) => ({ ...w, verified: isCorrect(w.correct), suggestions: isCorrect(w.correct) ? [] : suggest(w.correct, 3) })),
  };
}

// -----------------------------------------------------------------------------
// 6. העשרת מילים שההורה מוסיף ידנית (משפט + טיפ + קטגוריה)
// -----------------------------------------------------------------------------
const EnrichSchema = z.object({
  items: z.array(z.object({
    word: z.string(),
    category: z.enum(['ahe', 'kh', 'qk', 'bv', 'tt', 'ss']),
    missingIndex: z.number().int(),
    context: z.string(),
    tip: z.string(),
  })),
});

export async function enrichWords(words, ctx) {
  if (!aiAvailable(ctx) || !words.length) {
    return words.map((w) => ({ ...guessItemShape(w), word: w, context: `איך כותבים נכון את המילה? ___ 📓`, tip: `צלם בעיניים את המילה "${w}" ושים לב לאותיות שלה!` }));
  }
  const out = await callStructuredCtx(ctx, { task: 'השלמת מילים',
    schema: EnrichSchema,
    system: `You create Hebrew spelling practice items for ${childOf(ctx)}. Spell everything correctly (Hebrew Academy full spelling, no niqqud).`,
    content: `For each of these correctly-spelled Hebrew words create a practice item:
${words.join('\n')}

- "word": exactly as given.
- "category": the confusion group of its trickiest letter: ahe (א/ע/ה), kh (כ/ח – including final ך), qk (ק/כּ), bv (ב/ו), tt (ת/ט), ss (שׂ/ס – only when the ש is a sin that sounds like ס, or the word has ס).
- "missingIndex": 0-based index of that tricky letter in the word.
- "context": a short fun Hebrew sentence with an emoji, where the word is replaced by ___ .
- "tip": a short Hebrew memory tip (max ~15 words).`,
  });
  const byWord = new Map(out.items.map((i) => [normalizeWord(i.word), i]));
  return words.map((w) => {
    const raw = byWord.get(w);
    const item = raw && normalizeItem({ ...raw, word: w }, raw.category);
    return item || { ...guessItemShape(w), word: w, context: `איך כותבים נכון את המילה? ___ 📓`, tip: `צלם בעיניים את המילה "${w}" ושים לב לאותיות שלה!` };
  });
}

function callStructuredCtx(ctx, opts) {
  return callStructured(opts, ctx);
}

export { AiError, aiAvailable, modelName };
