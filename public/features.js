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
    const pack = SOUND_PACKS[EQUIP.sound];
    if (!pack || !soundEnabled) return _fxOrigPlaySound(type, level);
    initAudio();
    if (!audioCtx || !pack[type]) return _fxOrigPlaySound(type, level);
    pack[type](1 + Math.min(level, 10) * 0.05);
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
    if (kind.startsWith('b-') && window.bStartGame) return bStartGame(kind.slice(2));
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
    // מסלול מתחילים (כיתה א') מקבל מסך בית משלו
    const beginner = ME.child.track === 'beginner' && window.bHomeHtml;
    document.body.classList.toggle('track-beginner', Boolean(beginner));
    box.innerHTML = beginner ? bHomeHtml(HOME) : homeHtml(HOME);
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
        ['🛍️', 'החנות', 'openShop()', 'pet', h.pet ? petSvg({ stage: h.pet.stage, skin: h.equip.skin, equip: h.equip, size: 42, animate: false, sleeping: h.pet.sleeping }) : ''],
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
let shopTry = null; // פריט שמודדים לפני קנייה: { kind, id }

const SHOP_TABS = [
    ['hat', '🎩 כובעים'], ['face', '👓 פנים'], ['neck', '🎀 צוואר'], ['skin', '🎨 צבע'],
    ['theme', '🌄 רקע'], ['sound', '🔊 צלילים'], ['confetti', '🎉 קונפטי'], ['parents', '🎁 מההורים']
];
const WEARABLE = ['hat', 'face', 'neck', 'skin'];

async function openShop(tab) {
    if (tab) shopTab = tab;
    shopTry = null;
    const el = showFxScreen('shop-screen', fxHeader('🛍️ החנות') + fxLoading());
    el.classList.add('fx-shop-screen');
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

// הדרקון עם מה שלובשים עכשיו (+ פריט שמודדים)
function shopLook() {
    const eq = { ...SHOPDATA.equip };
    if (shopTry && WEARABLE.includes(shopTry.kind)) eq[shopTry.kind] = shopTry.id;
    return eq;
}

function petProgress(pet) {
    return pet.nextAt ? (pet.feeds - pet.prevAt) / (pet.nextAt - pet.prevAt) : 1;
}

function renderShop() {
    const d = SHOPDATA;
    const pet = d.pet;
    const look = shopLook();
    const range = Math.round(100 * petProgress(pet));
    const tabs = SHOP_TABS.map(([k, label]) => `<button class="fx-tab ${shopTab === k ? 'active' : ''}" onclick="shopTab='${k}'; renderShop()">${label}</button>`).join('');
    const tryItem = shopTry && d.items.find(i => i.id === shopTry.id);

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
        body = `<div class="fx-card">${body}</div>`;
    } else {
        const items = d.items.filter(i => i.kind === shopTab);
        // צבע ברירת המחדל (ירוק) תמיד שלך
        if (shopTab === 'skin') items.unshift({ id: 'skin-green', kind: 'skin', name: 'ירוק', price: 0, free: true });
        body = `<div class="fx-shop-grid3">${items.map(it => shopCard(it, pet)).join('')}</div>`;
    }

    showFxScreen('shop-screen', fxHeader('🛍️ החנות') + `
        <div class="fx-card fx-pet-card">
            <div class="fx-pet-stage" id="pet-stage" onclick="petPoke()">${petSvg({ stage: pet.stage, skin: look.skin, equip: look, sleeping: pet.sleeping, size: 132, progress: petProgress(pet) })}</div>
            <div class="fx-pet-info">
                <div class="fx-row"><strong>${escapeHtml(pet.name)}</strong><button class="fx-link" onclick="renamePet()">✏️ שם</button></div>
                ${tryItem ? `<div class="fx-try">👀 מודד: <strong>${escapeHtml(tryItem.name)}</strong>
                        <div class="fx-btn-row" style="justify-content:flex-start; margin-top:6px;">
                            <button class="fx-btn fx-btn-gold" ${totalStars < tryItem.price ? 'disabled' : ''} onclick="buyItem('${tryItem.id}', this)">לקנות · ${tryItem.price} ⭐</button>
                            <button class="fx-btn fx-btn-light" onclick="shopTry=null; renderShop(); applyEquip(SHOPDATA.equip)">ביטול</button>
                        </div></div>`
                    : `<div class="fx-muted fx-small">שלב ${pet.stage} מתוך ${pet.stages} · ${escapeHtml(pet.stageName)}</div>
                <div class="fx-bar"><div style="width:${range}%"></div></div>
                <div class="fx-small fx-muted">${pet.sleeping ? `💤 ${escapeHtml(pet.name)} ישן... משחק היום יעיר אותו` : pet.nextAt ? `עוד ${pet.nextAt - pet.feeds} ארוחות לשלב הבא` : 'הגיע לשלב הכי גבוה! 🏆'}</div>
                <button class="fx-btn fx-btn-gold" ${totalStars < pet.feedPrice ? 'disabled' : ''} onclick="feedPet(this)">🍖 להאכיל · ${pet.feedPrice} ⭐</button>`}
            </div>
        </div>
        <div class="fx-tabs fx-tabs-scroll">${tabs}</div>
        <div class="fx-shop-scroll">${body}</div>`).classList.add('fx-shop-screen');
}

