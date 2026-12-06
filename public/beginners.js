// =============================================================================
// מסלול "מתחילים" (כיתה א'): אותיות, ניקוד, הברות, מילים, משפטים וקריאה לדרקון.
// כל הוראה נשמעת בקול: צלילים שההורה הקליט ב"אולפן", ואם עוד אין – הקראה של הטלפון.
// אותם כוכבים, חנות ודרקון כמו אצל המתקדמים.
// =============================================================================

const B = { cfg: null, content: null, clips: new Set(), session0: Date.now(), breakShown: false, round: null, read: null };

const B_ICONS = {
    bubbles: '🫧', catch: '🔍', niqqud: '🎵', feed: '🍪', train: '🚂', first: '🐟', drums: '🥁',
    picture: '🖼️', missing: '✏️', build: '🧩', silly: '😂', monsters: '👾', read: '📖'
};
const B_SHORT = {
    bubbles: 'בועות', catch: 'תפוס אות', niqqud: 'מה אומר הניקוד', feed: 'מפלצת רעבה', train: 'רכבת הברות',
    first: 'צליל ראשון', drums: 'תופים', picture: 'מילה ותמונה', missing: 'ניקוד חסר', build: 'בונים מילה',
    silly: 'משפט מצחיק', monsters: 'שמות למפלצות', read: 'קוראים לדרקון'
};
// אותיות שנראות דומות – בתרגול "תפוס את האות" שמים אותן יחד בכוונה; בשאר המשחקים לא
const B_LOOK = {
    bet: ['kaf', 'khaf', 'vet'], vet: ['bet', 'khaf'], kaf: ['bet', 'khaf'], khaf: ['kaf', 'vet'],
    dalet: ['resh', 'kaf-sofit'], resh: ['dalet', 'kaf-sofit'], 'kaf-sofit': ['dalet', 'resh'],
    vav: ['zayin', 'nun-sofit'], zayin: ['vav', 'nun-sofit'], 'nun-sofit': ['vav', 'zayin'],
    he: ['het', 'tav'], het: ['he', 'tav'], tav: ['he', 'het'], samekh: ['mem-sofit'], 'mem-sofit': ['samekh'],
    ayin: ['tsadi'], tsadi: ['ayin'], gimel: ['nun'], nun: ['gimel'], tet: ['mem'], mem: ['tet']
};

// אותיות שנשמעות אותו דבר (מ/ם, ת/ט, כ/ח...) – לא שמים אותן יחד כשמבקשים לפי צליל
const B_SAME = [['mem', 'mem-sofit'], ['nun', 'nun-sofit'], ['khaf', 'kaf-sofit', 'het'], ['fe', 'pe-sofit'], ['tsadi', 'tsadi-sofit'], ['vet', 'vav'], ['tav', 'tet'], ['kof', 'kaf'], ['samekh', 'sin'], ['alef', 'ayin']];
const bSame = (a, b) => a === b || B_SAME.some(g => g.includes(a) && g.includes(b));

const bPick = (a) => a[Math.floor(Math.random() * a.length)];
function bSample(arr, n) {
    return shuffleArray(arr).slice(0, n);
}

async function bLoad(force) {
    if (B.cfg && !force) return;
    const [cfg, content] = await Promise.all([api('/api/b/config'), api('/api/b/content')]);
    B.cfg = cfg;
    B.content = content;
    B.clips = new Set(cfg.clips);
    bPrefetchVoices();
    bPreload([...B_PROMPTS]);
}

// קול AI (אם יש): השרת מייצר ברקע פעם אחת לכל טקסט, ומאז כולם שומעים אותו
const B_PROMPTS = ['אֵיפֹה', 'אֵיפֹה כָּל הָאוֹתִיּוֹת', 'בְּאֵיזוֹ אוֹת מַתְחִילָה הַמִּלָּה', 'כַּמָּה הֲבָרוֹת?', 'קוֹרְאִים אֶת הַמִּלָּה, וּבוֹחֲרִים תְּמוּנָה',
    'אֵיזֶה נִקּוּד חָסֵר?', 'בּוֹנִים אֶת הַמִּלָּה', 'קוֹרְאִים: זֶה נָכוֹן אוֹ מַצְחִיק?', 'קוֹרְאִים אֶת הַשֵּׁם שֶׁל הַמִּפְלֶצֶת. אֵיךְ קוֹרְאִים לָהּ?',
    'אֲנִי רוֹצֶה', 'יַאק! זֶה', 'לוֹחֲצִים עַל כָּל קָרוֹן', 'אֵיזוֹ תְּמוּנָה?', 'כָּל הַכָּבוֹד!', 'יוֹפִי!', 'אַלּוּף!', 'אַלּוּפָה!',
    'הַדְּרָקוֹן קְצָת עָיֵף. אוּלַי הַפְסָקָה קְטַנָּה?', 'תִּקְרָא לִי! לוֹחֲצִים עַל הַמִּיקְרוֹפוֹן', 'תִּקְרְאִי לִי! לוֹחֲצִים עַל הַמִּיקְרוֹפוֹן'];
function bPrefetchVoices() {
    const texts = [...B_PROMPTS, ...(B.content.words || []).map(w => w.w), ...bLetters({ finals: true }).flatMap(l => [bNameSpeech(l), `אֵיפֹה הָאוֹת ${bNameSpeech(l)}?`, `אֵיפֹה כָּל הָאוֹתִיּוֹת ${bNameSpeech(l)}?`]),
        ...bLetters().flatMap(l => bSoundVowels().map(v => bSylSpeech(l, v.sound))), ...(B.content.sentences || []).slice(0, 30).map(s => s.t)];
    for (let i = 0; i < texts.length; i += 80) apiQuiet('/api/b/tts/prefetch', { body: { texts: texts.slice(i, i + 80) } });
}

const bLetter = (id) => B.cfg.letters.find(l => l.id === id);
function bLetters({ finals = false } = {}) {
    return B.cfg.letters.filter(l => B.cfg.learned.letters.includes(l.id) && (finals || !l.final));
}
function bVowels() {
    return B.cfg.vowels.filter(v => B.cfg.learned.vowels.includes(v.id) && v.sound);
}
// סימן ניקוד אחד לכל צליל (קמץ ופתח נשמעים אותו דבר)
function bSoundVowels() {
    const seen = {};
    return bVowels().filter(v => (seen[v.sound] ? false : (seen[v.sound] = true)));
}
// בהברה שעומדת לבד (כמו בתחילת מילה) ג/ד/ת מקבלות דגש, כמו בספרי הקריאה: דָּ, גִּ, תָּ
const B_DAGESH = { gimel: 1, dalet: 1, tav: 1 };
function bSylSpeech(l, sound) {
    const ch = l.ch + (B_DAGESH[l.id] ? '\u05BC' : '');
    if (sound === 'a') return ch + '\u05B8א';
    if (sound === 'e') return ch + '\u05B5ה';
    if (sound === 'i') return ch + '\u05B4י';
    if (sound === 'o') return l.id === 'vav' ? 'ווֹ' : ch + 'וֹ';
    if (sound === 'u') return l.id === 'vav' ? 'ווּ' : ch + 'וּ';
    return ch;
}
const bSyl = (l, v) => ({ text: l.ch + (B_DAGESH[l.id] ? 'ּ' : '') + v.mark, key: `S:${l.id}:${v.sound}`, letter: l.id, vowel: v.id, sound: v.sound });

