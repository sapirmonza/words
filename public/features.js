// =============================================================================
// אלוף הכתיב – עולם המשחק
// משימת היום ורצף, מפת המפלצות וקרבות בוס, חנוכה, החנות וחיית הכתיב,
// פרסים מההורים, אלבום הקלפים, סבב בזק, הכתבה, מכונת השורשים ואתגר חבר.
// נטען אחרי app.js ומשתמש בפונקציות שלו (api, showToast, startGame, g...).
// =============================================================================

let HOME = null;
let EQUIP = {};
let MAP = null;

// ---------------------------------------------------------------------------
// כלים משותפים
// ---------------------------------------------------------------------------
function fxScreen(id) {
    let el = document.getElementById(id);
    if (!el) {
        el = document.createElement('section');
        el.id = id;
        el.className = 'fx-screen hidden';
        document.querySelector('.app-shell').appendChild(el);
    }
    return el;
}

function showFxScreen(id, html) {
    initAudio();
    hideAllScreens();
    const el = fxScreen(id);
    if (html !== undefined) el.innerHTML = html;
    el.classList.remove('hidden');
    return el;
}

function fxHeader(title, back = 'showMenu()') {
    return `<header class="game-top-bar fx-top">
        <button class="btn-home" onclick="${back}">${back === 'showMenu()' ? '🏠 בית' : '→ חזרה'}</button>
        <h2 class="fx-title">${title}</h2>
        <div class="game-stars-pill"><span>⭐</span><span class="fx-stars">${totalStars}</span></div>
    </header>`;
}

const fxLoading = (text = 'טוען...') => `<div class="fx-card fx-center"><span class="spinner dark"></span> ${text}</div>`;

function refreshStars() {
    document.querySelectorAll('.fx-stars').forEach(e => { e.textContent = totalStars; });
    ['total-stars-display', 'game-stars-count', 'detective-stars-count', 'writer-stars-count'].forEach(id => {
        const e = document.getElementById(id);
        if (e) e.textContent = totalStars;
    });
}

// השרת עדכן כוכבים (קנייה / פרס): מציגים את היתרה שלו + מה שעוד לא נשלח
function setServerStars(n) {
    if (typeof n !== 'number') return;
    totalStars = n + pendingStars;
    refreshStars();
}

// לפני קנייה: שולחים לשרת כוכבים שעוד מחכים בתור, כדי שהיתרה תהיה מדויקת
async function syncStars() {
    if (!pendingStars) return;
    const d = pendingStars;
    pendingStars = 0;
    try {
        await api('/api/stars', { body: { delta: d } });
    } catch (e) {
        pendingStars += d;
    }
}

const _fxOrigAddStars = addStars;
addStars = function (amount, opts) {
    _fxOrigAddStars(amount, opts);
    refreshStars();
};

const CAT_LETTERS = { ahe: 'א/ע/ה', kh: 'כ/ח', qk: 'ק/כ', bv: 'ב/ו', tt: 'ת/ט', ss: 'שׂ/ס' };

