// בודק את חבילת התוכן (src/content-pack) מול מילון Hspell ומול כללי המבנה.
// הרצה: node scripts/validate-pack.js [stories|words|prompts|common|confusions]
// יוצא עם קוד 1 אם יש בעיות.
import { readFileSync, existsSync } from 'node:fs';
import { isCorrect, checkText, suggest, normalizeWord } from '../src/spell.js';
import { CATEGORIES, letterAt } from '../src/categories.js';

const dir = new URL('../src/content-pack/', import.meta.url);
const seed = JSON.parse(readFileSync(new URL('../src/seed-data.json', import.meta.url), 'utf8'));
const seedWords = new Set(Object.values(seed.words).flat().map((w) => w.word));
const only = process.argv[2];
let problems = 0;
const report = (where, msg) => { problems++; console.log(`✗ ${where}: ${msg}`); };
const load = (name) => {
  const p = new URL(name, dir);
  if (!existsSync(p)) return null;
  const raw = readFileSync(p, 'utf8');
  return name.endsWith('.json') ? JSON.parse(raw) : raw;
};
const unknownIn = (text) => checkText(text).map((u) => `${u.word}${u.suggestions.length ? `(→${u.suggestions.slice(0, 2).join('/')})` : ''}`);

if (!only || only === 'stories') {
  const stories = load('stories.json');
  if (stories) {
    const titles = new Set();
    stories.forEach((s, i) => {
      const where = `stories[${i}] ${s.title}`;
      if (!s.title || !s.text) return report(where, 'missing title/text');
      if (titles.has(s.title)) report(where, 'duplicate title');
      titles.add(s.title);
      const n = s.text.split(/\s+/).length;
      if (n < 35 || n > 95) report(where, `length ${n} words (want 40-85)`);
      const unk = unknownIn(s.text);
      if (unk.length) report(where, `unknown words: ${unk.join(', ')}`);
    });
    console.log(`stories: ${stories.length}`);
  }
}

if (!only || only === 'prompts') {
  const prompts = load('prompts.json');
  if (prompts) {
    const seen = new Set();
    prompts.forEach((p, i) => {
      if (seen.has(p)) report(`prompts[${i}]`, 'duplicate');
      seen.add(p);
      const unk = unknownIn(p);
      if (unk.length) report(`prompts[${i}] ${p}`, `unknown words: ${unk.join(', ')}`);
    });
    console.log(`prompts: ${prompts.length}`);
  }
}

if (!only || only === 'words') {
  const words = load('words.json');
  if (words) {
    const all = new Set();
    for (const [cat, list] of Object.entries(words)) {
      if (!CATEGORIES[cat]) { report(cat, 'unknown category'); continue; }
      const letters = CATEGORIES[cat].letters;
      list.forEach((it, i) => {
        const where = `words.${cat}[${i}] ${it.word}`;
        const w = normalizeWord(it.word);
        if (w !== it.word) report(where, 'word has niqqud/punctuation');
        if (!isCorrect(w)) report(where, `not in dictionary (→${suggest(w, 3).join('/')})`);
        if (seedWords.has(w)) report(where, 'already in seed bank');
        if (all.has(`${cat}:${w}`)) report(where, 'duplicate');
        all.add(`${cat}:${w}`);
        if (!Number.isInteger(it.missingIndex) || it.missingIndex < 0 || it.missingIndex >= w.length) report(where, 'missingIndex out of range');
        else if (!letters.includes(letterAt(w, it.missingIndex))) report(where, `letter at missingIndex is '${w[it.missingIndex]}', not one of ${letters.join('/')}`);
        if (!it.context || (it.context.match(/___/g) || []).length !== 1) report(where, 'context must contain ___ exactly once');
        else {
          const unk = unknownIn(it.context.replace('___', w));
          if (unk.length) report(where, `context unknown words: ${unk.join(', ')}`);
        }
        if (!it.tip) report(where, 'missing tip');
        else {
          const unk = unknownIn(it.tip);
          if (unk.length) report(where, `tip unknown words: ${unk.join(', ')}`);
        }
      });
      console.log(`words.${cat}: ${list.length}`);
    }
  }
}

if (!only || only === 'common') {
  const common = load('common-words.txt');
  if (common) {
    const list = common.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const bad = list.filter((w) => !isCorrect(w));
    bad.forEach((w) => report('common-words', `${w} not in dictionary (→${suggest(w, 3).join('/')})`));
    console.log(`common words: ${list.length} (${new Set(list).size} unique)`);
  }
}

if (!only || only === 'confusions') {
  const conf = load('confusions.json');
  if (conf) {
    for (const [wrong, right] of Object.entries(conf)) {
      if (!isCorrect(right)) report(`confusions ${wrong}`, `correct form "${right}" not in dictionary`);
      if (wrong === right) report(`confusions ${wrong}`, 'same word');
    }
    console.log(`confusions: ${Object.keys(conf).length}`);
  }
}

console.log(problems ? `\n${problems} problem(s)` : '\n✓ all good');
process.exit(problems ? 1 : 0);