// ---- אות + הסימנים שלה ("גרפמות") ----
function bGraphemes(word) {
    const out = [];
    for (const ch of word.normalize('NFC')) {
        const c = ch.charCodeAt(0);
        if (c >= 0x05D0 && c <= 0x05EA) out.push({ base: ch, marks: [] });
        else if (c >= 0x0591 && c <= 0x05C7 && out.length) out[out.length - 1].marks.push(ch);
        else out.push({ base: ch, marks: [], other: true });
    }
    return out;
}
const B_BASE_ID = { 'א': 'alef', 'ג': 'gimel', 'ד': 'dalet', 'ה': 'he', 'ו': 'vav', 'ז': 'zayin', 'ח': 'het', 'ט': 'tet', 'י': 'yod', 'ל': 'lamed', 'מ': 'mem', 'ם': 'mem-sofit', 'נ': 'nun', 'ן': 'nun-sofit', 'ס': 'samekh', 'ע': 'ayin', 'צ': 'tsadi', 'ץ': 'tsadi-sofit', 'ק': 'kof', 'ר': 'resh', 'ת': 'tav', 'ך': 'kaf-sofit', 'ף': 'pe-sofit' };
function bLetterIdOf(gr) {
    const dag = gr.marks.includes('ּ');
    if (gr.base === 'ב') return dag ? 'bet' : 'vet';
    if (gr.base === 'כ') return dag ? 'kaf' : 'khaf';
    if (gr.base === 'פ') return dag ? 'pe' : 'fe';
    if (gr.base === 'ש') return gr.marks.includes('ׂ') ? 'sin' : 'shin';
    return B_BASE_ID[gr.base];
}
const B_VOWEL_MARK = { 'ָ': 'kamatz', 'ַ': 'patach', 'ִ': 'hiriq', 'ֻ': 'kubutz', 'ֵ': 'tsere', 'ֶ': 'segol' };

// ---------------------------------------------------------------------------
// קול: הקלטות של ההורה, או הקראה של הטלפון
// ---------------------------------------------------------------------------
let bAudio = null;
// כל יציאה מהמשחק (או משפט חדש) מעלה את "הדור" – קול ישן שעוד בדרך לא יתחיל לדבר אחר כך
let bGen = 0;
const bLive = new Set();
const bFins = new Set(); // מי שמחכה שהקול ייגמר – משתחרר גם כשעוצרים באמצע
function bStop() {
    bGen++;
    B.sayToken = (B.sayToken || 0) + 1;
    try { window.speechSynthesis.cancel(); } catch (e) {}
    for (const a of bLive) { try { a.pause(); a.removeAttribute('src'); } catch (e) {} }
    bLive.clear();
    const fins = [...bFins];
    bFins.clear();
    fins.forEach(f => f());
    if (bAudio) { try { bAudio.pause(); } catch (e) {} bAudio = null; }
}
// קול של הטלפון: מעדיפים קול אישה בעברית (Hila / Carmit / Google), גובה קצת רך יותר
function bVoice() {
    const vs = window.speechSynthesis.getVoices().filter(v => (v.lang || '').toLowerCase().replace('_', '-').startsWith('he') || (v.lang || '').toLowerCase().startsWith('iw'));
    return vs.find(v => /hila|carmit|female|woman|google/i.test(v.name)) || vs.find(v => !/asaf|male|man\b/i.test(v.name)) || vs[0];
}
const bNoTts = new Map(); // טקסטים שעוד אין להם קול של הילה (בודקים שוב אחרי 2 דקות)

// הקול של הילה נטען מראש לזיכרון – כשצריך אותו הוא מתנגן מיד
const bVoiceCache = new Map(); // טקסט → Promise של כתובת קובץ (או null)
function bFetchVoice(text) {
    if (bVoiceCache.has(text)) return bVoiceCache.get(text);
    const p = fetch('/api/b/tts?t=' + encodeURIComponent(text))
        .then(r => (r.ok ? r.blob() : null))
        .then(b => (b ? URL.createObjectURL(b) : null))
        .catch(() => null)
        .then(url => {
            if (!url) { bVoiceCache.delete(text); bNoTts.set(text, Date.now()); }
            return url;
        });
    bVoiceCache.set(text, p);
    if (bVoiceCache.size > 400) {
        const [k, old] = bVoiceCache.entries().next().value;
        bVoiceCache.delete(k);
        old.then(u => u && URL.revokeObjectURL(u));
    }
    return p;
}
// טוען מראש רשימת טקסטים, שניים בכל פעם (לפי הסדר – הקרוב ביותר קודם)
function bPreload(texts) {
    const list = [...new Set(texts.filter(t => t && !bVoiceCache.has(t)))];
    const next = () => { const t = list.shift(); if (t) bFetchVoice(t).then(next); };
    next(); next();
}
// אילו טקסטים ההוראה של שלב מסוים תגיד – בלי להשמיע (בשביל טעינה מראש)
function bTextsOf(fn) {
    B.collect = [];
    try { fn(); } catch (e) {}
    const out = B.collect;
    B.collect = null;
    return out;
}