function shopCard(it, pet) {
    const d = SHOPDATA;
    const owned = it.free || d.owned.includes(it.id);
    const on = it.free ? !d.equip.skin : d.equip[it.kind] === it.id;
    const trying = shopTry && shopTry.id === it.id;
    let pic;
    if (WEARABLE.includes(it.kind)) {
        const eq = { skin: it.kind === 'skin' ? it.id : d.equip.skin };
        if (it.kind !== 'skin') eq[it.kind] = it.id;
        pic = petSvg({ stage: Math.max(pet.stage, 3), skin: eq.skin, equip: eq, size: 74, animate: false });
    } else if (it.kind === 'theme') {
        pic = `<span class="fx-swatch ${it.id}"></span>`;
    } else {
        pic = `<span class="fx-item-icon">${it.icon}</span><span class="fx-play-mini">▶</span>`;
    }
    let action;
    if (on) action = `<button class="fx-btn fx-btn-light fx-btn-sm" onclick="event.stopPropagation(); equipItem('${it.kind}', null)">${it.free ? '✓ פעיל' : WEARABLE.includes(it.kind) ? 'להוריד' : 'לכבות'}</button>`;
    else if (owned) action = `<button class="fx-btn fx-btn-sm" onclick="event.stopPropagation(); equipItem('${it.kind}', ${it.free ? 'null' : `'${it.id}'`})">${WEARABLE.includes(it.kind) ? 'ללבוש' : 'להפעיל'}</button>`;
    else action = `<button class="fx-btn fx-btn-sm ${totalStars < it.price ? 'fx-btn-light' : 'fx-btn-gold'}" ${totalStars < it.price ? 'disabled' : ''} onclick="event.stopPropagation(); buyItem('${it.id}', this)">${it.price} ⭐</button>`;
    return `<div class="fx-item ${on ? 'on' : ''} ${trying ? 'trying' : ''}" onclick="previewItem('${it.kind}', '${it.id}')">
        <div class="fx-item-pic">${pic}</div>
        <span class="fx-item-name">${escapeHtml(it.name)}</span>
        ${action}
    </div>`;
}

// לחיצה על פריט: מודדים על הדרקון / משמיעים / מראים קונפטי / מחליפים רקע לרגע
function previewItem(kind, id) {
    if (kind === 'sound') {
        const prev = EQUIP.sound;
        EQUIP.sound = id;
        playSound('correct', 2);
        setTimeout(() => playSound('victory'), 450);
        setTimeout(() => { EQUIP.sound = prev; }, 1400);
        return;
    }
    if (kind === 'confetti') {
        const prev = EQUIP.confetti;
        EQUIP.confetti = id;
        launchConfetti();
        EQUIP.confetti = prev;
        return;
    }
    const owned = id === 'skin-green' || SHOPDATA.owned.includes(id);
    if (owned && SHOPDATA.equip[kind] !== id) return equipItem(kind, id === 'skin-green' ? null : id);
    if (owned) return;
    shopTry = { kind, id };
    if (kind === 'theme') applyEquip({ ...SHOPDATA.equip, theme: id });
    renderShop();
    if (WEARABLE.includes(kind)) petPoke(true);
}