function fmtTime(ms) {
    const s = Math.round(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function fxError(el, err, retry) {
    el.innerHTML += `<div class="fx-card fx-center">⚠️ ${escapeHtml(err.message || 'משהו השתבש')}
        ${retry ? `<button class="fx-btn" onclick="${retry}">לנסות שוב</button>` : ''}</div>`;
}

// ---------------------------------------------------------------------------
// ערכת עיצוב וצלילים מהחנות
// ---------------------------------------------------------------------------
function applyEquip(equip) {
    EQUIP = equip || {};
    [...document.body.classList].filter(c => c.startsWith('theme-')).forEach(c => document.body.classList.remove(c));
    if (EQUIP.theme) document.body.classList.add(EQUIP.theme);
}

const _fxOrigPlaySound = playSound;
playSound = function (type, level = 0) {
    const pack = EQUIP.sound;
    if (!pack || !soundEnabled) return _fxOrigPlaySound(type, level);
    initAudio();
    if (!audioCtx) return;
    const seq = { correct: [523, 659, 784], wrong: [330, 247], victory: [523, 659, 784, 1047], soft: [440] }[type];
    if (!seq) return _fxOrigPlaySound(type, level);
    const bit = pack === 'sound-8bit';
    const mul = (pack === 'sound-bells' ? 2 : 1) * (type === 'correct' ? 1 + Math.min(level, 10) * 0.05 : 1);
    const step = bit ? 0.07 : 0.12;
    seq.forEach((f, i) => {
        const o = audioCtx.createOscillator();
        const gn = audioCtx.createGain();
        o.type = bit ? 'square' : 'sine';
        o.connect(gn);
        gn.connect(audioCtx.destination);
        const t = audioCtx.currentTime + i * step;
        o.frequency.setValueAtTime(f * mul, t);
        gn.gain.setValueAtTime(bit ? 0.05 : 0.12, t);
        gn.gain.exponentialRampToValueAtTime(0.001, t + (bit ? 0.12 : 0.5));
        o.start(t);
        o.stop(t + 0.55);
    });
};

// ---------------------------------------------------------------------------
// 1. מסך הבית: חנוכה, המשימה של היום, השבוע, מצבים חדשים
// ---------------------------------------------------------------------------
const TASK_ACTIONS = {
    corrections: () => openCorrectionsMode(),
    game: () => startGame('mix'),
    detective: () => startDetectiveMode(),
    dictation: () => startDictation(),
    roots: () => startRoots(),
    speed: () => startSpeed(),
    boss: () => openMap(),
    writer: () => startWriterMode()
};

function runTask(kind) {
    (TASK_ACTIONS[kind] || (() => {}))();
}

async function renderHome() {
    const box = document.getElementById('home-extras');
    if (!box || !ME || !ME.child) return;
    try {
        HOME = await api('/api/home');
    } catch (e) {
        return;
    }
    applyEquip(HOME.equip);
    setServerStars(HOME.stars);
    box.innerHTML = homeHtml(HOME);
}
window.renderHome = renderHome;

// משימות קצרות לשורת המשימה היומית
const TASK_SHORT = {
    corrections: ['🎯', 'התיקון שלי'], game: ['✏️', 'סבב מילים'], detective: ['🕵️', 'בלש'], dictation: ['🎧', 'הכתבה'],
    roots: ['🌳', 'שורשים'], speed: ['⚡', 'סבב בזק'], boss: ['⚔️', 'קרב בוס'], writer: ['📝', 'פסקה']
};

// מסך הבית = מסך אחד בלי גלילה: חנוכה (בעונה), המשימה של היום, ורשת ריבועים שממלאת את שאר המסך
function homeHtml(h) {
    const m = h.mission;
    const streakEl = document.getElementById('hub-streak');
    if (streakEl) streakEl.textContent = h.streak;

    let chest = '';
    if (m.chest) chest = `<span class="hub-chest got" title="התיבה של היום">🎁 ${m.chest.type === 'stars' ? `+${m.chest.amount}⭐` : m.chest.icon}</span>`;
    else if (m.chestReady) chest = `<button class="hub-chest ready" onclick="openChest(this)">🎁 לפתוח!</button>`;
    else chest = '<span class="hub-chest">🎁</span>';

    const hanukkah = h.hanukkah ? `<button class="hub-hanukkah" onclick="openHanukkah()">🕎 <strong>חנוכה – נר ${h.hanukkah.night}</strong><span>${h.hanukkah.candles}/8 נרות${h.hanukkah.golden ? ' · 🪙' : ''}</span><span class="fx-go">◀</span></button>` : '';

    const tasks = m.tasks.map(t => {
        const [icon, label] = TASK_SHORT[t.kind] || ['⭐', t.label];
        return `<button class="hub-task ${t.done ? 'done' : ''}" onclick="runTask('${t.kind}')">
            <span class="hub-task-icon">${t.done ? '✅' : icon}</span><span class="hub-task-label">${label}</span>
        </button>`;
    }).join('');

    const mistakes = (typeof savedMistakes !== 'undefined' && savedMistakes.length) || 0;
    const tiles = [
        ['✏️', 'אלוף הכתיב', 'openPractice()', 'main'],
        ['🗺️', 'מפת המפלצות', 'openMap()'],
        ['🎯', 'התיקון שלי', 'openCorrectionsMode()', mistakes ? 'badge' : '', mistakes],
        ['🕵️', 'בלש סיפורים', 'startDetectiveMode()'],
        ['📝', 'כתיבת פסקה', 'startWriterMode()'],
        ['🎧', 'הכתבה', 'startDictation()'],
        ['⚡', 'סבב בזק', 'startSpeed()'],
        ['🌳', 'שורשים', 'startRoots()'],
        ['🤝', 'אתגר חבר', 'openChallenges()'],
        ['🛍️', 'החנות', 'openShop()', 'pet', h.pet ? h.pet.icon : ''],
        ['🃏', 'האלבום', 'openAlbum()'],
        ['📓', 'מהמחברת', 'openNotebookModal()']
    ].map(([icon, label, fn, kind, extra]) => `<button class="hub-tile ${kind === 'main' ? 'main' : ''}" onclick="${fn}">
            <span class="hub-tile-icon">${icon}</span>
            <span class="hub-tile-label">${label}</span>
            ${kind === 'badge' ? `<span class="hub-badge">${extra}</span>` : ''}
            ${kind === 'pet' && extra ? `<span class="hub-pet">${extra}</span>` : ''}
        </button>`).join('');

    return `${hanukkah}
        <div class="hub-mission">
            <div class="hub-mission-top">
                <strong>🎯 המשימה של היום</strong>
                <span class="hub-mission-count">${m.done}/${m.total}</span>
                ${chest}
            </div>
            <div class="hub-tasks">${tasks}</div>
        </div>
        <div class="hub-grid">${tiles}</div>`;
}

// "אלוף הכתיב": התרגול הקלאסי – רמת קושי, התיקון שלי וכל קבוצות האותיות
function openPractice() {
    initAudio();
    hideAllScreens();
    document.getElementById('practice-screen').classList.remove('hidden');
    initMenuCounts();
}

// השבוע שלי: נפתח מהאש למעלה
function openWeek() {
    const h = HOME;
    if (!h) return;
    closeFxModal();
    const week = h.week.map(d => `<div class="fx-day ${d.state} ${d.isToday ? 'is-today' : ''}">
            <span>${d.label}</span><span class="fx-dot">${d.state === 'freeze' ? '❄️' : d.state === 'done' ? '🔥' : ''}</span>
        </div>`).join('');
    const modal = document.createElement('div');
    modal.className = 'fx-modal';
    modal.id = 'fx-modal';
    modal.onclick = (e) => { if (e.target === modal) closeFxModal(); };
    modal.innerHTML = `<div class="fx-card fx-modal-card">
        <div class="fx-row"><h3>🔥 ${h.streak} ${h.streak === 1 ? 'יום' : 'ימים'} ברצף</h3><button class="fx-link" onclick="closeFxModal()" aria-label="סגירה">✕</button></div>
        <div class="fx-week-days">${week}</div>
        <div class="fx-muted fx-small">כל יום שמשחקים מוסיף לרצף. ❄️ יום חופש אחד בשבוע שומר עליו.</div>
    </div>`;
    document.body.appendChild(modal);
}

function closeFxModal() {
    const m = document.getElementById('fx-modal');
    if (m) m.remove();
}

async function openChest(btn) {
    setBusy(btn, true, 'פותח...');
    try {
        const res = await api('/api/home/chest', { body: {} });
        setServerStars(res.stars);
        playSound('victory');
        launchConfetti();
        showToast(res.reward.type === 'stars'
            ? `🎁 בתיבה: ${res.reward.amount} כוכבים!`
            : `🎁 בתיבה: ${res.reward.icon} ${res.reward.name}! (מחכה לך בחנות)`);
        renderHome();
    } catch (err) {
        showToast('⚠️ ' + err.message);
        setBusy(btn, false);
    }
}

// ---------------------------------------------------------------------------
// 2. מפת המפלצות וקרב בוס
// ---------------------------------------------------------------------------
function monsterSvg(color, size = 96, crown = false) {
    return `<svg width="${size}" height="${size}" viewBox="0 ${crown ? -9 : 0} 64 ${crown ? 67 : 58}" aria-hidden="true">
        ${crown ? '<path d="M19 8l3-15 6 8 4-10 4 10 6-8 3 15z" fill="#FBBF24" stroke="#B45309" stroke-width="1.2"/>' : ''}
        <path d="M10 50c-5-20 4-40 22-40s27 20 22 40c-2 7-42 7-44 0z" fill="${color}"/>
        <path d="M18 14l-5-10 11 6M46 14l5-10-11 6" fill="${color}"/>
        <circle cx="32" cy="28" r="11" fill="#fff"/><circle cx="35" cy="29" r="5.5" fill="#1B1838"/><circle cx="37" cy="27" r="1.6" fill="#fff"/>
        <path d="M20 42c8 6 16 6 24 0" fill="none" stroke="#1B1838" stroke-width="2.5" stroke-linecap="round"/>
        <path d="M25 44l2 3.5 2-3M35 45l2 3 2-3.5" fill="#fff"/>
    </svg>`;
}

const BOSS_TITLES = {
    tt: ['שובר הת/ט', 'שוברת הת/ט'], bv: ['מאלף הב/ו', 'מאלפת הב/ו'], ss: ['לוחש השׂ/ס', 'לוחשת השׂ/ס'],
    kh: ['צייד הכ/ח', 'ציידת הכ/ח'], qk: ['מנצח הק/כ', 'מנצחת הק/כ'], ahe: ['אדון הא/ע/ה', 'אדונית הא/ע/ה'],
    final: ['👑 אלוף הכתיב', '👑 אלופת הכתיב']
};
const bossTitle = (cat) => (BOSS_TITLES[cat] ? g(BOSS_TITLES[cat][0], BOSS_TITLES[cat][1]) : '');

let mapSelected = null;
// מיקום האיים על המפה (אחוזים מהשמאל), מלמטה למעלה. האחרון = הטירה
const MAP_X = [26, 74, 30, 72, 26, 70, 34];
const MAP_PAD = 48;

async function openMap() {
    const el = showFxScreen('map-screen', fxHeader('🗺️ מפת המפלצות') + fxLoading());
    try {
        MAP = await api('/api/map');
    } catch (err) {
        return fxError(el, err, 'openMap()');
    }
    const current = MAP.islands.find(i => i.state === 'current');
    if (!mapSelected || !MAP.islands.some(i => i.cat === mapSelected)) mapSelected = (current || MAP.islands[MAP.islands.length - 1]).cat;
    renderMap();
}

function selectIsland(cat) {
    mapSelected = cat;
    playSound('soft');
    renderMap();
}

function renderMap() {
    const isl = MAP.islands;
    // גובה המפה לפי המסך – הכול נכנס בלי גלילה (כותרת + כרטיס + כפתור ~ 385px)
    const H = Math.round(Math.max(330, Math.min(500, window.innerHeight - 385)));
    const MAP_STEP = (H - MAP_PAD * 2) / (isl.length - 1);
    const pos = isl.map((_, i) => ({ x: MAP_X[i] ?? 50, y: H - MAP_PAD - i * MAP_STEP }));
    const curve = (upto) => pos.slice(0, upto + 1).map((p, i) => {
        if (i === 0) return `M${p.x} ${p.y}`;
        const a = pos[i - 1];
        return `C${a.x} ${a.y - MAP_STEP / 2} ${p.x} ${p.y + MAP_STEP / 2} ${p.x} ${p.y}`;
    }).join(' ');
    const lastDone = isl.reduce((acc, x, i) => (x.state === 'done' ? i : acc), -1);
    const progressTo = Math.min(isl.length - 1, lastDone + 1);

    const nodes = isl.map((x, i) => {
        let pic;
        if (x.castle) pic = `<span class="fx-node-emoji">${x.state === 'done' ? '👑' : '🏰'}</span>`;
        else if (x.state === 'locked') pic = '<span class="fx-node-emoji small">🔒</span>';
        else pic = monsterSvg(x.color, x.state === 'current' ? 50 : 42);
        return `<button class="fx-node ${x.state} ${x.castle ? 'castle' : ''} ${mapSelected === x.cat ? 'sel' : ''}"
                style="left:${pos[i].x}%; top:${pos[i].y}px;" onclick="selectIsland('${x.cat}')" aria-label="${escapeHtml(x.name)}">
            <span class="fx-node-pic">${pic}${x.state === 'done' && !x.castle ? '<span class="fx-node-check">✓</span>' : ''}</span>
            <span class="fx-node-label">${x.castle ? 'הטירה' : x.letters}</span>
        </button>`;
    }).join('');

    const doneIslands = isl.filter(x => !x.castle && x.state === 'done').length;
    const islandsCount = isl.filter(x => !x.castle).length;
    const sel = isl.find(x => x.cat === mapSelected) || isl[0];
    const isFinal = sel.castle;
    let status;
    if (sel.state === 'done') status = isFinal ? '👑 כבשת את הטירה! אפשר להילחם שוב' : '✓ נוצח! אפשר לשחק שוב';
    else if (sel.state === 'current') status = isFinal ? '⚔️ כל האיים נכבשו – הטירה מחכה!' : '⚔️ מחכה לך עכשיו!';
    else status = isFinal ? `🔒 נפתחת אחרי ${islandsCount} האיים` : '🔒 נפתח אחרי האי הקודם';
    const about = isFinal
        ? `המילים הכי קשות: הטעויות ${g('שלך', 'שלך')} ומילים ארוכות מכל הקבוצות. בטירה כותבים את כל המילה! (10 מכות, 4 לבבות)`
        : `מילים עם ${sel.letters}. 8 מכות מנצחות, יש 3 לבבות.`;
    const prize = isFinal ? (sel.state === 'done' ? '+10 ⭐' : `+50 ⭐ · הכתר · התואר "${bossTitle('final')}"`) : (sel.state === 'done' ? '+5 ⭐' : `+20 ⭐ · קלף נדיר · התואר "${bossTitle(sel.cat)}"`);

    showFxScreen('map-screen', fxHeader('🗺️ מפת המפלצות') + `
        <div class="fx-mapbox" style="height:${H}px;">
            <svg class="fx-map-path" viewBox="0 0 100 ${H}" preserveAspectRatio="none" aria-hidden="true">
                <path d="${curve(isl.length - 1)}" class="trail"/>
                ${progressTo > 0 ? `<path d="${curve(progressTo)}" class="trail done"/>` : ''}
            </svg>
            <div class="fx-map-chip">${doneIslands}/${islandsCount} איים${MAP.title ? ` · ${bossTitle(MAP.title)}` : ''}</div>
            ${nodes}
        </div>
        <div class="fx-card fx-mapsheet">
            <div class="fx-mapsheet-pic">${isFinal ? monsterSvg(sel.color, 70, true) : sel.state === 'locked' ? '<span class="fx-node-emoji">🔒</span>' : monsterSvg(sel.color, 70)}</div>
            <div class="fx-mapsheet-info">
                <strong>${escapeHtml(sel.name)}</strong>
                <span class="fx-small fx-muted">${status}</span>
                <span class="fx-small">${about}</span>
                <span class="fx-small"><strong>פרס:</strong> ${prize}</span>
            </div>
        </div>
        ${sel.state === 'locked' ? '' : `<button class="fx-btn fx-btn-big ${isFinal ? 'fx-btn-gold' : ''}" onclick="startBossBattle('${sel.cat}')">${sel.state === 'done' ? '⚔️ עוד קרב' : isFinal ? '🏰 לתקוף את הטירה!' : '⚔️ לקרב!'}</button>`}`);
}

async function startBossBattle(cat) {
    const isl = (MAP && MAP.islands.find(i => i.cat === cat)) || { cat, name: 'המפלצת', color: '#4ADE80', letters: CAT_LETTERS[cat] };
    if (isl.state === 'locked') return showToast('🔒 האי הזה עוד נעול');
    const isFinal = cat === 'final';
    const st = { cat, isl, isFinal, hp: isFinal ? 10 : 8, maxHp: isFinal ? 10 : 8, hearts: isFinal ? 4 : 3, maxHearts: isFinal ? 4 : 3 };
    let items = null;
    if (isFinal) {
        try {
            items = (await api('/api/boss/final')).items;
        } catch (err) {
            return showToast('⚠️ ' + err.message);
        }
        // בטירה כותבים את כל המילה – אחרי הקרב חוזרים לרמה של הילד
        st.prevDifficulty = currentDifficulty;
        currentDifficulty = 'hard';
    }
    const restore = () => { if (st.prevDifficulty) { currentDifficulty = st.prevDifficulty; st.prevDifficulty = null; } };
    window.fxRound = {
        type: 'boss',
        onAnswer(q, ok) {
            if (ok) st.hp--; else st.hearts--;
            renderBossPanel(st, ok ? 'hit' : 'miss');
        },
        isOver() { return st.hp <= 0 || st.hearts <= 0; },
        finish() { restore(); finishBoss(st); },
        cleanup: restore
    };
    if (isFinal) startGame('custom', { keepFx: true, items, label: '🏰 טירת שגיאון' });
    else startGame(cat, { keepFx: true });
    renderBossPanel(st);
}

function renderBossPanel(st, anim) {
    let panel = document.getElementById('boss-panel');
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'boss-panel';
        document.getElementById('word-card').before(panel);
    }
    panel.classList.remove('hidden');
    const hearts = '❤️'.repeat(Math.max(0, st.hearts)) + '🤍'.repeat(st.maxHearts - Math.max(0, st.hearts));
    panel.innerHTML = `<div class="fx-boss ${anim === 'hit' ? 'is-hit' : anim === 'miss' ? 'is-laugh' : ''}">
        <div class="fx-boss-pic">${monsterSvg(st.isl.color, 86, st.isFinal)}</div>
        <div class="fx-boss-info">
            <div class="fx-row"><strong>${escapeHtml(st.isl.name)}</strong><span>${hearts}</span></div>
            <div class="fx-hp"><div style="width:${(100 * Math.max(0, st.hp)) / st.maxHp}%"></div></div>
            <div class="fx-small">${anim === 'hit' ? '💥 בום! פגיעה!' : anim === 'miss' ? '😈 חחח! הבוס צוחק...' : `${st.hp} מכות עד הניצחון`}</div>
        </div>
    </div>`;
}

const _fxOrigStartGame = startGame;
startGame = function (category, opts = {}) {
    _fxOrigStartGame(category, opts);
    const panel = document.getElementById('boss-panel');
    if (panel && !(window.fxRound && window.fxRound.type === 'boss')) panel.classList.add('hidden');
};

// יציאה באמצע סבב מיוחד: מחזירים את הרמה של הילד
const _fxOrigShowMenu = showMenu;
showMenu = function () {
    if (window.fxRound && window.fxRound.cleanup) window.fxRound.cleanup();
    _fxOrigShowMenu();
};

async function finishBoss(st) {
    window.fxRound = null;
    const won = st.hp <= 0;
    const el = showFxScreen('boss-result', fxHeader('⚔️ הקרב נגמר') + fxLoading());
    let res = {};
    try {
        res = await api('/api/boss/result', { body: { cat: st.cat, won } });
    } catch (err) {
        showToast('⚠️ ' + err.message);
    }
    if (res.stars !== undefined) setServerStars(res.stars);
    if (res.islands && MAP) MAP.islands = res.islands;
    if (won) {
        playSound('victory');
        launchConfetti();
        if (st.isFinal) setTimeout(launchConfetti, 900);
        // אחרי ניצחון המפה מראה את האי הבא
        const next = res.islands && res.islands.find(i => i.state === 'current');
        if (next) mapSelected = next.cat;
    }
    const headline = won
        ? (st.isFinal ? `👑 כבשת את טירת שגיאון!` : `ניצחת את ${escapeHtml(st.isl.name)}! 🏆`)
        : `${escapeHtml(st.isl.name)} ניצח הפעם...`;
    el.innerHTML = fxHeader('⚔️ הקרב נגמר') + `<div class="fx-card fx-center fx-result">
        <div class="${won ? 'fx-defeated' : ''}">${monsterSvg(st.isl.color, 120, st.isFinal)}</div>
        <h2>${headline}</h2>
        ${won ? `<p>+${res.starsAdded || 0} ⭐ ${res.firstWin ? `· ${st.isFinal ? 'הכתר נוסף לאלבום' : 'קלף נדיר נוסף לאלבום'} · התואר החדש ${g('שלך', 'שלך')}: <strong>${bossTitle(st.cat)}</strong>` : ''}</p>`
            : `<p>עוד קצת תרגול ${g('ותנצח', 'ותנצחי')} אותו! המילים שטעית בהן מחכות ב"התיקון שלי".</p>`}
        <div class="fx-btn-row">
            ${won ? '' : `<button class="fx-btn" onclick="startBossBattle('${st.cat}')">⚔️ עוד ניסיון</button>`}
            <button class="fx-btn ${won ? '' : 'fx-btn-light'}" onclick="openMap()">🗺️ למפה</button>
        </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// 3. חנוכה
// ---------------------------------------------------------------------------
async function openHanukkah() {
    if (!HOME || !HOME.hanukkah) await renderHome();
    const h = HOME && HOME.hanukkah;
    if (!h) return showToast('חנוכה נגמר – נתראה בשנה הבאה 🕎');
    // 8 נרות + שמש באמצע; הנרות נדלקים מימין
    const candles = [];
    for (let i = 0; i < 8; i++) candles.push(`<span class="fx-candle ${i < h.candles ? 'lit' : ''}"></span>`);
    candles.splice(4, 0, '<span class="fx-candle shamash lit"></span>');
    showFxScreen('hanukkah-screen', fxHeader('🕎 חנוכה באלוף הכתיב') + `
        <div class="fx-card fx-center fx-hanukkah-card">
            <div class="fx-menorah">${candles.join('')}</div>
            <div class="fx-menorah-base"></div>
            <h2>${h.candles ? `${h.candles} ${h.candles === 1 ? 'נר דולק' : 'נרות דולקים'}!` : 'הנר הראשון מחכה לך!'}</h2>
            <p class="fx-muted">כל יום שמשחקים בחנוכה מדליק עוד נר. 8 נרות = 🪙 סביבון זהב לאלבום</p>
            ${h.golden ? '<p><strong>🪙 סביבון הזהב כבר באלבום שלך!</strong></p>' : ''}
        </div>
        <div class="fx-card fx-dreidel">
            <div class="fx-dreidel-icon"><span>${h.dreidel.letter}</span></div>
            <div style="flex:1;">
                <div class="fx-muted">הסביבון של היום בחר:</div>
                <div class="fx-big">${CAT_LETTERS[h.dreidel.cat]}</div>
                <button class="fx-btn" onclick="startGame('${h.dreidel.cat}')">לסבב של היום ◀</button>
            </div>
        </div>`);
}

// ---------------------------------------------------------------------------
// 4. החנות, חיית הכתיב ופרסים מההורים
// ---------------------------------------------------------------------------
let SHOPDATA = null;
let shopTab = 'hat';

async function openShop(tab) {
    if (tab) shopTab = tab;
    const el = showFxScreen('shop-screen', fxHeader('🛍️ החנות') + fxLoading());
    await syncStars();
    try {
        const [shop, rewards] = await Promise.all([api('/api/shop'), api('/api/rewards')]);
        SHOPDATA = { ...shop, rewards };
        setServerStars(shop.stars);
        applyEquip(shop.equip);
    } catch (err) {
        return fxError(el, err, 'openShop()');
    }
    renderShop();
}

function petHtml(pet, big = true) {
    const hat = SHOPDATA && SHOPDATA.equip.hat ? (SHOPDATA.items.find(i => i.id === SHOPDATA.equip.hat) || {}).icon : '';
    const isGlasses = SHOPDATA && SHOPDATA.equip.hat === 'hat-glasses';
    return `<div class="fx-pet ${big ? 'big' : ''} ${pet.sleeping ? 'sleeping' : ''}">
        <span class="fx-pet-body">${pet.icon}</span>
        ${hat ? `<span class="fx-pet-hat ${isGlasses ? 'glasses' : ''}">${hat}</span>` : ''}
        ${pet.sleeping ? '<span class="fx-pet-zzz">💤</span>' : ''}
    </div>`;
}

function renderShop() {
    const d = SHOPDATA;
    const pet = d.pet;
    const range = pet.nextAt ? Math.round((100 * (pet.feeds - pet.prevAt)) / (pet.nextAt - pet.prevAt)) : 100;
    const tabs = [['hat', '🎩 כובעים'], ['theme', '🎨 רקעים'], ['sound', '🔊 צלילים'], ['parents', '🎁 מההורים']]
        .map(([k, label]) => `<button class="fx-tab ${shopTab === k ? 'active' : ''}" onclick="shopTab='${k}'; renderShop()">${label}</button>`).join('');

    let body;
    if (shopTab === 'parents') {
        const r = d.rewards;
        body = r.items.length ? r.items.map(it => `<div class="fx-reward">
                <div><strong>${escapeHtml(it.title)}</strong><div class="fx-muted">${it.price} ⭐</div></div>
                ${totalStars >= it.price
                    ? `<button class="fx-btn" onclick="requestReward(${it.id}, this)">לבקש</button>`
                    : `<span class="fx-pill">עוד ${it.price - totalStars} ⭐</span>`}
            </div>`).join('')
            : '<div class="fx-muted fx-center">עוד אין פרסים מההורים. אפשר לבקש מהם להוסיף באזור ההורים 🙂</div>';
        if (r.requests.length) {
            const st = { pending: '⏳ מחכה לאישור', approved: '✅ אושר!', declined: '↩️ לא אושר (הכוכבים חזרו)' };
            body += `<div class="fx-sub-title">הבקשות שלי</div>` + r.requests.map(q => `<div class="fx-reward small"><span>${escapeHtml(q.title)}</span><span class="fx-muted">${st[q.status] || q.status}</span></div>`).join('');
        }
    } else {
        body = `<div class="fx-shop-grid">${d.items.filter(i => i.kind === shopTab).map(it => {
            const owned = d.owned.includes(it.id);
            const on = d.equip[it.kind] === it.id;
            let action;
            if (on) action = `<button class="fx-btn fx-btn-light" onclick="equipItem('${it.kind}', null)">${it.kind === 'hat' ? 'להוריד' : 'לכבות'}</button>`;
            else if (owned) action = `<button class="fx-btn" onclick="equipItem('${it.kind}', '${it.id}')">${it.kind === 'hat' ? 'ללבוש' : 'להפעיל'}</button>`;
            else action = `<button class="fx-btn ${totalStars < it.price ? 'fx-btn-light' : 'fx-btn-gold'}" ${totalStars < it.price ? 'disabled' : ''} onclick="buyItem('${it.id}', this)">${it.price} ⭐</button>`;
            return `<div class="fx-item ${on ? 'on' : ''}"><span class="fx-item-icon">${it.icon}</span><span class="fx-item-name">${escapeHtml(it.name)}</span>${action}</div>`;
        }).join('')}</div>`;
    }

    showFxScreen('shop-screen', fxHeader('🛍️ החנות') + `
        <div class="fx-card fx-pet-card">
            ${petHtml(pet)}
            <div class="fx-pet-info">
                <div class="fx-row"><strong>${escapeHtml(pet.name)}</strong><button class="fx-link" onclick="renamePet()">✏️ שם</button></div>
                <div class="fx-muted fx-small">שלב ${pet.stage} מתוך ${pet.stages} · ${escapeHtml(pet.stageName)}</div>
                <div class="fx-bar"><div style="width:${range}%"></div></div>
                <div class="fx-small fx-muted">${pet.sleeping ? `💤 ${escapeHtml(pet.name)} ישן... משחק היום יעיר אותו` : pet.nextAt ? `עוד ${pet.nextAt - pet.feeds} ארוחות לשלב הבא` : 'הגיע לשלב הכי גבוה! 🏆'}</div>
                <button class="fx-btn fx-btn-gold" ${totalStars < pet.feedPrice ? 'disabled' : ''} onclick="feedPet(this)">🍖 להאכיל · ${pet.feedPrice} ⭐</button>
            </div>
        </div>
        <div class="fx-tabs">${tabs}</div>
        <div class="fx-card">${body}</div>`);
}

async function buyItem(id, btn) {
    setBusy(btn, true, '...');
    await syncStars();
    try {
        const res = await api('/api/shop/buy', { body: { id } });
        SHOPDATA.owned = res.owned;
        SHOPDATA.equip = res.equip;
        setServerStars(res.stars);
        applyEquip(res.equip);
        playSound('victory');
        launchConfetti();
        renderShop();
    } catch (err) {
        showToast('⚠️ ' + err.message);
        setBusy(btn, false);
    }
}

async function equipItem(kind, id) {
    try {
        const res = await api('/api/shop/equip', { body: { kind, id } });
        SHOPDATA.equip = res.equip;
        applyEquip(res.equip);
        if (kind === 'sound' && id) playSound('correct');
        renderShop();
    } catch (err) {
        showToast('⚠️ ' + err.message);
    }
}

async function feedPet(btn) {
    setBusy(btn, true, 'מאכיל...');
    await syncStars();
    try {
        const res = await api('/api/pet/feed', { body: {} });
        SHOPDATA.pet = { ...res.pet, sleeping: false };
        setServerStars(res.stars);
        if (res.grew) {
            playSound('victory');
            launchConfetti();
            showToast(`🎉 ${res.pet.name} גדל! עכשיו הוא ${res.pet.stageName} ${res.pet.icon}`);
        } else {
            playSound('correct');
            showToast(`😋 ${res.pet.name} אכל בתיאבון!`);
        }
        renderShop();
    } catch (err) {
        showToast('⚠️ ' + err.message);
        setBusy(btn, false);
    }
}

async function renamePet() {
    const name = prompt('איך קוראים לחיה שלך?', SHOPDATA.pet.name);
    if (!name || !name.trim()) return;
    try {
        const res = await api('/api/pet/name', { body: { name } });
        SHOPDATA.pet.name = res.name;
        renderShop();
    } catch (err) {
        showToast('⚠️ ' + err.message);
    }
}

async function requestReward(id, btn) {
    const item = SHOPDATA.rewards.items.find(i => i.id === id);
    if (!item || !confirm(`לבקש "${item.title}" ב-${item.price} כוכבים? ההורים יאשרו את הבקשה.`)) return;
    setBusy(btn, true, '...');
    await syncStars();
    try {
        const res = await api(`/api/rewards/${id}/request`, { body: {} });
        setServerStars(res.stars);
        SHOPDATA.rewards = await api('/api/rewards');
        playSound('victory');
        showToast('📨 הבקשה נשלחה להורים!');
        renderShop();
    } catch (err) {
        showToast('⚠️ ' + err.message);
        setBusy(btn, false);
    }
}

// ---------------------------------------------------------------------------
// 5. אלבום הקלפים
// ---------------------------------------------------------------------------
let ALBUM = null;
let albumTab = 'ahe';

async function openAlbum(tab) {
    if (tab) albumTab = tab;
    const el = showFxScreen('album-screen', fxHeader('🃏 האלבום שלי') + fxLoading());
    try {
        ALBUM = await api('/api/album');
    } catch (err) {
        return fxError(el, err, 'openAlbum()');
    }
    renderAlbum();
}

function renderAlbum() {
    const a = ALBUM;
    const tabs = [...CATEGORY_KEYS.map(k => [k, `${CAT_LETTERS[k]} (${a.categories[k].cards.length})`]), ['special', `⭐ מיוחדים (${a.specials.length})`]]
        .map(([k, label]) => `<button class="fx-tab ${albumTab === k ? 'active' : ''}" onclick="albumTab='${k}'; renderAlbum()">${label}</button>`).join('');
    let grid;
    if (albumTab === 'special') {
        grid = a.specials.length ? a.specials.map(s => s.kind === 'boss'
            ? `<div class="fx-acard rare boss">${monsterSvg(s.color, 54)}<strong>${escapeHtml(s.name)}</strong><span>בוס שנוצח</span></div>`
            : `<div class="fx-acard gold"><span class="fx-acard-icon">🪙</span><strong>${escapeHtml(s.name)}</strong><span>חנוכה</span></div>`).join('')
            : '<div class="fx-muted fx-center" style="grid-column:1/-1;">מנצחים בוסים במפה ואוספים קלפים מיוחדים!</div>';
    } else {
        const c = a.categories[albumTab];
        const label = { gold: 'זהב · הייתה טעות שלי', rare: 'נדיר', common: 'רגיל' };
        const cards = c.cards.map(k => `<div class="fx-acard ${k.rarity}">${k.rarity === 'gold' ? '<span class="fx-acard-icon">⭐</span>' : k.rarity === 'rare' ? '<span class="fx-acard-icon">✨</span>' : ''}<strong>${escapeHtml(k.word)}</strong><span>${label[k.rarity]}</span></div>`);
        const almost = Array.from({ length: Math.min(c.almost, 9) }, () => '<div class="fx-acard almost"><strong>?</strong><span>כמעט! עוד יום אחד</span></div>');
        const lockedCount = Math.max(0, Math.min(6, c.total - c.cards.length - c.almost));
        const locked = Array.from({ length: lockedCount }, () => '<div class="fx-acard locked"><strong>?</strong></div>');
        grid = [...cards, ...almost, ...locked].join('') || '<div class="fx-muted">עוד אין קלפים</div>';
    }
    showFxScreen('album-screen', fxHeader('🃏 האלבום שלי') + `
        <div class="fx-card fx-row"><strong>${a.count + a.specials.length} קלפים באלבום</strong><span class="fx-muted fx-small">${albumTab !== 'special' ? `${a.categories[albumTab].cards.length} מתוך ${a.categories[albumTab].total}` : ''}</span></div>
        <div class="fx-tabs fx-tabs-scroll">${tabs}</div>
        <div class="fx-album-grid">${grid}</div>
        <div class="fx-card fx-small"><strong>איך מקבלים קלף?</strong><br>צודקים במילה בשני ימים שונים, והיא נכנסת לאלבום. מילה שהייתה פעם טעות ${g('שלך', 'שלך')} הופכת לקלף זהב ⭐</div>`);
}

// ---------------------------------------------------------------------------
// 6. סבב בזק
// ---------------------------------------------------------------------------
let SPEED = null;

async function startSpeed() {
    const el = showFxScreen('speed-screen', fxHeader('⚡ סבב בזק') + fxLoading('מכין מילים...'));
    let data;
    try {
        data = await api('/api/speed/round');
    } catch (err) {
        return fxError(el, err, 'startSpeed()');
    }
    if (SPEED && SPEED.timer) clearInterval(SPEED.timer);
    SPEED = { items: data.items, i: 0, score: 0, best: data.best, total: data.seconds, left: data.seconds, missed: [], timer: null, locked: false };
    el.innerHTML = fxHeader('⚡ סבב בזק') + `<div class="fx-card fx-center fx-result">
        <div class="fx-huge">⚡</div>
        <h2>60 שניות!</h2>
        <p>מילה מופיעה – היא כתובה נכון או לא?<br>${g('לחץ', 'לחצי')} על הכפתור, או ${g('החלק', 'החליקי')} ימינה (נכון) ושמאלה (שגוי).</p>
        <p class="fx-muted">השיא ${g('שלך', 'שלך')}: <strong>${SPEED.best}</strong></p>
        <button class="fx-btn fx-btn-big" onclick="runSpeed()">מתחילים!</button>
    </div>`;
}

function runSpeed() {
    const el = fxScreen('speed-screen');
    el.innerHTML = fxHeader('⚡ סבב בזק') + `
        <div class="fx-speed-top">
            <div class="fx-timer" id="speed-timer"><span id="speed-left">${SPEED.left}</span></div>
            <div class="fx-center"><div class="fx-huge" id="speed-score">0</div><div class="fx-small">נכונות</div></div>
            <div class="fx-center fx-small">שיא<br><strong>${SPEED.best}</strong></div>
        </div>
        <div class="fx-speed-stage"><div class="fx-speed-card" id="speed-card"></div></div>
        <div class="fx-speed-btns">
            <button class="fx-speed-yes" onclick="speedAnswer(true)">נכון ✓</button>
            <button class="fx-speed-no" onclick="speedAnswer(false)">✗ שגוי</button>
        </div>`;
    renderSpeedCard();
    bindSwipe(document.getElementById('speed-card'));
    SPEED.timer = setInterval(() => {
        SPEED.left--;
        const t = document.getElementById('speed-left');
        if (t) t.textContent = SPEED.left;
        const ring = document.getElementById('speed-timer');
        if (ring) ring.style.setProperty('--p', `${(100 * SPEED.left) / SPEED.total}%`);
        if (SPEED.left <= 0) endSpeed();
    }, 1000);
}

function renderSpeedCard(flash) {
    const card = document.getElementById('speed-card');
    if (!card) return;
    const it = SPEED.items[SPEED.i];
    card.className = 'fx-speed-card' + (flash ? ` ${flash}` : '');
    card.innerHTML = it ? `<span class="fx-small fx-muted">כתוב נכון?</span><span class="fx-speed-word">${escapeHtml(it.shown)}</span>` : '';
}

function bindSwipe(card) {
    let x0 = null;
    card.addEventListener('pointerdown', (e) => { x0 = e.clientX; });
    card.addEventListener('pointerup', (e) => {
        if (x0 === null) return;
        const dx = e.clientX - x0;
        x0 = null;
        if (Math.abs(dx) > 50) speedAnswer(dx > 0);
    });
}

function speedAnswer(saysCorrect) {
    if (!SPEED || SPEED.locked || SPEED.left <= 0) return;
    const it = SPEED.items[SPEED.i];
    if (!it) return endSpeed();
    const right = saysCorrect === it.correct;
    if (right) {
        SPEED.score++;
        playSound('correct');
    } else {
        playSound('wrong');
        if (!SPEED.missed.includes(it.word)) SPEED.missed.push(it.word);
    }
    document.getElementById('speed-score').textContent = SPEED.score;
    const card = document.getElementById('speed-card');
    if (!right) {
        // מראים לרגע את הכתיב הנכון
        SPEED.locked = true;
        card.className = 'fx-speed-card wrong';
        card.innerHTML = `<span class="fx-small">${it.correct ? 'דווקא נכון!' : 'הכתיב הנכון:'}</span><span class="fx-speed-word">${escapeHtml(it.word)}</span>`;
        setTimeout(() => { SPEED.locked = false; SPEED.i++; renderSpeedCard(); }, 900);
    } else {
        SPEED.i++;
        renderSpeedCard('right');
    }
    if (SPEED.i >= SPEED.items.length) endSpeed();
}

async function endSpeed() {
    if (!SPEED || SPEED.ended) return;
    SPEED.ended = true;
    clearInterval(SPEED.timer);
    const el = fxScreen('speed-screen');
    el.innerHTML = fxHeader('⚡ סבב בזק') + fxLoading('סופר נקודות...');
    let res = {};
    try {
        res = await api('/api/speed/result', { body: { score: SPEED.score, missed: SPEED.missed } });
        setServerStars(res.stars);
        if (res.mistakes) setMistakes(res.mistakes);
    } catch (err) {
        showToast('⚠️ ' + err.message);
    }
    if (res.isRecord) {
        playSound('victory');
        launchConfetti();
    }
    el.innerHTML = fxHeader('⚡ סבב בזק') + `<div class="fx-card fx-center fx-result">
        <div class="fx-huge">${SPEED.score}</div>
        <h2>${res.isRecord ? '🏆 שיא חדש!' : 'תשובות נכונות'}</h2>
        <p class="fx-muted">השיא ${g('שלך', 'שלך')}: ${res.best ?? SPEED.best}${res.starsAdded ? ` · +${res.starsAdded} ⭐` : ''}</p>
        ${SPEED.missed.length ? `<div class="fx-sub-title">לחזור עליהן (נשמרו ב"התיקון שלי"):</div>
            <div class="fx-chips">${SPEED.missed.map(w => `<span class="fx-chip">${escapeHtml(w)}</span>`).join('')}</div>` : '<p>בלי אף טעות! 🌟</p>'}
        <div class="fx-btn-row"><button class="fx-btn" onclick="startSpeed()">⚡ עוד סבב</button><button class="fx-btn fx-btn-light" onclick="showMenu()">🏠 בית</button></div>
    </div>`;
}

// ---------------------------------------------------------------------------
// 7. הכתבה
// ---------------------------------------------------------------------------
let DICT = null;

async function startDictation() {
    const el = showFxScreen('dictation-screen', fxHeader('🎧 הכתבה') + fxLoading('מכין משפטים...'));
    try {
        const data = await api('/api/dictation');
        DICT = { sentences: data.sentences, engine: data.engine, i: 0, correct: 0, total: 0, perfect: 0, checked: false };
    } catch (err) {
        return fxError(el, err, 'startDictation()');
    }
    renderDictation();
    setTimeout(() => speakDictation(), 500);
}

function speakDictation(rate = 0.85) {
    const s = DICT && DICT.sentences[DICT.i];
    if (!s) return;
    if (!('speechSynthesis' in window)) {
        showToast('🔇 הדפדפן לא יודע להקריא. אפשר לבקש ממישהו להקריא את המשפט');
        const peek = document.getElementById('dict-peek');
        if (peek) peek.classList.remove('hidden');
        return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(s.spoken || s.text);
    u.lang = 'he-IL';
    const voice = window.speechSynthesis.getVoices().find(v => v.lang && v.lang.toLowerCase().startsWith('he'));
    if (voice) u.voice = voice;
    u.rate = rate;
    window.speechSynthesis.speak(u);
}

function renderDictation() {
    const s = DICT.sentences[DICT.i];
    showFxScreen('dictation-screen', fxHeader('🎧 הכתבה') + `
        <div class="fx-card fx-row"><strong>משפט ${DICT.i + 1} מתוך ${DICT.sentences.length}</strong><span class="fx-muted fx-small">${DICT.engine === 'ai' ? '✨ משפטים עם המילים שלך' : '📚 משפטים מהסיפורים'}</span></div>
        <div class="fx-dict-play">
            <button class="fx-play" onclick="speakDictation()" aria-label="להשמיע שוב">🔊</button>
            <button class="fx-btn fx-btn-light" onclick="speakDictation(0.55)">🐢 לאט יותר</button>
        </div>
        <div id="dict-peek" class="fx-card fx-small hidden">המשפט (לקריאה בקול על ידי מבוגר): <strong>${escapeHtml(s.text)}</strong></div>
        <div class="fx-card">
            <label class="fx-muted fx-small" for="dict-input">${g('כתוב', 'כתבי')} את מה ${g('ששמעת', 'ששמעת')}:</label>
            <textarea id="dict-input" class="fx-textarea" dir="rtl" rows="3" autocomplete="off" spellcheck="false"></textarea>
            <button class="fx-btn fx-btn-big" id="dict-check-btn" onclick="checkDictation(this)">בדיקה ✓</button>
        </div>
        <div id="dict-result"></div>`);
    setTimeout(() => { const t = document.getElementById('dict-input'); if (t) t.focus(); }, 80);
}

async function checkDictation(btn) {
    const typed = document.getElementById('dict-input').value.trim();
    if (!typed) return showToast(`✍️ ${g('כתוב', 'כתבי')} קודם את המשפט`);
    setBusy(btn, true, 'בודק...');
    let res;
    try {
        res = await api('/api/dictation/check', { body: { text: DICT.sentences[DICT.i].text, typed } });
    } catch (err) {
        setBusy(btn, false);
        return showToast('⚠️ ' + err.message);
    }
    btn.classList.add('hidden');
    document.getElementById('dict-input').disabled = true;
    DICT.correct += res.correct;
    DICT.total += res.total;
    if (res.perfect) DICT.perfect++;
    if (res.mistakes) setMistakes(res.mistakes);
    addStars(res.perfect ? 3 : 1);
    playSound(res.perfect ? 'victory' : res.correct >= res.total - 1 ? 'correct' : 'wrong');
    if (res.perfect) launchConfetti();
    const last = DICT.i >= DICT.sentences.length - 1;
    document.getElementById('dict-result').innerHTML = `<div class="fx-card">
        <strong>${res.perfect ? '🌟 מושלם! +3 ⭐' : `${res.correct} מתוך ${res.total} מילים נכונות · +1 ⭐`}</strong>
        <div class="fx-chips">${res.words.map(w => w.ok
            ? `<span class="fx-chip ok">${escapeHtml(w.expected)}</span>`
            : `<span class="fx-chip bad">${w.typed ? `<s>${escapeHtml(w.typed)}</s> ← ` : '(חסר) '}${escapeHtml(w.expected)}</span>`).join('')}</div>
        ${res.saved ? `<div class="fx-small fx-muted">🎯 ${res.saved === 1 ? 'מילה אחת נכנסה' : res.saved + ' מילים נכנסו'} ל"התיקון שלי"</div>` : ''}
        <button class="fx-btn fx-btn-big" onclick="${last ? 'endDictation()' : 'DICT.i++; renderDictation(); setTimeout(speakDictation, 300)'}">${last ? 'סיום 🏁' : 'למשפט הבא ◀'}</button>
    </div>`;
}

function endDictation() {
    showFxScreen('dictation-screen', fxHeader('🎧 הכתבה') + `<div class="fx-card fx-center fx-result">
        <div class="fx-huge">🎧</div>
        <h2>${DICT.correct} מתוך ${DICT.total} מילים נכונות</h2>
        <p>${DICT.perfect} משפטים מושלמים</p>
        <div class="fx-btn-row"><button class="fx-btn" onclick="startDictation()">🎧 עוד הכתבה</button><button class="fx-btn fx-btn-light" onclick="showMenu()">🏠 בית</button></div>
    </div>`);
}

// ---------------------------------------------------------------------------
// 8. מכונת השורשים
// ---------------------------------------------------------------------------
let ROOT = null;

async function startRoots(next = 0) {
    const el = showFxScreen('roots-screen', fxHeader('🌳 מכונת השורשים') + fxLoading());
    try {
        ROOT = await api('/api/roots/today?next=' + next);
    } catch (err) {
        return fxError(el, err, 'startRoots()');
    }
    ROOT.next = next;
    ROOT.found = [];
    ROOT.detDone = false;
    ROOT.feedback = '';
    renderRoots();
}

function renderRoots() {
    const r = ROOT;
    const slots = Array.from({ length: Math.max(0, r.goal - r.found.length) }, () => '<span class="fx-chip empty">?</span>').join('');
    const det = r.detective;
    showFxScreen('roots-screen', fxHeader('🌳 מכונת השורשים') + `
        <div class="fx-card fx-center">
            <div class="fx-muted fx-small">השורש של היום</div>
            <div class="fx-root">${r.root.map(l => `<span>${l}</span>`).join('<i>-</i>')}</div>
        </div>
        <div class="fx-card">
            <div class="fx-row"><strong>מילים מהמשפחה</strong><span class="fx-muted">${r.found.length} מתוך ${r.goal}</span></div>
            <div class="fx-chips">${r.found.map(w => `<span class="fx-chip ok">${escapeHtml(w)}</span>`).join('')}${slots}</div>
            <div class="fx-inline">
                <input id="root-input" class="fx-input" dir="rtl" autocomplete="off" placeholder="עוד מילה מהמשפחה..." onkeydown="if(event.key==='Enter'){event.preventDefault();checkRootWord();}">
                <button class="fx-btn" id="root-check-btn" onclick="checkRootWord()">בדיקה</button>
            </div>
            <div id="root-feedback" class="fx-small">${r.feedback}</div>
        </div>
        ${det ? `<div class="fx-card">
            <strong>🕵️ בלש המשפחות</strong>
            <p class="fx-center fx-big" style="margin:8px 0;">איך כותבים <span class="fx-q">${escapeHtml(det.display.replace('?', '_'))}</span> ?</p>
            <p class="fx-center fx-muted fx-small">רמז מהמשפחה: <strong>${escapeHtml(det.hint)}</strong></p>
            ${r.detDone ? `<p class="fx-center">✅ <strong>${escapeHtml(det.word)}</strong> · ${escapeHtml(r.tip || '')}</p>`
                : `<div class="fx-btn-row">${det.options.map(o => `<button class="fx-letter" onclick="answerRootDetective('${o}', this)">${o}</button>`).join('')}</div>`}
        </div>` : ''}
        <div class="fx-btn-row">
            <button class="fx-btn fx-btn-light" onclick="startRoots(${r.next + 1})">🔄 שורש אחר</button>
            <button class="fx-btn" onclick="finishRoots(this)">סיימתי ✓</button>
        </div>`);
    setTimeout(() => { const i = document.getElementById('root-input'); if (i && r.found.length < r.goal) i.focus(); }, 60);
}

async function checkRootWord() {
    const input = document.getElementById('root-input');
    const word = (input.value || '').trim();
    if (!word) return;
    if (ROOT.found.includes(word)) return showToast('את המילה הזו כבר מצאת 🙂');
    const btn = document.getElementById('root-check-btn');
    setBusy(btn, true, '...');
    let res;
    try {
        res = await api('/api/roots/check', { body: { id: ROOT.id, word } });
    } catch (err) {
        setBusy(btn, false);
        return showToast('⚠️ ' + err.message);
    }
    if (res.ok) {
        ROOT.found.push(res.word);
        playSound('correct');
        ROOT.feedback = `✅ <strong>${escapeHtml(res.word)}</strong> מהמשפחה!${res.explanation ? ' ' + escapeHtml(res.explanation) : ''}`;
        if (ROOT.found.length === ROOT.goal) {
            launchConfetti();
            ROOT.feedback = `🏆 מצאת ${ROOT.goal} מילים מהמשפחה! אפשר להמשיך או ללחוץ "סיימתי"`;
        }
    } else {
        playSound('wrong');
        ROOT.feedback = res.reason === 'spelling'
            ? `✍️ "${escapeHtml(res.word)}" לא כתובה נכון – ${g('בדוק', 'בדקי')} את הכתיב`
            : `🤔 "${escapeHtml(res.word)}" לא נראית מהמשפחה של ${ROOT.root.join('-')}${res.explanation ? '. ' + escapeHtml(res.explanation) : ''}`;
    }
    renderRoots();
}

function answerRootDetective(letter, btn) {
    const det = ROOT.detective;
    if (letter === det.answer) {
        ROOT.detDone = true;
        playSound('correct');
        renderRoots();
    } else {
        playSound('wrong');
        btn.classList.add('anim-shake', 'wrong');
        showToast(`💡 ${g('תסתכל', 'תסתכלי')} על "${det.hint}" – איזו אות יש שם?`);
    }
}

async function finishRoots(btn) {
    setBusy(btn, true, '...');
    try {
        const res = await api('/api/roots/done', { body: { found: ROOT.found.length, detective: ROOT.detDone } });
        setServerStars(res.stars);
        if (res.starsAdded) {
            playSound('victory');
            showToast(`🌳 כל הכבוד! +${res.starsAdded} ⭐`);
        }
    } catch (err) {
        showToast('⚠️ ' + err.message);
    }
    showMenu();
}

// ---------------------------------------------------------------------------
// 9. אתגר חבר
// ---------------------------------------------------------------------------
const REACTION_ICONS = { fire: '🔥', laugh: '😂', crown: '👑', wow: '😱' };
let CHALLENGES = null;

async function openChallenges() {
    const el = showFxScreen('challenge-screen', fxHeader('🤝 אתגר חבר') + fxLoading());
    try {
        CHALLENGES = await api('/api/challenges');
    } catch (err) {
        return fxError(el, err, 'openChallenges()');
    }
    el.innerHTML = fxHeader('🤝 אתגר חבר') + `
        <div class="fx-card">
            <strong>🎯 ליצור אתגר</strong>
            <p class="fx-small fx-muted">${g('תשחק', 'תשחקי')} 10 מילים ${g('ותקבל', 'ותקבלי')} קוד. מי שמקליד את הקוד מקבל בדיוק את אותן מילים – ורואים מי ניצח!</p>
            <button class="fx-btn fx-btn-big" onclick="createChallenge(this)">ליצור אתגר חדש</button>
        </div>
        <div class="fx-card">
            <strong>🔑 יש לי קוד</strong>
            <div class="fx-inline">
                <input id="challenge-code" class="fx-input" dir="rtl" placeholder="למשל: דרקון-42" autocomplete="off" onkeydown="if(event.key==='Enter'){event.preventDefault();joinChallenge(document.getElementById('join-btn'));}">
                <button class="fx-btn" id="join-btn" onclick="joinChallenge(this)">לשחק</button>
            </div>
        </div>
        ${CHALLENGES.challenges.length ? `<div class="section-heading"><span>האתגרים שלי</span></div>${CHALLENGES.challenges.map(challengeCard).join('')}` : ''}
        <div class="fx-muted fx-small fx-center" style="color:#c7d2fe;">רק משפחות שקיבלו אישור למשחק · בלי צ'אט, רק תגובות מוכנות</div>`;
}

function challengeCard(ch) {
    const me = CHALLENGES ? CHALLENGES.me : ME.child.id;
    const rows = ch.results.map((r, i) => {
        const isMe = r.childId === me;
        const got = r.reactions.map(x => `<span title="${escapeHtml(x.name)}">${REACTION_ICONS[x.reaction] || ''}</span>`).join('');
        const react = isMe ? '' : `<div class="fx-reacts">${Object.entries(REACTION_ICONS).map(([k, ic]) =>
            `<button onclick="reactChallenge('${escapeHtml(ch.code)}', ${r.childId}, '${k}')" aria-label="תגובה">${ic}</button>`).join('')}</div>`;
        return `<div class="fx-result-row ${isMe ? 'me' : ''}">
            <span class="fx-rank">${i === 0 ? '🏆' : i + 1}</span>
            <div style="flex:1;"><strong>${escapeHtml(r.name)}${isMe ? ' (אני)' : ''}</strong><div class="fx-small fx-muted">${r.score}/${r.total} · ${fmtTime(r.ms)} ${got}</div></div>
            ${react}
        </div>`;
    }).join('') || '<div class="fx-muted fx-small">עוד אף אחד לא שיחק</div>';
    return `<div class="fx-card">
        <div class="fx-row"><strong class="fx-code">${escapeHtml(ch.code)}</strong>
            <button class="fx-link" onclick="shareChallenge('${escapeHtml(ch.code)}')">📲 לשלוח</button></div>
        ${rows}
    </div>`;
}

async function createChallenge(btn) {
    setBusy(btn, true, 'מכין מילים...');
    try {
        const ch = await api('/api/challenge', { body: { mode: currentDifficulty } });
        playChallenge(ch);
    } catch (err) {
        showToast('⚠️ ' + err.message);
        setBusy(btn, false);
    }
}

async function joinChallenge(btn) {
    const code = (document.getElementById('challenge-code').value || '').trim();
    if (!code) return showToast('🔑 מקלידים את הקוד שקיבלת');
    setBusy(btn, true, '...');
    try {
        const ch = await api('/api/challenge/' + encodeURIComponent(code));
        if (ch.played) {
            showToast('כבר שיחקת באתגר הזה – הנה התוצאות');
            return openChallenges();
        }
        playChallenge(ch);
    } catch (err) {
        showToast('⚠️ ' + err.message);
        setBusy(btn, false);
    }
}

function playChallenge(ch) {
    const prevDifficulty = currentDifficulty;
    currentDifficulty = ch.mode === 'hard' ? 'hard' : 'easy';
    const st = { score: 0, t0: Date.now() };
    window.fxRound = {
        type: 'challenge',
        onAnswer(q, ok) { if (ok) st.score++; },
        finish() {
            window.fxRound = null;
            currentDifficulty = prevDifficulty;
            finishChallenge(ch, st.score, Date.now() - st.t0);
        },
        cleanup() { currentDifficulty = prevDifficulty; }
    };
    showToast(`🤝 אתגר ${ch.code}${ch.creator && !ch.isMine ? ` של ${ch.creator}` : ''} · ${ch.mode === 'hard' ? 'מצב אלופים' : 'השלמת אות'}`);
    startGame('custom', { keepFx: true, items: ch.items, label: `🤝 אתגר ${ch.code}` });
}

async function finishChallenge(ch, score, ms) {
    const el = showFxScreen('challenge-screen', fxHeader('🤝 אתגר חבר', 'openChallenges()') + fxLoading());
    try {
        await api(`/api/challenge/${encodeURIComponent(ch.code)}/result`, { body: { score, ms } });
        CHALLENGES = await api('/api/challenges');
    } catch (err) {
        showToast('⚠️ ' + err.message);
    }
    const mine = (CHALLENGES && CHALLENGES.challenges.find(c => c.code === ch.code)) || { code: ch.code, results: [] };
    if (score >= 8) {
        playSound('victory');
        launchConfetti();
    }
    el.innerHTML = fxHeader('🤝 אתגר חבר', 'openChallenges()') + `
        <div class="fx-speed-top">
            <div class="fx-card fx-center" style="flex:1;"><div class="fx-huge">${score}/${ch.items.length}</div><div class="fx-small">מילים נכונות</div></div>
            <div class="fx-card fx-center" style="flex:1;"><div class="fx-huge">${fmtTime(ms)}</div><div class="fx-small">זמן</div></div>
        </div>
        ${ch.isMine || !ch.creator ? `<div class="fx-card fx-center">
            <div class="fx-muted fx-small">מי שמקליד את הקוד מקבל בדיוק את אותן מילים</div>
            <div class="fx-code-big">${escapeHtml(ch.code)}</div>
            <button class="fx-btn fx-btn-big" onclick="shareChallenge('${escapeHtml(ch.code)}')">📲 לשלוח לחבר</button>
        </div>` : ''}
        ${challengeCard(mine)}`;
}

function shareChallenge(code) {
    const msg = `🏆 אתגר באלוף הכתיב! הקוד שלי: ${code}\nנכנסים למשחק ← "אתגר חבר" ← מקלידים את הקוד. ננסה לנצח? 😉`;
    if (navigator.share) {
        navigator.share({ title: 'אתגר באלוף הכתיב', text: msg }).catch(() => {});
    } else {
        window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
    }
}

async function reactChallenge(code, to, reaction) {
    try {
        await api(`/api/challenge/${encodeURIComponent(code)}/react`, { body: { to, reaction } });
        playSound('soft');
        showToast(`${REACTION_ICONS[reaction]} נשלח!`);
        openChallenges();
    } catch (err) {
        showToast('⚠️ ' + err.message);
    }
}