// force: הקראה שהילד ביקש (🔊 / הכתבה) – גם כשצלילי המשחק מושתקים
// כל אמירה חדשה קוטעת את מה שנאמר קודם – אף פעם לא שני קולות יחד
function bSay(text, rate = 0.85, force = false) {
    if (B.collect) { if (text) B.collect.push(text); return Promise.resolve(); }
    if ((!soundEnabled && !force) || !text) return Promise.resolve();
    bStop();
    return bSayRaw(text, rate, force);
}
// אמירה בתוך רצף (bSeq) – בלי לעצור את הרצף עצמו
function bSayRaw(text, rate = 0.85, force = false) {
    if ((!soundEnabled && !force) || !text) return Promise.resolve();
    const gen = bGen;
    const miss = bNoTts.get(text);
    if (miss && Date.now() - miss < 120000) return bSayPhone(text, rate, force);
    return new Promise(resolve => {
        let done = false;
        const fin = () => { if (!done) { done = true; bFins.delete(fin); resolve(); } };
        bFins.add(fin);
        let a = null;
        // הדפדפן מדווח על קובץ חסר פעמיים (onerror וגם play נכשל) – עוברים לקול הטלפון רק פעם אחת
        let fell = false;
        const phone = () => {
            if (done || fell) return;
            fell = true;
            if (a) { try { a.pause(); } catch (e) {} bLive.delete(a); }
            if (gen !== bGen) return fin(); // כבר יצאנו מהמשחק – שקט
            bNoTts.set(text, Date.now());
            bSayPhone(text, rate, force).then(fin);
        };
        // אם הקול לא התחיל תוך 6 שניות – הטלפון מקריא, והקול המאוחר לא יתנגן אחר כך
        const slow = setTimeout(phone, 6000);
        bFetchVoice(text).then(url => {
            if (done || fell) return;
            if (gen !== bGen) { clearTimeout(slow); return fin(); }
            if (!url) { clearTimeout(slow); return phone(); }
            a = new Audio(url);
            // "לאט יותר": אותה הקלטה, מושמעת לאט (בלי לשנות את גובה הקול)
            if (rate < 0.7) {
                a.playbackRate = 0.75;
                a.preservesPitch = true;
            }
            bAudio = a;
            bLive.add(a);
            a.onplaying = () => { clearTimeout(slow); setTimeout(fin, 20000); };
            a.onended = () => { bLive.delete(a); fin(); };
            a.onerror = () => { clearTimeout(slow); phone(); };
            a.play().catch(() => { clearTimeout(slow); phone(); });
        });
    });
}
function bSayPhone(text, rate = 0.85, force = false) {
    return new Promise(resolve => {
        if ((!soundEnabled && !force) || !('speechSynthesis' in window) || !text) return resolve();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'he-IL';
        u.rate = rate;
        u.pitch = 1.15;
        const voice = bVoice();
        if (voice) u.voice = voice;
        let done = false;
        const fin = () => { if (!done) { done = true; resolve(); } };
        u.onend = fin;
        u.onerror = fin;
        setTimeout(fin, 900 + text.length * 170);
        window.speechSynthesis.speak(u);
    });
}
function bClip(key, fallback, speak) {
    if (B.collect) { if (!bMyClip(key)) B.collect.push(speak || fallback); return Promise.resolve(); }
    if (!soundEnabled) return Promise.resolve();
    if (!bMyClip(key)) return bSayRaw(speak || fallback);
    const gen = bGen;
    return new Promise(resolve => {
        const a = new Audio('/api/b/clip/' + encodeURIComponent(key));
        bAudio = a;
        bLive.add(a);
        let done = false;
        const fin = () => { if (!done) { done = true; bLive.delete(a); bFins.delete(fin); resolve(); } };
        bFins.add(fin);
        let fell = false;
        const back = () => { if (done || fell) return; fell = true; if (gen !== bGen) return fin(); bSayRaw(speak || fallback).then(fin); };
        a.onended = fin;
        a.onerror = back;
        setTimeout(fin, 6000);
        a.play().catch(back);
    });
}
async function bSeq(parts) {
    if (B.collect) {
        parts.forEach(p => { if (typeof p === 'string') bSay(p); else if (p && p.clip) bClip(p.clip, p.fb, p.speak); });
        return;
    }
    bStop();
    const token = B.sayToken;
    // כל חלקי המשפט נטענים יחד, ולא אחד אחרי השני
    bPreload(bTextsOf(() => bSeq(parts)));
    for (const p of parts) {
        if (B.sayToken !== token) return; // התחיל משפט חדש / יצאנו – מפסיקים את הישן
        if (typeof p === 'string') await bSayRaw(p);
        else if (p && p.clip) await bClip(p.clip, p.fb, p.speak);
        else if (p && p.pause) await new Promise(r => setTimeout(r, p.pause));
    }
}
// שם האות כפי שהילה אומרת אותו ("שִׁן" ולא "שִׁין" – אחרת זה נשמע "שִׁיַן"), או ההגייה שההורה בחר
function bNameSpeech(l) {
    const fix = B.cfg && B.cfg.voiceFix && B.cfg.voiceFix[l.id];
    return fix || l.name.replace(/^\S+/, w => w.replace(/([\u05B4\u05B5][\u05BC\u05C1\u05C2]*)י(?=[\u05D0-\u05EA])/g, '$1'));
}
const bLetterSound = (l) => ({ clip: `L:${l.id}`, fb: l.name, speak: bNameSpeech(l) });
const bMyClip = (key) => B.cfg && B.cfg.useMyVoice && B.clips.has(key);
const bSylSound = (s) => ({ clip: s.key, fb: s.text, speak: bSylSpeech(bLetter(s.letter), s.sound) });
const bPraise = () => bPick([
    { clip: 'P:bravo', fb: 'כָּל הַכָּבוֹד!' }, { clip: 'P:great', fb: 'יוֹפִי!' },
    { clip: 'P:champ', fb: g('אַלּוּף!', 'אַלּוּפָה!') }
]);

// ---- רישום תשובות לפי מיומנות (בשביל מפת האותיות של ההורים) ----
let bAtt = [];
const bFlush = debounce(() => {
    const l = bAtt;
    bAtt = [];
    if (l.length) apiQuiet('/api/b/attempts', { body: { attempts: l } });
}, 2000);
function bLog(skills, correct, chosen) {
    (Array.isArray(skills) ? skills : [skills]).forEach(s => bAtt.push({ skill: s, correct, chosen }));
    bFlush();
}

// ---------------------------------------------------------------------------
// מסך הבית של המתחילים
// ---------------------------------------------------------------------------
const B_HOME_GAMES = ['bubbles', 'niqqud', 'feed', 'catch', 'first', 'drums', 'train', 'picture', 'missing', 'build', 'silly', 'monsters'];

function bHomeHtml(h) {
    const m = h.mission;
    const streakEl = document.getElementById('hub-streak');
    if (streakEl) streakEl.textContent = h.streak;
    let chest = '';
    if (m.chest) chest = `<span class="hub-chest got">🎁 ${m.chest.type === 'stars' ? `+${m.chest.amount}⭐` : m.chest.icon}</span>`;
    else if (m.chestReady) chest = `<button class="hub-chest ready" onclick="openChest(this)">🎁 לפתוח!</button>`;
    else chest = '<span class="hub-chest">🎁</span>';
    const tasks = m.tasks.map(t => {
        const k = t.kind.replace(/^b-/, '');
        return `<button class="hub-task ${t.done ? 'done' : ''}" onclick="runTask('${t.kind}')">
            <span class="hub-task-icon">${t.done ? '✅' : (B_ICONS[k] || '⭐')}</span><span class="hub-task-label">${B_SHORT[k] || t.label}</span>
        </button>`;
    }).join('');
    const pet = h.pet ? petSvg({ stage: h.pet.stage, skin: h.equip.skin, equip: h.equip, sleeping: h.pet.sleeping, size: 108, progress: 0.5 }) : '';
    const tiles = B_HOME_GAMES.map(k => `<button class="hub-tile b-tile b-tile-${k}" onclick="bStartGame('${k}')">
            <span class="hub-tile-icon">${B_ICONS[k]}</span><span class="hub-tile-label">${B_SHORT[k]}</span>
        </button>`).join('');
    return `${h.hanukkah ? `<button class="hub-hanukkah" onclick="openHanukkah()">🕎 <strong>חנוכה – נר ${h.hanukkah.night}</strong><span>${h.hanukkah.candles}/8 נרות</span><span class="fx-go">◀</span></button>` : ''}
        <div class="hub-mission">
            <div class="hub-mission-top"><strong>🎯 המשימה של היום</strong><span class="hub-mission-count">${m.done}/${m.total}</span>${chest}</div>
            <div class="hub-tasks">${tasks}</div>
        </div>
        <div class="b-dragon-row">
            <button class="b-dragon" onclick="bStartGame('read')" aria-label="קוראים לדרקון">${pet}</button>
            <button class="b-bubble-talk" onclick="bStartGame('read')">📖 ${g('בּוֹא', 'בּוֹאִי')} תִּקְרָא לִי!<span>קוראים לדרקון</span></button>
            <button class="b-shop" onclick="openShop()" aria-label="החנות">🛍️<span>חנות</span></button>
        </div>
        <div class="hub-grid b-grid">${tiles}</div>`;
}
window.bHomeHtml = bHomeHtml;

// ---------------------------------------------------------------------------
// מנוע הסבבים
// ---------------------------------------------------------------------------
function bHeader(game) {
    return `<header class="game-top-bar fx-top b-top">
        <button class="btn-home" onclick="bExit()" aria-label="הביתה">🏠</button>
        <h2 class="fx-title">${B_ICONS[game]} ${B_SHORT[game]}</h2>
        <button class="b-say" onclick="bReplay()" aria-label="מה עושים?">🔊❓</button>
        <div class="game-stars-pill"><span>⭐</span><span class="fx-stars">${totalStars}</span></div>
    </header>`;
}