// ליטוף: הדרקון קופץ ולבבות עולים
function petPoke(quiet) {
    const stage = document.getElementById('pet-stage');
    if (!stage) return;
    stage.classList.remove('jump');
    void stage.offsetWidth;
    stage.classList.add('jump');
    if (!quiet) playSound('soft');
    floatHearts(stage, quiet ? ['✨'] : ['💖', '💛', '💜']);
}

function floatHearts(el, icons) {
    icons.forEach((ic, i) => {
        const h = document.createElement('span');
        h.className = 'fx-heart';
        h.textContent = ic;
        h.style.setProperty('--dx', `${(i - (icons.length - 1) / 2) * 34}px`);
        h.style.animationDelay = `${i * 0.12}s`;
        el.appendChild(h);
        setTimeout(() => h.remove(), 1500);
    });
}

async function buyItem(id, btn) {
    setBusy(btn, true, '...');
    await syncStars();
    try {
        const res = await api('/api/shop/buy', { body: { id } });
        SHOPDATA.owned = res.owned;
        SHOPDATA.equip = res.equip;
        shopTry = null;
        setServerStars(res.stars);
        applyEquip(res.equip);
        playSound('victory');
        launchConfetti();
        renderShop();
        petPoke(true);
    } catch (err) {
        showToast('⚠️ ' + err.message);
        setBusy(btn, false);
    }
}

async function equipItem(kind, id) {
    try {
        const res = await api('/api/shop/equip', { body: { kind, id } });
        SHOPDATA.equip = res.equip;
        shopTry = null;
        applyEquip(res.equip);
        if (kind === 'sound' && id) playSound('correct', 2);
        if (kind === 'confetti' && id) launchConfetti();
        renderShop();
        if (WEARABLE.includes(kind)) petPoke(true);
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
        renderShop();
        const stage = document.getElementById('pet-stage');
        if (res.grew) {
            playSound('victory');
            launchConfetti();
            showToast(`🎉 ${res.pet.name} גדל! עכשיו הוא ${res.pet.stageName}`);
        } else {
            playSound('correct', 3);
        }
        if (stage) {
            stage.classList.add('jump');
            floatHearts(stage, ['🍖', '😋', '💖']);
        }
    } catch (err) {
        showToast('⚠️ ' + err.message);
        setBusy(btn, false);
    }
}