async function bStartGame(game) {
    initAudio();
    bStop();
    const el = showFxScreen('b-screen', bHeader(game) + fxLoading());
    el.classList.add('b-screen');
    try {
        await bLoad();
    } catch (err) {
        return fxError(el, err, `bStartGame('${game}')`);
    }
    if (game === 'read') return bReadStart();
    const def = B_DEFS[game];
    let items = [];
    try {
        items = (await def.make()) || [];
    } catch (err) {
        return fxError(el, err, `bStartGame('${game}')`);
    }
    if (!items.length) {
        el.innerHTML = bHeader(game) + `<div class="fx-card fx-center b-empty">🙂 עוד כמה אותיות וסימני ניקוד, והמשחק הזה ייפתח!<br><span class="fx-small fx-muted">ההורים מסמנים באזור ההורים מה כבר למדנו בכיתה</span></div>`;
        return;
    }
    B.round = { game, def, items, i: 0, correct: 0, tries: 0 };
    // כל מה שייאמר בסבב נטען מראש (הראשון קודם) – כל שלב מתחיל לדבר מיד
    bPreload(items.flatMap((it, i) => bTextsOf(() => bSeq(bPromptParts(def, it, i === 0)))));
    bRenderItem();
}

function bExit() {
    B.round = null;
    bStop();
    if (B.read && B.read.rec) { B.read.rec.stop(); B.read.rec = null; }
    B.read = null;
    showMenu();
}

function bRenderItem() {
    const r = B.round;
    if (!r) return;
    const item = r.items[r.i];
    r.tries = 0;
    r.locked = false;
    const dots = r.items.map((_, i) => `<span class="${i < r.i ? 'done' : i === r.i ? 'now' : ''}"></span>`).join('');
    const el = fxScreen('b-screen');
    el.innerHTML = bHeader(r.game) + `<div class="b-dots">${dots}</div><div class="b-stage" id="b-stage"></div>`;
    r.def.render(item, document.getElementById('b-stage'));
    const parts = bPromptParts(r.def, item, r.i === 0);
    if (parts.length) setTimeout(() => { if (B.round === r && r.items[r.i] === item) bSeq(parts); }, 250);
}

// מה נאמר בתחילת שלב: ההוראה (intro) רק בשלב הראשון של הסבב, ואחריה מה שמשתנה בכל שלב (ask)
function bPromptParts(def, item, withIntro) {
    const ask = def.ask ? def.ask(item) : [];
    const intro = withIntro && def.intro ? [def.intro] : [];
    return intro.length && ask.length ? [...intro, { pause: 200 }, ...ask] : [...intro, ...ask];
}

// 🔊 למעלה: ההוראה המלאה מחדש (למי ששכח מה עושים)
function bReplay() {
    const r = B.round;
    if (r) bSeq(bPromptParts(r.def, r.items[r.i], true));
    else if (B.read) bSay(B.read.text, 0.7);
}
// 🔊 הגדול במשחק: רק האות / ההברה / המילה ששומעים
function bReplayAsk() {
    const r = B.round;
    if (!r) return;
    const ask = r.def.ask ? r.def.ask(r.items[r.i]) : [];
    bSeq(ask.length ? ask : bPromptParts(r.def, r.items[r.i], true));
}

async function bRight(skills, el) {
    const r = B.round;
    if (!r || r.locked) return;
    r.locked = true;
    const first = r.tries === 0;
    if (first) {
        r.correct++;
        addStars(1);
    }
    bLog(skills, first);
    playSound('correct', r.correct);
    if (el) floatHearts(el, first ? ['⭐'] : ['👍']);
    await new Promise(res => setTimeout(res, 900));
    if (B.round !== r) return;
    r.i++;
    if (r.i >= r.items.length) bRoundEnd();
    else bRenderItem();
}

// טעות: צליל עדין, ניסיון נוסף. אחרי שתי טעויות התשובה מהבהבת (showAnswer)
function bWrong(skills, chosen, el, showAnswer) {
    const r = B.round;
    if (!r || r.locked) return;
    r.tries++;
    if (r.tries === 1) bLog(skills, false, chosen);
    playSound('soft');
    if (el) {
        el.classList.remove('b-shake');
        void el.offsetWidth;
        el.classList.add('b-shake');
    }
    // טעות ראשונה: שומעים שוב רק את מה שמחפשים (לא את כל ההוראה)
    if (r.tries === 1 && r.def.replayOnWrong !== false) {
        const ask = r.def.ask ? r.def.ask(r.items[r.i]) : [];
        if (ask.length) setTimeout(() => { if (B.round === r) bSeq(ask); }, 400);
    }
    if (r.tries >= 2 && showAnswer) showAnswer();
}

function bRoundEnd() {
    const r = B.round;
    B.round = null;
    apiQuiet('/api/activity', { body: { kind: 'b-' + r.game } });
    const bonus = 3;
    addStars(bonus);
    playSound('victory');
    launchConfetti();
    const pet = HOME && HOME.pet ? petSvg({ stage: HOME.pet.stage, skin: HOME.equip.skin, equip: HOME.equip, size: 150, progress: 0.5 }) : '';
    fxScreen('b-screen').innerHTML = bHeader(r.game) + `<div class="fx-card fx-center b-end">
        <div class="fx-pet-stage jump">${pet}</div>
        <h2>${g('אַלּוּף!', 'אַלּוּפָה!')} 🎉</h2>
        <div class="b-big">⭐ +${r.correct + bonus}</div>
        <div class="fx-btn-row">
            <button class="b-btn" onclick="bStartGame('${r.game}')" aria-label="עוד פעם">🔁</button>
            <button class="b-btn b-btn-light" onclick="showMenu()" aria-label="הביתה">🏠</button>
        </div>
    </div>`;
    bSeq([bPraise()]);
    setTimeout(bMaybeBreak, 1800);
}

// אחרי ~10 דקות הדרקון מפהק ומציע הפסקה (אפשר להמשיך)
function bMaybeBreak() {
    const mins = (Date.now() - B.session0) / 60000;
    if (B.breakShown || mins < ((B.cfg && B.cfg.breakMin) || 10)) return;
    B.breakShown = true;
    closeFxModal();
    const pet = HOME && HOME.pet ? petSvg({ stage: HOME.pet.stage, skin: HOME.equip.skin, equip: HOME.equip, sleeping: true, size: 130 }) : '😴';
    const modal = document.createElement('div');
    modal.className = 'fx-modal';
    modal.id = 'fx-modal';
    modal.innerHTML = `<div class="fx-card fx-center fx-modal-card">
        ${pet}
        <h3>הדרקון קצת עייף... 😴</h3>
        <p class="fx-muted">שיחקת המון! אולי הפסקה קטנה?</p>
        <div class="fx-btn-row">
            <button class="b-btn" onclick="closeFxModal(); showMenu();">👋 נתראה אחר כך</button>
            <button class="b-btn b-btn-light" onclick="closeFxModal()">עוד קצת</button>
        </div>
    </div>`;
    document.body.appendChild(modal);
    bSay('הַדְּרָקוֹן קְצָת עָיֵף. אוּלַי הַפְסָקָה קְטַנָּה?');
}

// כפתורי בחירה גדולים: render ו-bind משותפים
function bChoices(opts, cls = '') {
    return `<div class="b-choices ${cls}">${opts.map((o, i) => `<button class="b-choice" data-i="${i}">${o.html}</button>`).join('')}</div>`;
}
function bBind(stage, opts, isRight, onRight, onWrong) {
    stage.querySelectorAll('.b-choice').forEach(btn => {
        btn.onclick = () => {
            const o = opts[parseInt(btn.dataset.i, 10)];
            if (isRight(o)) {
                btn.classList.add('right');
                onRight(o, btn);
            } else {
                btn.classList.add('wrong-once');
                onWrong(o, btn, () => stage.querySelectorAll('.b-choice').forEach(b => {
                    if (isRight(opts[parseInt(b.dataset.i, 10)])) b.classList.add('hint');
                }));
            }
        };
    });
}
const bWords = (filter) => (B.content.words || []).filter(filter || (() => true));
const bBigListen = () => `<button class="b-listen" onclick="bReplayAsk()" aria-label="לשמוע">🔊</button>`;

// ---------------------------------------------------------------------------
// המשחקים
// ---------------------------------------------------------------------------
const B_DEFS = {
    // 🫧 שומעים אות – מפוצצים את הבועה הנכונה
    bubbles: {
        make() {
            const ls = bLetters({ finals: true });
            if (ls.length < 3) return [];
            return Array.from({ length: 6 }, () => {
                const t = bPick(ls);
                const n = ls.length >= 6 ? 3 : 2;
                const ok = (l) => l.id !== t.id && !bSame(l.id, t.id) && !(B_LOOK[t.id] || []).includes(l.id);
                let picks = bSample(ls.filter(ok), n);
                // אות סופית: "אֵיפֹה מֵם סוֹפִית?" – והאות הרגילה (מ) לידה, כדי ללמוד את ההבדל בצורה
                if (t.final) {
                    const twin = ls.find(l => l.id !== t.id && bSame(l.id, t.id) && !l.final);
                    if (twin) picks = [twin, ...picks.slice(0, n - 1)];
                }
                if (picks.length < 2) picks = bSample(ls.filter(l => l.id !== t.id && !bSame(l.id, t.id)), n);
                return { t, opts: shuffleArray([t, ...picks]) };
            });
        },
        ask(it) { return bMyClip(`L:${it.t.id}`) ? ['אֵיפֹה', bLetterSound(it.t)] : [`אֵיפֹה הָאוֹת ${bNameSpeech(it.t)}?`]; },
        render(it, st) {
            st.innerHTML = `${bBigListen()}<div class="b-bubbles">${it.opts.map((o, i) =>
                `<button class="b-choice b-bubble" data-i="${i}" style="--d:${(i * 0.6).toFixed(1)}s">${o.ch}</button>`).join('')}</div>`;
            bBind(st, it.opts, o => o.id === it.t.id,
                (o, btn) => { btn.classList.add('pop'); bRight(`L:${it.t.id}`, btn); },
                (o, btn, hint) => bWrong(`L:${it.t.id}`, o.id, btn, hint));
        }
    },

    // 🔍 מוצאים את כל האותיות שנראות כמו האות למעלה (בין אותיות דומות)
    catch: {
        make() {
            const ls = bLetters({ finals: true });
            if (ls.length < 3) return [];
            return Array.from({ length: 3 }, () => {
                const t = bPick(ls);
                const look = (B_LOOK[t.id] || []).filter(id => B.cfg.learned.letters.includes(id)).map(bLetter);
                const others = ls.filter(l => l.id !== t.id);
                const cells = [t, t, t, t];
                while (cells.length < 12) cells.push(look.length && Math.random() < 0.6 ? bPick(look) : bPick(others));
                return { t, cells: shuffleArray(cells) };
            });
        },
        ask(it) { return bMyClip(`L:${it.t.id}`) ? ['אֵיפֹה כָּל הָאוֹתִיּוֹת', bLetterSound(it.t)] : [`אֵיפֹה כָּל הָאוֹתִיּוֹת ${bNameSpeech(it.t)}?`]; },
        render(it, st) {
            st.innerHTML = `<div class="b-target">${it.t.ch}</div><div class="b-grid12">${it.cells.map((c, i) =>
                `<button class="b-cell" data-i="${i}">${c.ch}</button>`).join('')}</div>`;
            const left = () => [...st.querySelectorAll('.b-cell')].filter(b => it.cells[b.dataset.i].id === it.t.id && !b.classList.contains('found')).length;
            st.querySelectorAll('.b-cell').forEach(b => {
                b.onclick = () => {
                    const c = it.cells[b.dataset.i];
                    if (b.classList.contains('found')) return;
                    if (c.id === it.t.id) {
                        b.classList.add('found');
                        playSound('correct', 4 - left());
                        if (!left()) bRight(`L:${it.t.id}`, st.querySelector('.b-target'));
                    } else {
                        bWrong(`L:${it.t.id}`, c.id, b, () => st.querySelectorAll('.b-cell').forEach(x => {
                            if (it.cells[x.dataset.i].id === it.t.id && !x.classList.contains('found')) x.classList.add('hint');
                        }));
                    }
                };
            });
        }
    },

    // 🎵 אותה אות, ניקוד מתחלף: מה שומעים?
    niqqud: {
        make() {
            const ls = bLetters().filter(l => !l.silent);
            const vs = bSoundVowels();
            if (!ls.length || !vs.length) return [];
            return Array.from({ length: 6 }, () => {
                if (vs.length < 2) {
                    const v = vs[0];
                    const t = bSyl(bPick(ls), v);
                    return { t, opts: shuffleArray([t, ...bSample(ls.filter(l => !bSame(l.id, t.letter)), 2).map(l => bSyl(l, v))]) };
                }
                const l = bPick(ls);
                const t = bSyl(l, bPick(vs));
                return { t, opts: shuffleArray([t, ...bSample(vs.filter(v => v.sound !== t.sound), Math.min(2, vs.length - 1)).map(v => bSyl(l, v))]) };
            });
        },
        replayOnWrong: false,
        ask(it) { return [bSylSound(it.t)]; },
        render(it, st) {
            st.innerHTML = bBigListen() + bChoices(it.opts.map(o => ({ html: `<span class="b-syl">${o.text}</span>` })));
            bBind(st, it.opts, o => o.text === it.t.text,
                (o, btn) => bRight([`S:${it.t.letter}:${it.t.sound}`, `V:${it.t.vowel}`], btn),
                (o, btn, hint) => { bSeq([bSylSound(o), { pause: 500 }, bSylSound(it.t)]); bWrong([`V:${it.t.vowel}`], o.vowel, btn, hint); });
        }
    },

    // 🍪 המפלצת רוצה הברה – מאכילים אותה בעוגייה הנכונה
    feed: {
        make() {
            const ls = bLetters().filter(l => !l.silent);
            const vs = bVowels();
            if (ls.length < 3 || !vs.length) return [];
            return Array.from({ length: 6 }, () => {
                const v = bPick(vs);
                const t = bSyl(bPick(ls), v);
                const opts = [t, ...bSample(ls.filter(l => !bSame(l.id, t.letter) && !(B_LOOK[t.letter] || []).includes(l.id)), 2).map(l => bSyl(l, bPick(vs)))];
                return { t, opts: shuffleArray(opts), color: bPick(['#4ADE80', '#F472B6', '#38BDF8', '#FBBF24', '#A78BFA']) };
            });
        },
        replayOnWrong: false,
        ask(it) { return ['אֲנִי רוֹצֶה', bSylSound(it.t)]; },
        render(it, st) {
            st.innerHTML = `<div class="b-monster" id="b-monster">${monsterSvg(it.color, 150)}</div>
                ${bChoices(it.opts.map(o => ({ html: `<span class="b-cookie">🍪</span><span class="b-syl">${o.text}</span>` })), 'b-cookies')}`;
            const mon = st.querySelector('#b-monster');
            bBind(st, it.opts, o => o.text === it.t.text,
                (o, btn) => { btn.classList.add('fly'); mon.classList.add('chomp'); bRight([`S:${it.t.letter}:${it.t.sound}`, `L:${it.t.letter}`], mon); },
                (o, btn, hint) => { mon.classList.remove('yuck'); void mon.offsetWidth; mon.classList.add('yuck'); bSeq(['יַאק! זֶה', bSylSound(o)]); bWrong([`S:${it.t.letter}:${it.t.sound}`], o.letter, btn, hint); });
        }
    },

    // 🚂 קרונות של הברות → מילה → תמונה
    train: {
        make() {
            const ws = bWords(w => w.syl && w.syl.length >= 2 && w.syl.length <= 3);
            if (ws.length < 3) return [];
            return bSample(ws, 4).map(w => ({ w, opts: shuffleArray([w, ...bSample(bWords(x => x.w !== w.w), 2)]), tapped: new Set() }));
        },
        intro: 'לוֹחֲצִים עַל כָּל קָרוֹן',
        replayOnWrong: false,
        ask(it) { return it.done ? ['אֵיזוֹ תְּמוּנָה?'] : []; },
        render(it, st) {
            st.innerHTML = `<div class="b-train">${it.w.syl.map((s, i) => `<button class="b-car" data-i="${i}"><span class="b-syl">${s}</span></button>`).join('')}<span class="b-engine">🚂</span></div>
                <button class="b-btn b-go hidden" id="b-go">🚂 יוצאים!</button><div id="b-pics"></div>`;
            st.querySelectorAll('.b-car').forEach(c => {
                c.onclick = () => {
                    c.classList.add('lit');
                    it.tapped.add(c.dataset.i);
                    bSay(it.w.syl[c.dataset.i], 0.7);
                    if (it.tapped.size === it.w.syl.length) st.querySelector('#b-go').classList.remove('hidden');
                };
            });
            st.querySelector('#b-go').onclick = async () => {
                st.querySelector('.b-train').classList.add('go');
                st.querySelector('#b-go').classList.add('hidden');
                await bSay(it.w.w, 0.8);
                it.done = true;
                const pics = st.querySelector('#b-pics');
                pics.innerHTML = bChoices(it.opts.map(o => ({ html: `<span class="b-pic">${o.pic}</span>` })), 'b-pics3');
                bBind(pics, it.opts, o => o.w === it.w.w,
                    (o, btn) => bRight(`W:${it.w.w}`, btn),
                    (o, btn, hint) => bWrong(`W:${it.w.w}`, o.w, btn, hint));
                bSay('אֵיזוֹ תְּמוּנָה?');
            };
        }
    },

    // 🐟 תמונה ומילה – באיזו אות היא מתחילה?
    first: {
        make() {
            const learned = new Set(B.cfg.learned.letters);
            const ws = bWords(w => learned.has(bLetterIdOf(bGraphemes(w.w)[0])));
            const ls = bLetters();
            if (!ws.length || ls.length < 3) return [];
            return bSample(ws, 6).map(w => {
                const t = bLetter(bLetterIdOf(bGraphemes(w.w)[0]));
                const avoid = new Set([t.id, ...(B_LOOK[t.id] || [])]);
                return { w, t, opts: shuffleArray([t, ...bSample(ls.filter(l => !avoid.has(l.id) && !bSame(l.id, t.id)), 2)]) };
            });
        },
        intro: 'בְּאֵיזוֹ אוֹת מַתְחִילָה הַמִּלָּה',
        ask(it) { return [it.w.w]; },
        render(it, st) {
            st.innerHTML = `<div class="b-pic-big">${it.w.pic}</div>${bBigListen()}` + bChoices(it.opts.map(o => ({ html: `<span class="b-letter">${o.ch}</span>` })));
            bBind(st, it.opts, o => o.id === it.t.id,
                (o, btn) => bRight(`L:${it.t.id}`, btn),
                (o, btn, hint) => bWrong(`L:${it.t.id}`, o.id, btn, hint));
        }
    },

    // 🥁 תופים: מכה אחת לכל הברה
    drums: {
        make() {
            const ws = bWords(w => w.syl && w.syl.length >= 1 && w.syl.length <= 3);
            if (!ws.length) return [];
            return bSample(ws, 5).map(w => ({ w, taps: 0 }));
        },
        intro: 'כַּמָּה הֲבָרוֹת?',
        replayOnWrong: false,
        ask(it) { return [it.w.w]; },
        render(it, st) {
            st.innerHTML = `<div class="b-pic-big">${it.w.pic}</div>
                <div class="b-taps" id="b-taps"></div>
                <button class="b-drum" id="b-drum">🥁</button>
                <div class="b-syls hidden" id="b-syls">${it.w.syl.map(s => `<span class="b-syl-chip">${s}</span>`).join('')}</div>`;
            const drum = st.querySelector('#b-drum');
            const taps = st.querySelector('#b-taps');
            let timer = null;
            drum.onclick = () => {
                it.taps++;
                playSound('soft');
                drum.classList.remove('hit');
                void drum.offsetWidth;
                drum.classList.add('hit');
                taps.textContent = '●'.repeat(it.taps);
                clearTimeout(timer);
                timer = setTimeout(async () => {
                    const syls = st.querySelector('#b-syls');
                    if (it.taps === it.w.syl.length) {
                        syls.classList.remove('hidden');
                        bRight('P:syllables', drum);
                    } else {
                        const wrongCount = it.taps;
                        it.taps = 0;
                        taps.textContent = '';
                        syls.classList.remove('hidden');
                        bWrong('P:syllables', String(wrongCount), drum, null);
                        await bSeq(it.w.syl.map(s => s).concat([]));
                        if (B.round && B.round.tries >= 2) bRight('P:syllables', drum);
                        else syls.classList.add('hidden');
                    }
                }, 1500);
            };
        }
    },

    // 🖼️ קוראים מילה ובוחרים תמונה (בלי שמע – זו קריאה אמיתית; 🔊 רק לעזרה)
    picture: {
        make() {
            const ws = bWords();
            if (ws.length < 3) return [];
            return bSample(ws, 6).map(w => ({ w, opts: shuffleArray([w, ...bSample(bWords(x => x.w !== w.w && x.pic !== w.pic), 2)]) }));
        },
        intro: 'קוֹרְאִים אֶת הַמִּלָּה, וּבוֹחֲרִים תְּמוּנָה',
        render(it, st) {
            st.innerHTML = `<div class="b-word">${it.w.w}</div><button class="b-help" id="b-help">🔊 עזרה</button>` +
                bChoices(it.opts.map(o => ({ html: `<span class="b-pic">${o.pic}</span>` })), 'b-pics3');
            st.querySelector('#b-help').onclick = () => { if (B.round) B.round.tries = Math.max(B.round.tries, 1); bSay(it.w.w, 0.75); };
            bBind(st, it.opts, o => o.w === it.w.w,
                (o, btn) => { bSay(it.w.w); bRight(`W:${it.w.w}`, btn); },
                (o, btn, hint) => bWrong(`W:${it.w.w}`, o.w, btn, hint));
        }
    },

    // ✏️ ניקוד חסר: בוחרים את הסימן שחסר מתחת לאות
    missing: {
        make() {
            const learnedV = bVowels().filter(v => !v.mater);
            if (learnedV.length < 2) return [];
            const items = [];
            for (const w of shuffleArray(bWords())) {
                if (items.length >= 6) break;
                const gr = bGraphemes(w.w);
                const idxs = gr.map((x, i) => [x, i]).filter(([x]) => x.marks.some(m => B_VOWEL_MARK[m] && learnedV.some(v => v.id === B_VOWEL_MARK[m])));
                if (!idxs.length) continue;
                const [x, i] = bPick(idxs);
                const markCh = x.marks.find(m => B_VOWEL_MARK[m]);
                const right = learnedV.find(v => v.id === B_VOWEL_MARK[markCh]);
                const distract = bSample(learnedV.filter(v => v.sound !== right.sound), 2);
                if (!distract.length) continue;
                const display = gr.map((y, j) => (j === i
                    ? `<span class="b-gap">${y.base}${y.marks.filter(m => !B_VOWEL_MARK[m]).join('')}</span>`
                    : y.base + y.marks.join(''))).join('');
                items.push({ w, right, display, opts: shuffleArray([right, ...distract]) });
            }
            return items;
        },
        intro: 'אֵיזֶה נִקּוּד חָסֵר?',
        ask(it) { return [it.w.w]; },
        render(it, st) {
            st.innerHTML = `<div class="b-pic-big small">${it.w.pic}</div><div class="b-word">${it.display}</div>` +
                bChoices(it.opts.map(o => ({ html: `<span class="b-mark">◌${o.mark}</span><span class="b-mark-name">${o.name}</span>` })));
            bBind(st, it.opts, o => o.id === it.right.id,
                (o, btn) => { st.querySelector('.b-word').innerHTML = it.w.w; bRight(`V:${it.right.id}`, btn); },
                (o, btn, hint) => bWrong(`V:${it.right.id}`, o.id, btn, hint));
        }
    },

    // 🧩 שומעים מילה ובונים אותה מהברות
    build: {
        make() {
            const ws = bWords(w => w.syl && w.syl.length >= 2 && w.syl.length <= 3);
            if (ws.length < 2) return [];
            return bSample(ws, 4).map(w => {
                const other = bPick(bWords(x => x.w !== w.w && x.syl));
                const extra = other ? bPick(other.syl.filter(s => !w.syl.includes(s))) : null;
                const tiles = shuffleArray([...w.syl.map((s, i) => ({ s, i })), ...(extra ? [{ s: extra, i: -1 }] : [])]);
                return { w, tiles, next: 0 };
            });
        },
        intro: 'בּוֹנִים אֶת הַמִּלָּה',
        ask(it) { return [it.w.w]; },
        render(it, st) {
            st.innerHTML = `<div class="b-pic-big small">${it.w.pic}</div>
                <div class="b-slots">${it.w.syl.map((_, i) => `<span class="b-slot" data-i="${i}"></span>`).join('')}</div>
                <div class="b-tiles">${it.tiles.map((t, k) => `<button class="b-tile2" data-k="${k}"><span class="b-syl">${t.s}</span></button>`).join('')}</div>`;
            st.querySelectorAll('.b-tile2').forEach(b => {
                b.onclick = () => {
                    const t = it.tiles[b.dataset.k];
                    if (t.s === it.w.syl[it.next]) {
                        st.querySelector(`.b-slot[data-i="${it.next}"]`).textContent = t.s;
                        b.classList.add('used');
                        b.disabled = true;
                        bSay(t.s, 0.75);
                        it.next++;
                        if (it.next === it.w.syl.length) setTimeout(() => { if (!B.round) return; bSay(it.w.w); bRight(`W:${it.w.w}`, st.querySelector('.b-slots')); }, 500);
                    } else {
                        bWrong(`W:${it.w.w}`, t.s, b, () => st.querySelectorAll('.b-tile2').forEach(x => {
                            if (it.tiles[x.dataset.k].s === it.w.syl[it.next] && !x.disabled) x.classList.add('hint');
                        }));
                    }
                };
            });
        }
    },

    // 😂 קוראים משפט: נכון או מצחיק?
    silly: {
        make() {
            const ss = B.content.sentences || [];
            if (!ss.length) return [];
            return bSample(ss, 6);
        },
        intro: 'קוֹרְאִים: זֶה נָכוֹן אוֹ מַצְחִיק?',
        render(it, st) {
            st.innerHTML = `<div class="b-sentence">${it.t}</div><button class="b-help" id="b-help">🔊 עזרה</button>` +
                bChoices([{ html: '👍<span>נָכוֹן</span>', v: 'ok' }, { html: '😂<span>מַצְחִיק</span>', v: 'silly' }], 'b-yesno');
            st.querySelector('#b-help').onclick = () => { if (B.round) B.round.tries = Math.max(B.round.tries, 1); bSay(it.t, 0.75); };
            const opts = [{ v: 'ok' }, { v: 'silly' }];
            bBind(st, opts, o => (o.v === 'silly') === Boolean(it.silly),
                (o, btn) => { bSay(it.t); bRight('C:silly', btn); },
                (o, btn, hint) => bWrong('C:silly', o.v, btn, hint));
        }
    },

    // 👾 קוראים שם מומצא של מפלצת – ובוחרים איך הוא נשמע
    monsters: {
        async make() {
            const d = await api('/api/b/pseudo');
            return (d.items || []).slice(0, 5).map(it => {
                const right = { syl: it.syl, tail: it.tail };
                const wrong = { syl: it.alt.syl, tail: it.tail };
                return { ...it, opts: shuffleArray([{ ...right, ok: true }, { ...wrong, ok: false }]), color: bPick(['#4ADE80', '#F472B6', '#38BDF8', '#FBBF24', '#A78BFA', '#FB923C']) };
            });
        },
        intro: 'קוֹרְאִים אֶת הַשֵּׁם שֶׁל הַמִּפְלֶצֶת. אֵיךְ קוֹרְאִים לָהּ?',
        render(it, st) {
            st.innerHTML = `<div class="b-monster small">${monsterSvg(it.color, 110)}</div><div class="b-word">${it.w}</div>
                <div class="b-choices b-pseudo">${it.opts.map((o, i) => `<div class="b-pseudo-opt">
                    <button class="b-listen small" data-play="${i}" aria-label="לשמוע">🔊 ${i + 1}</button>
                    <button class="b-choice" data-i="${i}">✔</button></div>`).join('')}</div>`;
            // הילה קוראת את השם כולו (בָּטוּשׁ), לא הברה-הברה
            const play = (o) => bSeq([o.syl.map(s => s.text).join('') + (o.tail ? o.tail.ch : '')]);
            st.querySelectorAll('[data-play]').forEach(b => { b.onclick = () => play(it.opts[b.dataset.play]); });
            const vowelOf = it.syl[it.alt.changed].vowel;
            bBind(st, it.opts, o => o.ok,
                (o, btn) => bRight(['D:pseudo', `V:${vowelOf}`], st.querySelector('.b-monster')),
                (o, btn, hint) => bWrong(['D:pseudo', `V:${vowelOf}`], 'alt', btn, hint));
        }
    }
};