async function renamePet() {
    const name = prompt('איך קוראים לדרקון שלך?', SHOPDATA.pet.name);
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
// חבילות צלילים מהחנות (מנגנון צלילים קטן ב-WebAudio)
// ---------------------------------------------------------------------------
function sfxTone(freq, at, dur, { type = 'sine', vol = 0.12, slide = null, vibrato = 0 } = {}) {
    const t = audioCtx.currentTime + at;
    const o = audioCtx.createOscillator();
    const gn = audioCtx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
    if (vibrato) {
        const lfo = audioCtx.createOscillator();
        const lg = audioCtx.createGain();
        lfo.frequency.value = 18;
        lg.gain.value = vibrato;
        lfo.connect(lg);
        lg.connect(o.frequency);
        lfo.start(t);
        lfo.stop(t + dur);
    }
    gn.gain.setValueAtTime(0.0001, t);
    gn.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(gn);
    gn.connect(audioCtx.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
}

function sfxNoise(at, dur, { vol = 0.15, freq = 1800 } = {}) {
    const t = audioCtx.currentTime + at;
    const len = Math.floor(audioCtx.sampleRate * dur);
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = freq;
    const gn = audioCtx.createGain();
    gn.gain.value = vol;
    src.connect(filter);
    filter.connect(gn);
    gn.connect(audioCtx.destination);
    src.start(t);
}

const SOUND_PACKS = {
    'sound-8bit': {
        correct: (u) => [523, 659, 784].forEach((f, i) => sfxTone(f * u, i * 0.07, 0.12, { type: 'square', vol: 0.05 })),
        wrong: () => [330, 247].forEach((f, i) => sfxTone(f, i * 0.1, 0.16, { type: 'square', vol: 0.05 })),
        victory: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => sfxTone(f, i * 0.08, 0.14, { type: 'square', vol: 0.05 })),
        soft: () => sfxTone(660, 0, 0.06, { type: 'square', vol: 0.04 })
    },
    'sound-bells': {
        correct: (u) => [1047, 1319, 1568].forEach((f, i) => sfxTone(f * u, i * 0.1, 0.7, { vol: 0.1 })),
        wrong: () => sfxTone(660, 0, 0.6, { vol: 0.08, slide: 520 }),
        victory: () => [1047, 1319, 1568, 2093].forEach((f, i) => sfxTone(f, i * 0.12, 0.9, { vol: 0.1 })),
        soft: () => sfxTone(1568, 0, 0.3, { vol: 0.06 })
    },
    'sound-piano': {
        correct: (u) => [523, 659, 784].forEach((f, i) => sfxTone(f * u, i * 0.09, 0.5, { type: 'triangle', vol: 0.16 })),
        wrong: () => [392, 370].forEach((f, i) => sfxTone(f, i * 0.16, 0.45, { type: 'triangle', vol: 0.14 })),
        victory: () => [523, 659, 784, 1047].forEach((f, i) => { sfxTone(f, i * 0.12, 0.6, { type: 'triangle', vol: 0.15 }); sfxTone(f / 2, i * 0.12, 0.6, { type: 'triangle', vol: 0.08 }); }),
        soft: () => sfxTone(784, 0, 0.25, { type: 'triangle', vol: 0.1 })
    },
    'sound-arcade': {
        correct: (u) => { sfxTone(988 * u, 0, 0.08, { type: 'square', vol: 0.06 }); sfxTone(1319 * u, 0.08, 0.25, { type: 'square', vol: 0.06 }); },
        wrong: () => sfxTone(220, 0, 0.35, { type: 'sawtooth', vol: 0.06, slide: 90 }),
        victory: () => [784, 988, 1175, 1568, 1175, 1568].forEach((f, i) => sfxTone(f, i * 0.09, 0.12, { type: 'square', vol: 0.055 })),
        soft: () => sfxTone(1319, 0, 0.06, { type: 'square', vol: 0.04 })
    },
    'sound-drums': {
        correct: () => { sfxTone(160, 0, 0.18, { vol: 0.35, slide: 50 }); sfxNoise(0.12, 0.12, { vol: 0.18 }); },
        wrong: () => { sfxTone(120, 0, 0.3, { vol: 0.3, slide: 60 }); sfxTone(90, 0.18, 0.35, { vol: 0.3, slide: 45 }); },
        victory: () => { sfxTone(160, 0, 0.18, { vol: 0.35, slide: 50 }); sfxNoise(0.15, 0.1, { vol: 0.18 }); sfxTone(160, 0.3, 0.18, { vol: 0.35, slide: 50 }); sfxNoise(0.45, 0.5, { vol: 0.16, freq: 5000 }); },
        soft: () => sfxNoise(0, 0.05, { vol: 0.12, freq: 6000 })
    },
    'sound-cartoon': {
        correct: (u) => sfxTone(300 * u, 0, 0.35, { vol: 0.14, slide: 900 * u, vibrato: 30 }),
        wrong: () => sfxTone(700, 0, 0.6, { vol: 0.12, slide: 150 }),
        victory: () => { sfxTone(300, 0, 0.5, { vol: 0.13, slide: 1200 }); sfxTone(1200, 0.5, 0.08, { type: 'square', vol: 0.08 }); sfxTone(1500, 0.6, 0.08, { type: 'square', vol: 0.08 }); },
        soft: () => sfxTone(500, 0, 0.12, { vol: 0.1, slide: 800 })
    },
    'sound-robot': {
        correct: (u) => [880, 660, 1100].forEach((f, i) => sfxTone(f * u, i * 0.08, 0.07, { type: 'square', vol: 0.05 })),
        wrong: () => [200, 200].forEach((f, i) => sfxTone(f, i * 0.15, 0.1, { type: 'sawtooth', vol: 0.06 })),
        victory: () => [440, 880, 660, 1320, 990, 1760].forEach((f, i) => sfxTone(f, i * 0.07, 0.06, { type: 'square', vol: 0.05 })),
        soft: () => sfxTone(1200, 0, 0.04, { type: 'square', vol: 0.04 })
    },
    'sound-laser': {
        correct: (u) => sfxTone(400 * u, 0, 0.22, { type: 'sawtooth', vol: 0.06, slide: 1800 * u }),
        wrong: () => sfxTone(1200, 0, 0.35, { type: 'sawtooth', vol: 0.06, slide: 120 }),
        victory: () => [0, 0.12, 0.24].forEach((t) => sfxTone(500, t, 0.18, { type: 'sawtooth', vol: 0.05, slide: 2200 })),
        soft: () => sfxTone(1500, 0, 0.08, { type: 'sine', vol: 0.06, slide: 600 })
    },
    'sound-magic': {
        correct: (u) => [1319, 1568, 2093, 2637].forEach((f, i) => sfxTone(f * u, i * 0.05, 0.4, { vol: 0.06 })),
        wrong: () => [880, 740, 622].forEach((f, i) => sfxTone(f, i * 0.08, 0.35, { vol: 0.06 })),
        victory: () => [1047, 1319, 1568, 2093, 2637, 3136, 2637, 3136].forEach((f, i) => sfxTone(f, i * 0.06, 0.5, { vol: 0.05 })),
        soft: () => sfxTone(2093, 0, 0.3, { vol: 0.05 })
    }
};

// ---------------------------------------------------------------------------
// קונפטי מהחנות: כוכבים, לבבות, שלג...
// ---------------------------------------------------------------------------
const CONFETTI_GLYPHS = {
    'confetti-stars': ['⭐', '🌟', '✨'], 'confetti-hearts': ['💖', '💜', '💛', '💙'], 'confetti-snow': ['❄️', '❅', '❆'],
    'confetti-party': ['🎉', '🎊', '🥳', '🎈'], 'confetti-dino': ['🐉', '🐲', '🦖', '🔥'], 'confetti-gems': ['💎', '💠', '✨']
};
const _fxOrigConfetti = launchConfetti;
launchConfetti = function () {
    const glyphs = CONFETTI_GLYPHS[EQUIP.confetti];
    if (!glyphs) return _fxOrigConfetti();
    const canvas = document.getElementById('confetti-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const pieces = Array.from({ length: 46 }, () => ({
        x: Math.random() * canvas.width, y: -30 - Math.random() * 260,
        size: 18 + Math.random() * 16, g: glyphs[Math.floor(Math.random() * glyphs.length)],
        vx: (Math.random() - 0.5) * 2.4, vy: 2.6 + Math.random() * 3.4,
        rot: Math.random() * Math.PI * 2, vRot: (Math.random() - 0.5) * 0.08
    }));
    let frames = 0;
    (function frame() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        pieces.forEach(p => {
            p.x += p.vx; p.y += p.vy; p.rot += p.vRot;
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);
            ctx.font = `${p.size}px serif`;
            ctx.textAlign = 'center';
            ctx.fillText(p.g, 0, 0);
            ctx.restore();
        });
        frames++;
        if (frames < 150) requestAnimationFrame(frame);
        else ctx.clearRect(0, 0, canvas.width, canvas.height);
    })();
};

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
    // הקול של "הילה" (מדויק יותר, גם בניקוד); אם אין – הקול של הטלפון
    if (window.bSay) {
        bStop();
        bSay(s.spoken || s.text, rate, true);
        if (!('speechSynthesis' in window)) {
            const peek = document.getElementById('dict-peek');
            if (peek) peek.classList.remove('hidden');
        }
        return;
    }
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