// ---------------------------------------------------------------------------
// 📖 קוראים לדרקון: קריוקי מילה-מילה + הקלטה (עד 30 שניות) + בדיקת AI
// ---------------------------------------------------------------------------
function bReadStart(next) {
    const stories = B.content.stories || [];
    const plain = (B.content.sentences || []).filter(s => !s.silly);
    let item;
    if (stories.length && (!B.read || next !== 'sentence')) item = bPick(stories);
    if (!item && plain.length) item = { title: '', t: bSample(plain, 2).map(s => s.t).join(' ') };
    if (!item) {
        fxScreen('b-screen').innerHTML = bHeader('read') + '<div class="fx-card fx-center b-empty">עוד אין סיפורים שמתאימים למה שלמדנו 🙂</div>';
        return;
    }
    B.read = { text: item.t, title: item.title, words: item.t.split(/\s+/).filter(Boolean), i: -1, rec: null, url: null, result: null, helped: new Set() };
    bReadRender();
    const rd = B.read;
    setTimeout(() => { if (B.read === rd) bSay(g('תִּקְרָא', 'תִּקְרְאִי') + ' לִי! לוֹחֲצִים עַל הַמִּיקְרוֹפוֹן'); }, 300);
}

function bReadRender(state = '') {
    const r = B.read;
    const res = r.result && r.result.words;
    const words = r.words.map((w, i) => {
        let cls = '';
        if (state === 'rec') cls = i === r.i ? 'now' : i < r.i ? 'past' : '';
        else if (res) {
            const st = (res[i] || {}).status;
            cls = st === 'ok' ? 'ok' : st === 'almost' ? 'ok almost' : st ? 'practice' : '';
        }
        if (r.helped.has(i) && state !== 'rec') cls += ' helped';
        return `<button class="b-rw ${cls}" data-i="${i}">${escapeHtml(w)}</button>`;
    }).join(' ');
    const pet = HOME && HOME.pet ? petSvg({ stage: HOME.pet.stage, skin: HOME.equip.skin, equip: HOME.equip, size: 104, progress: 0.5 }) : '';
    let controls;
    if (state === 'rec') {
        controls = `<div class="b-rec-bar"><div style="animation-duration:30s"></div></div>
            <button class="b-btn b-next" onclick="bReadNext()">▶ ${r.i >= r.words.length - 1 ? 'סִיַּמְתִּי' : 'הַמִּלָּה הַבָּאָה'}</button>
            <button class="b-btn b-btn-light" onclick="bReadStop()">✋ סיימתי</button>`;
    } else if (state === 'wait') {
        controls = `<div class="fx-card fx-center"><span class="spinner dark"></span> הדרקון מקשיב להקלטה...</div>`;
    } else if (r.result || r.saved) {
        controls = `<div class="b-read-msg">${escapeHtml(r.message || '')}</div>
            <div class="fx-btn-row">
                ${r.url ? '<button class="b-btn b-btn-light" onclick="bReadPlayMine()">🔊 איך קראתי</button>' : ''}
                <button class="b-btn" onclick="B.read.result=null; B.read.saved=false; B.read.helped=new Set(); bReadRender()">🔁 עוד פעם</button>
                <button class="b-btn b-btn-light" onclick="bReadStart()">📖 סיפור אחר</button>
            </div>`;
    } else {
        controls = `<button class="b-mic" onclick="bReadRecord()" aria-label="מתחילים לקרוא">🎙️</button>
            <div class="fx-small b-mic-note">לוחצים על המיקרופון וקוראים לדרקון. אחרי כל מילה – לוחצים ▶</div>
            <button class="fx-link" onclick="bReadStart()">📖 סיפור אחר</button>`;
    }
    fxScreen('b-screen').innerHTML = bHeader('read') + `
        <div class="b-read-top"><div class="b-read-pet ${state === 'rec' ? 'listening' : ''}" id="b-read-pet">${pet}</div>
            ${r.title ? `<div class="b-read-title">${escapeHtml(r.title)}</div>` : ''}</div>
        <div class="fx-card b-read-text">${words}</div>
        <div class="b-read-controls">${controls}</div>`;
    // לחיצה על מילה (לא בזמן הקלטה) = לשמוע אותה. בזמן הקלטה = התקדמות
    fxScreen('b-screen').querySelectorAll('.b-rw').forEach(b => {
        b.onclick = () => {
            const i = parseInt(b.dataset.i, 10);
            if (B.read.rec) { if (i >= B.read.i) { B.read.i = i; bReadNext(); } return; }
            B.read.helped.add(i);
            b.classList.add('helped');
            bSay(B.read.words[i], 0.7);
        };
    });
}

async function bReadRecord() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.WavRecorder) {
        return showToast('🎙️ אי אפשר להקליט בדפדפן הזה');
    }
    bStop();
    const r = B.read;
    if (!r) return;
    let rec;
    try {
        rec = await WavRecorder.start({
            maxMs: 30000,
            onLevel: (lvl) => {
                const p = document.getElementById('b-read-pet');
                if (p) p.style.transform = `scale(${1 + lvl * 0.12})`;
            },
            onAutoStop: () => bReadStop(true)
        });
    } catch (err) {
        return showToast('🎙️ צריך לאשר את המיקרופון כדי שהדרקון ישמע');
    }
    if (B.read !== r) { rec.stop(); return; } // יצאו מהמשחק בזמן אישור המיקרופון
    r.rec = rec;
    B.read.i = 0;
    B.read.result = null;
    B.read.saved = false;
    B.read.helped = new Set();
    bReadRender('rec');
}

function bReadNext() {
    const r = B.read;
    if (!r || !r.rec) return;
    r.i++;
    if (r.i >= r.words.length) return bReadStop();
    bReadRender('rec');
}

async function bReadStop(auto) {
    const r = B.read;
    if (!r || !r.rec) return;
    const rec = r.rec;
    r.rec = null;
    const out = await rec.stop();
    r.url = out.url;
    if (out.ms < 1000) {
        showToast('🙉 לא שמעתי... ננסה שוב?');
        return bReadRender();
    }
    if (auto) showToast('⏱️ נגמר הזמן – הדרקון מקשיב');
    bReadRender('wait');
    let res;
    try {
        res = await api('/api/b/read', { body: { text: r.text, mime: out.mime, base64: out.base64, ms: out.ms } });
    } catch (err) {
        showToast('⚠️ ' + err.message);
        return bReadRender();
    }
    apiQuiet('/api/activity', { body: { kind: 'b-read' } });
    if (res.result) {
        r.result = res.result;
        const ws = res.result.words || [];
        const good = ws.filter(w => w.status === 'ok' || w.status === 'almost').length;
        const ratio = ws.length ? good / ws.length : 0;
        bLog('C:read', ratio >= 0.8);
        addStars(Math.max(2, Math.round(good / 2)) + 3);
        r.message = res.result.praise || '';
        playSound('victory');
        if (ratio >= 0.8) launchConfetti();
        bReadRender();
        // תיקון אחד לכל היותר, בקול חם
        const firstPractice = ws.findIndex(w => w.status === 'wrong' || w.status === 'skipped');
        const parts = [r.message];
        if (firstPractice >= 0 && r.words[firstPractice]) parts.push({ pause: 300 }, `כִּמְעַט! ${g('בּוֹא', 'בּוֹאִי')} נִקְרָא יַחַד:`, { pause: 150 }, r.words[firstPractice]);
        bSeq(parts);
    } else {
        r.saved = true;
        r.message = '💌 שָׁמַרְתִּי אֶת הַהַקְלָטָה בִּשְׁבִיל אַבָּא וְאִמָּא. אֵיזֶה יֹפִי קָרָאתָ לִי!';
        addStars(4);
        bLog('C:read', true);
        playSound('victory');
        launchConfetti();
        bReadRender();
        bSay(g('אֵיזֶה יֹפִי קָרָאתָ לִי!', 'אֵיזֶה יֹפִי קָרָאת לִי!'));
    }
    setTimeout(bMaybeBreak, 2500);
}

function bReadPlayMine() {
    if (!B.read || !B.read.url) return;
    bStop();
    bAudio = new Audio(B.read.url);
    bAudio.play().catch(() => {});
}
