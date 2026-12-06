// =========================================================================
// אלוף הכתיב! – לוגיקת צד לקוח
// מאגר המילים, הסיפורים, נושאי הכתיבה וההתקדמות נשמרים בשרת (משותף לכל
// המכשירים), ובדיקת הפסקאות נעשית בשרת: מילון Hspell + מילים נפוצות, ו-AI (Gemini) אם מחובר.
// =========================================================================

// -------------------------------------------------------------------------
// 0. תקשורת עם השרת
// -------------------------------------------------------------------------
let APP_CONFIG = { googleClientId: null, devLogin: false };
let ME = null; // { role, account, child, children, ai }

async function api(path, options = {}) {
    const headers = { 'content-type': 'application/json', 'x-requested-with': 'aluf' };
    const res = await fetch(path, {
        method: options.method || (options.body ? 'POST' : 'GET'),
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined
    });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (res.status === 401) {
        showLogin();
        throw new Error((data && data.error) || 'צריך להתחבר');
    }
    if (res.status === 409 && data && data.code === 'pick_child') {
        showChildPicker();
        throw new Error(data.error);
    }
    if (!res.ok) throw new Error((data && data.error) || `שגיאת שרת (${res.status})`);
    return data;
}

// שמירה ברקע – לא חוסמת את המשחק
function apiQuiet(path, options) {
    return api(path, options).catch(err => console.warn('[api]', path, err.message));
}

function debounce(fn, ms) {
    let t = null;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// -------------------------------------------------------------------------
// 1. מאגר המילים (נטען מהשרת)
// -------------------------------------------------------------------------
const CATEGORY_KEYS = ['ahe', 'kh', 'qk', 'bv', 'tt', 'ss'];
const WORD_BANK = { ahe: [], kh: [], qk: [], bv: [], tt: [], ss: [] };
let ALL_WORDS_FLAT = [];

const CATEGORY_NAMES = {
    ahe: "הצלילים הגרוניים (א / ע / ה)",
    kh: "הצליל החיכי (כ / ח)",
    qk: "הצליל הקופי (ק / כּ)",
    bv: "צליל V (ב / ו)",
    tt: "אותיות ת' ו-ט' (ת / ט)",
    ss: "הצליל השורק (שׂ / ס)",
    mix: "מיקס אלופים 🌟",
    corrections: "🎯 התיקון שלי"
};

function enrichItem(item) {
    return {
        ...item,
        masked: item.word.slice(0, item.missingIndex) + '_' + item.word.slice(item.missingIndex + 1)
    };
}

function setWordBank(bank) {
    CATEGORY_KEYS.forEach(cat => {
        WORD_BANK[cat] = (bank[cat] || []).map(enrichItem);
    });
    ALL_WORDS_FLAT = CATEGORY_KEYS.flatMap(cat => WORD_BANK[cat]);
}

function addWordsToBank(items) {
    items.forEach(raw => {
        const item = enrichItem(raw);
        if (!WORD_BANK[item.category]) return;
        if (WORD_BANK[item.category].some(w => w.word === item.word)) return;
        WORD_BANK[item.category].push(item);
        ALL_WORDS_FLAT.push(item);
    });
}

// -------------------------------------------------------------------------
// 2. מצב המשחק (מסונכרן לשרת)
// -------------------------------------------------------------------------
let currentCategory = 'ahe';
let currentDifficulty = 'easy';
let roundQuestions = [];
let currentQuestionIndex = 0;
let score = 0;
let roundStarsEarned = 0;
let streak = 0;
let sessionMistakes = [];
let isAnswered = false;
let autoAdvanceTimer = null;
let soundEnabled = true;

let totalStars = 0;
let savedMistakes = [];
let seenWordsMap = {};

const pushSeen = debounce(() => apiQuiet('/api/progress', { method: 'PUT', body: { seen: seenWordsMap } }), 1500);

let pendingStars = 0;
const flushStars = debounce(() => {
    const delta = pendingStars;
    pendingStars = 0;
    if (delta) apiQuiet('/api/stars', { body: { delta } });
}, 1200);

let pendingAttempts = [];
const flushAttempts = debounce(() => {
    const list = pendingAttempts;
    pendingAttempts = [];
    if (list.length) apiQuiet('/api/attempts', { body: { attempts: list } });
}, 2500);

function recordAttempt(item, correct) {
    pendingAttempts.push({ word: item.word, category: item.category, correct, mode: currentDifficulty });
    flushAttempts();
}

function saveSeenWordsToStorage() {
    pushSeen();
}

// sync=false: השרת כבר הוסיף את הכוכבים (למשל על פסקה מושלמת), רק מעדכנים את המסך
function addStars(amount, { sync = true } = {}) {
    totalStars += amount;
    if (sync) {
        pendingStars += amount;
        flushStars();
    }
    ['total-stars-display', 'game-stars-count', 'detective-stars-count', 'writer-stars-count'].forEach(id => {
        document.getElementById(id).textContent = totalStars;
    });
}

// טקסט לפי בן / בת: g('כתוב', 'כתבי')
function g(boy, girl) {
    return ME && ME.child && ME.child.gender === 'girl' ? girl : boy;
}

// היום לפי שעון ישראל, כמו בשרת ("2026-12-04")
function dayKey() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
}

function getItemKey(item) {
    return `${item.category}:${item.word}`;
}

function setMistakes(list) {
    savedMistakes = (list || []).map(enrichItem);
    updateCorrectionsUI();
}

function addMistakeToStorage(item, source = 'game') {
    const existing = savedMistakes.find(m => m.word === item.word);
    const exists = Boolean(existing);
    if (existing) {
        // טעות חדשה מאפסת את ההתקדמות (כמו בשרת)
        existing.correctDays = [];
        existing.hardOk = false;
    } else {
        savedMistakes.unshift(enrichItem({ ...item }));
        updateCorrectionsUI();
    }
    apiQuiet('/api/mistakes', {
        body: {
            source,
            items: [{
                word: item.word, category: item.category, missingIndex: item.missingIndex,
                options: item.options, context: item.context, tip: item.tip
            }]
        }
    });
    return !exists;
}

// תשובה נכונה במילה מ"התיקון שלי". המילה יוצאת רק כשהיא באמת נלמדה:
// הצלחה ב-2 ימים שונים (לפחות פעם אחת במצב אלופים), או ב-3 ימים שונים. אותו כלל כמו בשרת.
function registerCorrectOnMistake(item) {
    const m = savedMistakes.find(x => x.word === item.word);
    if (!m) return null;
    apiQuiet('/api/mistakes/correct', { body: { word: item.word, mode: currentDifficulty } });

    const today = dayKey();
    const days = Array.isArray(m.correctDays) ? [...m.correctDays] : [];
    const newDay = !days.includes(today);
    if (newDay) days.push(today);
    const hardOk = Boolean(m.hardOk) || currentDifficulty === 'hard';

    if ((days.length >= 2 && hardOk) || days.length >= 3) {
        savedMistakes = savedMistakes.filter(x => x !== m);
        updateCorrectionsUI();
        return { mastered: true };
    }
    m.correctDays = days;
    m.hardOk = hardOk;
    return { mastered: false, newDay, hardOk };
}

function mistakeProgressText(p) {
    if (!p.newDay) return '✅ נכון! כבר צדקת בה היום, אז נבדוק אותה שוב מחר 📅';
    const faster = p.hardOk ? '' : ` (במצב אלופים ✍️ זה מהר יותר)`;
    return `✅ יפה! המילה תחזור בימים הבאים, ואם ${g('תצליח', 'תצליחי')} שוב – היא יוצאת מהרשימה${faster}`;
}

function deleteSingleMistakeByIndex(idx) {
    if (idx >= 0 && idx < savedMistakes.length) {
        const removed = savedMistakes.splice(idx, 1)[0];
        updateCorrectionsUI();
        renderMistakesModalBody();
        apiQuiet('/api/mistakes/' + encodeURIComponent(removed.word), { method: 'DELETE' });
        showToast(`🗑️ המילה "${removed.word}" הוסרה מהרשימה`);
    }
}

function clearAllCorrections() {
    if (!confirm('למחוק את כל המילים מרשימת התיקון?')) return;
    savedMistakes = [];
    updateCorrectionsUI();
    renderMistakesModalBody();
    apiQuiet('/api/mistakes', { method: 'DELETE' });
    showToast('🗑️ רשימת התיקון נוקתה');
}

// -------------------------------------------------------------------------
// 3. הוספת מילים מהמחברת (רשימה / מילה בודדת / צילום)
// -------------------------------------------------------------------------
let notebookPending = null; // { items, source } כשמחכים לאישור הורה על מילים שלא במילון

function openNotebookModal() {
    switchNotebookTab('batch');
    document.getElementById('batch-words-input').value = '';
    document.getElementById('single-word-input').value = '';
    document.getElementById('single-context-input').value = '';
    document.getElementById('single-tip-input').value = '';
    resetScanPanel();
    hideNotebookConfirm();
    document.getElementById('notebook-modal').classList.remove('hidden');
}

function closeNotebookModal() {
    document.getElementById('notebook-modal').classList.add('hidden');
}

function aiOn() {
    return Boolean(ME && ME.ai && ME.ai.hasKey);
}

function applyAiVisibility() {
    const scanBtn = document.getElementById('tab-scan-btn');
    if (scanBtn) scanBtn.classList.toggle('hidden', !aiOn());
}

function switchNotebookTab(tab) {
    ['batch', 'single', 'scan'].forEach(t => {
        document.getElementById(`tab-${t}-btn`).classList.toggle('active', t === tab);
        document.getElementById(`notebook-${t}-panel`).classList.toggle('hidden', t !== tab);
    });
    hideNotebookConfirm();
}

function setBusy(btn, busy, busyText) {
    if (!btn) return;
    if (busy) {
        btn.dataset.label = btn.innerHTML;
        btn.innerHTML = `<span class="spinner"></span> ${busyText || 'רגע...'}`;
        btn.disabled = true;
    } else {
        if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
        btn.disabled = false;
    }
}

async function submitNotebookItems(items, source, btn, force = false) {
    setBusy(btn, true, 'שומר ובודק כתיב...');
    try {
        const res = await api('/api/notebook/add', { body: { items, source, force } });
        if (res.needsConfirmation) {
            notebookPending = { items, source, btn };
            showNotebookConfirm(res.invalid, res.canKeep);
            return;
        }
        setMistakes(res.mistakes);
        closeNotebookModal();
        showToast(res.added > 0
            ? `✅ נוספו ${res.added} מילים ל"תיקון שלי"!`
            : 'ℹ️ המילים האלו כבר נמצאות ברשימת התיקון שלך');
    } catch (err) {
        showToast('⚠️ ' + err.message);
    } finally {
        setBusy(btn, false);
    }
}

// המילון לא מכיר חלק מהמילים: ההורה בוחר תיקון או מאשר שהמילה נכונה
function showNotebookConfirm(invalid, canKeep) {
    const box = document.getElementById('notebook-confirm');
    box.innerHTML = `
        <div class="confirm-title">🔎 בודק הכתיב לא מכיר ${invalid.length === 1 ? 'מילה אחת' : invalid.length + ' מילים'}. בחרו את הכתיב הנכון:</div>
        ${invalid.map((inv, i) => `
            <div class="confirm-row" data-word="${escapeHtml(inv.word)}" data-choice="${escapeHtml(inv.suggestions[0] || inv.word)}">
                <div class="confirm-word"><span class="typo-pill-wrong">${escapeHtml(inv.word)}</span></div>
                <div class="confirm-options">
                    ${inv.suggestions.map((s, j) => `<button class="suggest-chip ${j === 0 ? 'selected' : ''}" onclick="pickConfirmChoice(${i}, this, '${escapeHtml(s)}')">${escapeHtml(s)}</button>`).join('')}
                    ${canKeep ? `<button class="suggest-chip keep ${inv.suggestions.length === 0 ? 'selected' : ''}" onclick="pickConfirmChoice(${i}, this, '${escapeHtml(inv.word)}')">✔ הכתיב שלי נכון</button>` : ''}
                    ${!canKeep && inv.suggestions.length === 0 ? '<span class="mistake-tip">המילה לא מוכרת – בקשו מההורים לבדוק אותה 🙂</span>' : ''}
                </div>
            </div>`).join('')}
        <button class="btn-modal-primary" style="width:100%;" onclick="confirmNotebookChoices(this)">המשך ושמור ✓</button>
    `;
    box.classList.remove('hidden');
}

function pickConfirmChoice(rowIdx, btn, value) {
    const row = document.querySelectorAll('#notebook-confirm .confirm-row')[rowIdx];
    row.dataset.choice = value;
    row.querySelectorAll('.suggest-chip').forEach(b => b.classList.toggle('selected', b === btn));
}

function hideNotebookConfirm() {
    notebookPending = null;
    const box = document.getElementById('notebook-confirm');
    if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
}

function confirmNotebookChoices(btn) {
    if (!notebookPending) return;
    const replacements = {};
    document.querySelectorAll('#notebook-confirm .confirm-row').forEach(row => {
        replacements[row.dataset.word] = row.dataset.choice;
    });
    const items = notebookPending.items.map(it => {
        const clean = (it.word || '').trim();
        return replacements[clean] ? { ...it, word: replacements[clean] } : it;
    });
    const source = notebookPending.source;
    hideNotebookConfirm();
    submitNotebookItems(items, source, btn, true);
}

function saveBatchNotebookWords(btn) {
    const raw = document.getElementById('batch-words-input').value;
    const tokens = raw.split(/[\n,،;]+/).map(s => s.trim()).filter(Boolean);
    if (tokens.length === 0) {
        showToast(`⚠️ ${g('הקלד', 'הקלידי')} לפחות מילה אחת מהמחברת`);
        return;
    }
    submitNotebookItems(tokens.map(word => ({ word })), 'manual', btn);
}

function saveSingleNotebookWord(btn) {
    const word = document.getElementById('single-word-input').value.trim();
    const context = document.getElementById('single-context-input').value.trim();
    const tip = document.getElementById('single-tip-input').value.trim();
    if (!word) {
        showToast('⚠️ יש להזין את המילה הנכונה');
        return;
    }
    submitNotebookItems([{ word, context, tip }], 'manual', btn);
}

// --- צילום דף מחברת ---
let scanResults = [];

function resetScanPanel() {
    scanResults = [];
    const input = document.getElementById('scan-file-input');
    if (input) input.value = '';
    const out = document.getElementById('scan-results');
    if (out) out.innerHTML = '';
    const preview = document.getElementById('scan-preview');
    if (preview) { preview.src = ''; preview.classList.add('hidden'); }
}

function resizeImage(file, maxSide = 1600) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
            const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(url);
            resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('לא ניתן לקרוא את התמונה')); };
        img.src = url;
    });
}

async function onScanFileChosen(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const out = document.getElementById('scan-results');
    const preview = document.getElementById('scan-preview');
    try {
        const dataUrl = await resizeImage(file);
        preview.src = dataUrl;
        preview.classList.remove('hidden');
        out.innerHTML = '<div class="scan-loading"><span class="spinner dark"></span> ה-AI קורא את כתב היד ומחפש שגיאות כתיב... (עד דקה)</div>';
        const res = await api('/api/scan-notebook', { body: { image: dataUrl } });
        scanResults = res.words || [];
        renderScanResults(res);
    } catch (err) {
        out.innerHTML = `<div class="scan-error">⚠️ ${escapeHtml(err.message)}</div>`;
    }
}

function renderScanResults(res) {
    const out = document.getElementById('scan-results');
    if (!scanResults.length) {
        out.innerHTML = `<div class="scan-empty">🌟 לא נמצאו שגיאות כתיב בדף! כל הכבוד!</div>
            ${res.transcription ? `<details class="scan-transcript"><summary>מה ה-AI קרא בדף</summary>${escapeHtml(res.transcription)}</details>` : ''}`;
        return;
    }
    out.innerHTML = `
        <div class="confirm-title">נמצאו ${scanResults.length} מילים לתיקון – סמנו מה להוסיף:</div>
        ${scanResults.map((w, i) => `
            <label class="scan-item">
                <input type="checkbox" checked data-idx="${i}" />
                <span class="typo-pill-wrong">${escapeHtml(w.wrong)}</span> ➔
                <span class="typo-pill-right">${escapeHtml(w.correct)}</span>
                ${w.verified ? '' : `<span class="scan-warn" title="המילון לא מכיר את הכתיב המתוקן">⚠️ ${w.suggestions && w.suggestions.length ? 'אולי: ' + escapeHtml(w.suggestions.join(' / ')) : 'לבדוק'}</span>`}
                <div class="scan-tip">💡 ${escapeHtml(w.tip || '')}</div>
            </label>`).join('')}
        ${res.transcription ? `<details class="scan-transcript"><summary>מה ה-AI קרא בדף</summary>${escapeHtml(res.transcription)}</details>` : ''}
        <button class="btn-modal-primary" style="width:100%;" onclick="saveScannedWords(this)">➕ הוסף את המילים המסומנות ל"תיקון שלי"</button>
    `;
}

function saveScannedWords(btn) {
    const chosen = [...document.querySelectorAll('#scan-results input[type=checkbox]:checked')]
        .map(cb => scanResults[parseInt(cb.dataset.idx, 10)])
        .filter(Boolean);
    if (!chosen.length) {
        showToast('סמנו לפחות מילה אחת');
        return;
    }
    submitNotebookItems(chosen.map(w => ({ word: w.correct, wrong: w.wrong, tip: w.tip })), 'notebook_scan', btn, true);
}

// -------------------------------------------------------------------------
// 4. רמת קושי, ממשק "התיקון שלי" ומודאל רשימה
// -------------------------------------------------------------------------
function setDifficulty(diff, persist = true) {
    currentDifficulty = diff === 'hard' ? 'hard' : 'easy';
    if (persist) apiQuiet('/api/progress', { method: 'PUT', body: { difficulty: currentDifficulty } });

    const easyBtn = document.getElementById('diff-btn-easy');
    const hardBtn = document.getElementById('diff-btn-hard');
    const subtitle = document.getElementById('menu-subtitle');

    if (currentDifficulty === 'easy') {
        easyBtn.className = 'diff-btn active-easy';
        hardBtn.className = 'diff-btn';
        subtitle.textContent = `${g('בחר', 'בחרי')} קטגוריה ${g('והשלם', 'והשלימי')} את האות החסרה`;
    } else {
        easyBtn.className = 'diff-btn';
        hardBtn.className = 'diff-btn active-hard';
        subtitle.textContent = `אתגר אלופים: ${g('כתוב', 'כתבי')} את המילה המלאה מהזיכרון! ✍️`;
    }
}

function updateCorrectionsUI() {
    const count = savedMistakes.length;
    const badge = document.getElementById('corrections-badge');
    document.getElementById('list-btn-count').textContent = count;

    if (count === 0) {
        badge.textContent = '0 מילים';
        badge.className = 'corrections-count-badge zero';
    } else if (count === 1) {
        badge.textContent = 'מילה 1';
        badge.className = 'corrections-count-badge';
    } else {
        badge.textContent = `${count} מילים`;
        badge.className = 'corrections-count-badge';
    }
}

function openMistakesModal() {
    renderMistakesModalBody();
    document.getElementById('mistakes-modal').classList.remove('hidden');
}

function closeMistakesModal() {
    document.getElementById('mistakes-modal').classList.add('hidden');
}

const SOURCE_TAGS = {
    game: '🎮 מהמשחק',
    paragraph: '✍️ מהפסקה',
    notebook_scan: '📷 מצילום המחברת',
    manual: '📓 מהמחברת',
    detective: '🕵️ מהבלש'
};

function renderMistakesModalBody() {
    const count = savedMistakes.length;
    document.getElementById('modal-mistakes-count').textContent = count;
    const body = document.getElementById('modal-mistakes-body');
    const clearBtn = document.getElementById('modal-clear-btn');
    const practiceBtn = document.getElementById('modal-practice-btn');

    if (count === 0) {
        body.innerHTML = `<p style="text-align:center; color:#64748b; font-weight:700; padding: 20px 8px;">אין כרגע מילים ברשימת התיקון! כל הכבוד 🌟<br><span style="font-size:0.82rem; font-weight:600;">כל מילה ש${g('תטעה', 'תטעי')} בה במשחק, בפסקה או ${g('תוסיף', 'תוסיפי')} מהמחברת תופיע כאן.</span></p>`;
        clearBtn.classList.add('hidden');
        practiceBtn.textContent = `${g('התחל', 'התחילי')} מיקס אלופים 🌟`;
    } else {
        clearBtn.classList.remove('hidden');
        practiceBtn.textContent = `🎯 ${g('תרגל', 'תרגלי')} ${count} מילים עכשיו`;
        body.innerHTML = savedMistakes.map((m, idx) => {
            const sourceTag = SOURCE_TAGS[m.source] || (CATEGORY_NAMES[m.category] || '').split(' ')[0];
            return `
                <div class="mistake-list-item">
                    <div>
                        <div class="mistake-list-word">${escapeHtml(m.word)}</div>
                        <div class="mistake-list-cat">${escapeHtml(sourceTag)}${m.timesFailed > 1 ? ` • ${m.timesFailed} פעמים` : ''}${(m.correctDays || []).length ? ` • ✅ צדקת ב-${m.correctDays.length === 1 ? 'יום אחד' : m.correctDays.length + ' ימים'}` : ''}</div>
                    </div>
                    <button class="btn-delete-single" onclick="deleteSingleMistakeByIndex(${idx})">הסר ✕</button>
                </div>
            `;
        }).join('');
    }
}

function startCorrectionsFromModal() {
    closeMistakesModal();
    startGame(savedMistakes.length === 0 ? 'mix' : 'corrections');
}

function openCorrectionsMode() {
    initAudio();
    if (savedMistakes.length === 0) {
        showToast(`🌟 אין מילים לתיקון כרגע! ${g('תוכל', 'תוכלי')} להוסיף מילים מהמחברת.`);
        openMistakesModal();
        return;
    }
    startGame('corrections');
}

function countUnseen(bucketKey, pool) {
    const seenSet = new Set(seenWordsMap[bucketKey] || []);
    return pool.filter(item => !seenSet.has(getItemKey(item))).length;
}

function initMenuCounts() {
    setDifficulty(currentDifficulty, false);
    document.getElementById('total-stars-display').textContent = totalStars;
    CATEGORY_KEYS.forEach(cat => {
        document.getElementById('count-' + cat).textContent = WORD_BANK[cat].length;
    });

    const totalAll = ALL_WORDS_FLAT.length;
    const aiCount = ALL_WORDS_FLAT.filter(w => w.source === 'ai' || w.source === 'auto' || w.source === 'pack').length;
    document.getElementById('total-bank-badge').textContent = `מאגר ${totalAll} מילים ${aiOn() ? '✨' : '📚'}`;
    document.getElementById('total-bank-badge').title = aiCount ? `${aiCount} מילים חדשות נוספו ונבדקו במילון` : '';
    document.getElementById('count-total-mix').textContent = totalAll;
    document.getElementById('total-words-label').textContent = `${totalAll} מילים`;

    const totalSeen = CATEGORY_KEYS.reduce((acc, cat) => acc + (WORD_BANK[cat].length - countUnseen(cat, WORD_BANK[cat])), 0);
    document.getElementById('seen-progress-text').textContent = `תורגלו ${Math.min(totalSeen, totalAll)} מתוך ${totalAll} מילים`;

    updateCorrectionsUI();
}

// -------------------------------------------------------------------------
// 5. מאגר דינמי: כשנגמרות מילים חדשות בקטגוריה – השרת מוסיף עוד ברקע (AI אם יש, אחרת מהמילון)
// -------------------------------------------------------------------------
const LOW_UNSEEN_THRESHOLD = 20;
const generatingCats = new Set();

function maybeTopUpCategory(category) {
    let cat = category;
    if (category === 'mix' || category === 'corrections') {
        // בקטגוריה המעורבת – משלימים את הקטגוריה שהכי קרובה להיגמר
        cat = CATEGORY_KEYS.slice().sort((a, b) => countUnseen(a, WORD_BANK[a]) - countUnseen(b, WORD_BANK[b]))[0];
    }
    if (!WORD_BANK[cat] || generatingCats.has(cat)) return;
    if (countUnseen(cat, WORD_BANK[cat]) >= LOW_UNSEEN_THRESHOLD) return;

    generatingCats.add(cat);
    api('/api/words/generate', { body: { category: cat, count: 20 } })
        .then(res => {
            if (res.added && res.added.length) {
                addWordsToBank(res.added);
                showToast(`✨ נוספו ${res.added.length} מילים חדשות ל${CATEGORY_NAMES[cat].split('(')[0].trim()}!`);
                if (!document.getElementById('menu-screen').classList.contains('hidden')) initMenuCounts();
            }
        })
        .catch(err => console.warn('word generation failed', err.message))
        .finally(() => generatingCats.delete(cat));
}

// -------------------------------------------------------------------------
// 6. התראת טוסט, הקראה קולית, אפקט קונפטי וסאונד (Web Audio API)
// -------------------------------------------------------------------------
let toastTimeout = null;
function showToast(text) {
    clearTimeout(toastTimeout);
    const banner = document.getElementById('toast-banner');
    document.getElementById('toast-content').textContent = text;
    banner.classList.remove('hidden');
    toastTimeout = setTimeout(() => banner.classList.add('hidden'), 2800);
}

function speakCurrentWord() {
    const q = roundQuestions[currentQuestionIndex];
    if (!q) return;
    // הקול של "הילה" (נוצר בשרת ונשמר); אם אין – הקול של הטלפון
    if (window.bSay) {
        bStop();
        bSay(q.word, 0.85, true);
        // שתי המילים הבאות נטענות כבר עכשיו – יישמעו מיד
        if (window.bPreload) bPreload(roundQuestions.slice(currentQuestionIndex + 1, currentQuestionIndex + 3).map(x => x.word));
        return;
    }
    try {
        if ('speechSynthesis' in window) {
            window.speechSynthesis.cancel();
            const utterance = new SpeechSynthesisUtterance(q.word);
            utterance.lang = 'he-IL';
            utterance.rate = 0.85;
            window.speechSynthesis.speak(utterance);
        } else {
            showToast('🔇 הקראה קולית אינה נתמכת בדפדפן זה');
        }
    } catch (e) {}
}

function launchConfetti() {
    const canvas = document.getElementById('confetti-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ['#fbbf24', '#34d399', '#60a5fa', '#f472b6', '#a78bfa', '#fb923c'];
    const pieces = Array.from({ length: 85 }, () => ({
        x: Math.random() * canvas.width,
        y: -20 - Math.random() * 200,
        w: 7 + Math.random() * 6,
        h: 10 + Math.random() * 8,
        color: colors[Math.floor(Math.random() * colors.length)],
        vx: (Math.random() - 0.5) * 4,
        vy: 3 + Math.random() * 4.5,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.15
    }));

    let frames = 0;
    function frame() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        pieces.forEach(p => {
            p.x += p.vx;
            p.y += p.vy;
            p.rot += p.vRot;
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);
            ctx.fillStyle = p.color;
            ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
            ctx.restore();
        });
        frames++;
        if (frames < 120) requestAnimationFrame(frame);
        else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    requestAnimationFrame(frame);
}

let audioCtx = null;
function initAudio() {
    if (!audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass) audioCtx = new AudioContextClass();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}

// level: כמה תשובות נכונות ברצף – הצליל עולה בטון ככל שהרצף גדל (קומבו אש)
function playSound(type, level = 0) {
    if (!soundEnabled) return;
    initAudio();
    if (!audioCtx) return;

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (type === 'correct') {
        const up = 1 + Math.min(level, 10) * 0.05;
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(523.25 * up, now);
        osc.frequency.setValueAtTime(659.25 * up, now + 0.08);
        osc.frequency.setValueAtTime(783.99 * up, now + 0.16);
        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
        osc.start(now);
        osc.stop(now + 0.36);
    } else if (type === 'wrong') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(300, now);
        osc.frequency.linearRampToValueAtTime(215, now + 0.24);
        gain.gain.setValueAtTime(0.16, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.start(now);
        osc.stop(now + 0.28);
    } else if (type === 'soft') {
        // "בדקת, והמילה תקינה" – צליל קצר ועדין, לא צליל של טעות
        osc.type = 'sine';
        osc.frequency.setValueAtTime(440, now);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        osc.start(now);
        osc.stop(now + 0.12);
    } else if (type === 'victory') {
        [523.25, 659.25, 783.99, 1046.50].forEach((freq, i) => {
            const o = audioCtx.createOscillator();
            const g = audioCtx.createGain();
            o.type = 'triangle';
            o.connect(g);
            g.connect(audioCtx.destination);
            o.frequency.setValueAtTime(freq, now + i * 0.11);
            g.gain.setValueAtTime(0.18, now + i * 0.11);
            g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.35);
            o.start(now + i * 0.11);
            o.stop(now + i * 0.11 + 0.35);
        });
    }
}

function toggleSound() {
    soundEnabled = !soundEnabled;
    const icon = soundEnabled ? '🔊' : '🔇';
    document.getElementById('sound-toggle-menu').textContent = icon;
    document.getElementById('sound-toggle-game').textContent = icon;
}

// -------------------------------------------------------------------------
// 7. ניווט בין מסכים + לוגיקת תרגול מילים (קל ואלופים)
// -------------------------------------------------------------------------
function hideAllScreens() {
    // כל המסכים, כולל המסכים החדשים של features.js
    document.querySelectorAll('.app-shell > section').forEach(s => s.classList.add('hidden'));
    window.scrollTo(0, 0);
}

function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function pickPrioritizedQuestions(pool, bucketKey, count) {
    if (!Array.isArray(seenWordsMap[bucketKey])) seenWordsMap[bucketKey] = [];
    const seenSet = new Set(seenWordsMap[bucketKey]);
    const unseen = pool.filter(item => !seenSet.has(getItemKey(item)));
    const seen = pool.filter(item => seenSet.has(getItemKey(item)));

    let selected;
    if (unseen.length >= count) {
        selected = shuffleArray(unseen).slice(0, count);
    } else {
        selected = [...shuffleArray(unseen)];
        selected = selected.concat(shuffleArray(seen).slice(0, count - selected.length));
        seenWordsMap[bucketKey] = [];
    }

    const updatedSeen = new Set(seenWordsMap[bucketKey]);
    selected.forEach(item => updatedSeen.add(getItemKey(item)));
    seenWordsMap[bucketKey] = Array.from(updatedSeen);
    saveSeenWordsToStorage();

    return shuffleArray(selected);
}

// opts.keepFx: סבב מיוחד של features.js (קרב בוס, אתגר חבר) שממשיך להאזין לתשובות
function startGame(category, opts = {}) {
    initAudio();
    clearTimeout(autoAdvanceTimer);
    if (!opts.keepFx) window.fxRound = null;
    currentCategory = category;

    if (category === 'custom') {
        roundQuestions = (opts.items || []).map(enrichItem);
        CATEGORY_NAMES.custom = opts.label || '🎮 סבב מיוחד';
    } else if (category === 'corrections') {
        if (savedMistakes.length === 0) {
            showToast('🌟 אין מילים לתיקון! עברנו למיקס אלופים.');
            currentCategory = 'mix';
        } else {
            // קודם מילים שעוד לא הצליחו בהן היום
            const today = dayKey();
            const notToday = savedMistakes.filter(m => !(m.correctDays || []).includes(today));
            const doneToday = savedMistakes.filter(m => (m.correctDays || []).includes(today));
            roundQuestions = [...shuffleArray(notToday), ...shuffleArray(doneToday)].slice(0, 10);
        }
    }

    if (currentCategory === 'mix') {
        roundQuestions = pickPrioritizedQuestions(ALL_WORDS_FLAT, 'mix', 10);
    } else if (currentCategory !== 'corrections' && currentCategory !== 'custom') {
        roundQuestions = pickPrioritizedQuestions(WORD_BANK[currentCategory], currentCategory, 10);
    }

    if (!roundQuestions.length) {
        showToast('⏳ המאגר עדיין נטען...');
        return;
    }

    maybeTopUpCategory(currentCategory);

    currentQuestionIndex = 0;
    score = 0;
    roundStarsEarned = 0;
    streak = 0;
    sessionMistakes = [];

    hideAllScreens();
    document.getElementById('game-screen').classList.remove('hidden');

    document.getElementById('category-label').textContent = CATEGORY_NAMES[currentCategory];
    document.getElementById('total-questions').textContent = roundQuestions.length;
    document.getElementById('game-stars-count').textContent = totalStars;
    document.getElementById('streak-count').textContent = '0';
    showCombo(0);

    renderQuestion();
}

function normalizeHebrewInput(str) {
    return (str || '')
        .replace(/[֑-ׇ]/g, '')
        .replace(/[\s"'׳״\-.,!?]/g, '')
        .trim();
}

function renderQuestion() {
    clearTimeout(autoAdvanceTimer);
    isAnswered = false;

    const q = roundQuestions[currentQuestionIndex];
    const totalQ = roundQuestions.length;

    document.getElementById('question-number').textContent = currentQuestionIndex + 1;
    document.getElementById('progress-bar').style.width = `${(currentQuestionIndex / totalQ) * 100}%`;

    const modePill = document.getElementById('mode-pill');
    const ttsBtn = document.getElementById('tts-btn');

    if (currentCategory === 'corrections') {
        modePill.className = 'mode-tag corrections-tag';
        modePill.textContent = currentDifficulty === 'hard'
            ? `🎯 תיקון אישי • ${g('כתוב', 'כתבי')} את כל המילה:`
            : `🎯 תיקון אישי • ${g('השלם', 'השלימי')} את האות:`;
    } else if (currentDifficulty === 'hard') {
        modePill.className = 'mode-tag hard-tag';
        modePill.textContent = `✍️ מצב אלופים (⭐ x2): ${g('כתוב', 'כתבי')} את המילה המלאה!`;
    } else {
        modePill.className = 'mode-tag';
        const fill = g('השלם', 'השלימי');
        modePill.textContent = (q.source === 'ai' || q.source === 'auto') ? `${fill} את האות החסרה ✨ מילה חדשה:` : `${fill} את האות החסרה במשפט:`;
    }

    const ctxEl = document.getElementById('context-sentence');
    ctxEl.innerHTML = escapeHtml(q.context).replace('___', '<span style="color:#4f46e5; font-weight:900; border-bottom:3px solid #4f46e5; padding:0 8px;">___</span>');

    const wordContainer = document.getElementById('target-word-container');
    const hardHint = document.getElementById('hard-length-hint');
    const hardArea = document.getElementById('full-word-input-area');
    const hardInput = document.getElementById('full-word-input');
    const diffDisplay = document.getElementById('user-typed-comparison');
    const optionsContainer = document.getElementById('options-container');

    document.getElementById('feedback-area').classList.add('hidden');
    document.getElementById('correction-status-pill').classList.add('hidden');
    diffDisplay.classList.add('hidden');

    const card = document.getElementById('word-card');
    card.classList.remove('anim-pop', 'anim-shake');
    void card.offsetWidth;
    card.classList.add('anim-pop');

    if (currentDifficulty === 'easy') {
        ttsBtn.classList.add('hidden');
        wordContainer.classList.remove('hidden');
        hardHint.classList.add('hidden');
        hardArea.classList.add('hidden');

        wordContainer.innerHTML = '';
        for (let i = 0; i < q.word.length; i++) {
            if (i === q.missingIndex) {
                const slot = document.createElement('span');
                slot.id = 'missing-letter-slot';
                slot.className = 'missing-slot';
                slot.textContent = '?';
                wordContainer.appendChild(slot);
            } else {
                const charSpan = document.createElement('span');
                charSpan.textContent = q.word[i];
                wordContainer.appendChild(charSpan);
            }
        }

        optionsContainer.innerHTML = '<div id="easy-options-row" class="easy-options-row"></div>';
        const row = document.getElementById('easy-options-row');
        shuffleArray(q.options).forEach(opt => {
            const btn = document.createElement('button');
            btn.className = 'letter-choice-btn';
            btn.textContent = opt;
            btn.onclick = () => handleEasyAnswer(opt, btn);
            row.appendChild(btn);
        });
    } else {
        ttsBtn.classList.remove('hidden');
        wordContainer.classList.add('hidden');
        hardHint.classList.remove('hidden');
        hardArea.classList.remove('hidden');

        hardHint.textContent = Array(q.word.length).fill('_').join(' ');

        hardInput.value = '';
        hardInput.disabled = false;
        hardInput.className = 'hard-word-input';
        hardInput.onkeydown = (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                handleHardAnswer();
            }
        };

        optionsContainer.innerHTML = `
            <button id="submit-hard-btn" class="btn-submit-hard" onclick="handleHardAnswer()">
                <span>בדיקה</span>
                <span>✓</span>
            </button>
        `;

        setTimeout(() => { try { hardInput.focus(); } catch (e) {} }, 80);
    }
}

// אות סופית נחשבת כמו האות הרגילה (ך = כ)
const FINAL_TO_BASE = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
function baseLetter(ch) {
    return FINAL_TO_BASE[ch] || ch;
}

function handleEasyAnswer(selectedLetter, clickedBtn) {
    if (isAnswered) return;
    isAnswered = true;

    const q = roundQuestions[currentQuestionIndex];
    const actualLetter = q.word[q.missingIndex];
    const correctLetter = baseLetter(actualLetter);
    const isCorrect = (selectedLetter === correctLetter);

    document.querySelectorAll('#easy-options-row button').forEach(b => {
        b.disabled = true;
        if (b.textContent === correctLetter) b.classList.add('btn-correct');
        else if (b === clickedBtn && !isCorrect) b.classList.add('btn-wrong');
        else b.classList.add('dimmed');
    });

    const slot = document.getElementById('missing-letter-slot');
    if (slot) {
        slot.textContent = actualLetter;
        slot.classList.add('solved');
    }

    finalizeQuestionOutcome(q, isCorrect);
}

function handleHardAnswer() {
    if (isAnswered) return;

    const inputEl = document.getElementById('full-word-input');
    const rawTyped = inputEl.value.trim();
    if (!rawTyped) {
        inputEl.classList.add('anim-shake');
        setTimeout(() => inputEl.classList.remove('anim-shake'), 350);
        showToast(`✍️ ${g('כתוב', 'כתבי')} קודם את המילה המלאה`);
        inputEl.focus();
        return;
    }

    isAnswered = true;
    inputEl.disabled = true;
    const submitBtn = document.getElementById('submit-hard-btn');
    if (submitBtn) submitBtn.disabled = true;

    const q = roundQuestions[currentQuestionIndex];
    const isCorrect = normalizeHebrewInput(rawTyped) === normalizeHebrewInput(q.word);

    if (isCorrect) {
        inputEl.value = q.word;
        inputEl.classList.add('input-correct');
    } else {
        inputEl.classList.add('input-wrong');
        const diffBox = document.getElementById('user-typed-comparison');
        diffBox.innerHTML = `כתבת: <span style="text-decoration:line-through;">${escapeHtml(rawTyped)}</span> ➔ הנכון: <span style="color:#047857;">${escapeHtml(q.word)}</span>`;
        diffBox.classList.remove('hidden');
    }

    finalizeQuestionOutcome(q, isCorrect);
}

function finalizeQuestionOutcome(q, isCorrect) {
    const card = document.getElementById('word-card');
    const feedbackArea = document.getElementById('feedback-area');
    const corrPill = document.getElementById('correction-status-pill');

    recordAttempt(q, isCorrect);

    if (isCorrect) {
        score++;
        streak++;
        playSound('correct', streak);

        const baseStars = (currentDifficulty === 'hard') ? 2 : 1;
        const streakBonus = (streak % 3 === 0) ? 1 : 0;
        // קומבו אש: מ-5 תשובות נכונות ברצף – כל הכוכבים כפולים
        const earned = (baseStars + streakBonus) * (streak >= COMBO_AT ? 2 : 1);
        showCombo(streak);

        roundStarsEarned += earned;
        addStars(earned);

        const progress = registerCorrectOnMistake(q);
        if (progress && progress.mastered) {
            corrPill.className = 'status-badge success';
            corrPill.textContent = '🎉 כל הכבוד! המילה נלמדה ויצאה מרשימת התיקון!';
            corrPill.classList.remove('hidden');
            launchConfetti();
        } else if (progress) {
            corrPill.className = 'status-badge success';
            corrPill.textContent = mistakeProgressText(progress);
            corrPill.classList.remove('hidden');
        }

        document.getElementById('streak-count').textContent = streak;
        document.getElementById('progress-bar').style.width = `${((currentQuestionIndex + 1) / roundQuestions.length) * 100}%`;

        // הודעת התקדמות ב"התיקון שלי" ארוכה יותר – נותנים זמן לקרוא אותה
        const readMs = progress && !progress.mastered ? 2600 : (currentDifficulty === 'hard' ? 1200 : 1000);
        autoAdvanceTimer = setTimeout(nextQuestion, readMs);
    } else {
        playSound('wrong');
        streak = 0;
        document.getElementById('streak-count').textContent = '0';
        showCombo(0);

        card.classList.remove('anim-pop', 'anim-shake');
        void card.offsetWidth;
        card.classList.add('anim-shake');

        const newlyAdded = addMistakeToStorage(q, q.source && SOURCE_TAGS[q.source] ? q.source : 'game');
        if (!sessionMistakes.some(m => m.word === q.word)) sessionMistakes.push(q);

        corrPill.className = 'status-badge warning';
        corrPill.textContent = newlyAdded
            ? '🎯 נשמרה ב"התיקון שלי" לתרגול חוזר!'
            : `🎯 נשארת ב"התיקון שלי" עד ש${g('תצליח', 'תצליחי')}!`;
        corrPill.classList.remove('hidden');

        feedbackArea.classList.remove('hidden');
        document.getElementById('feedback-title').innerHTML = `כמעט! המילה הנכונה היא: <span class="correct-highlight">${escapeHtml(q.word)}</span>`;
        document.getElementById('feedback-tip').textContent = '💡 טיפ: ' + q.tip;
    }

    if (window.fxRound && window.fxRound.onAnswer) window.fxRound.onAnswer(q, isCorrect);
}

// ---- קומבו אש: האש גדלה עם הרצף, וב-5 ברצף מתחיל x2 ----
const COMBO_AT = 5;
function showCombo(n) {
    const pill = document.getElementById('streak-count').parentElement;
    pill.classList.toggle('combo-warm', n >= 3 && n < COMBO_AT);
    pill.classList.toggle('combo-hot', n >= COMBO_AT);
    if (n >= COMBO_AT && n % COMBO_AT === 0) {
        const card = document.getElementById('word-card');
        const pop = document.createElement('div');
        pop.className = 'combo-pop';
        pop.textContent = n === COMBO_AT ? '🔥 קומבו! כוכבים x2' : `🔥 ${n} ברצף!`;
        card.appendChild(pop);
        setTimeout(() => pop.remove(), 1400);
        try { if (navigator.vibrate) navigator.vibrate(n >= 10 ? [60, 40, 60] : 60); } catch (e) {}
    }
}

function nextQuestion() {
    clearTimeout(autoAdvanceTimer);
    // קרב בוס יכול להסתיים לפני שנגמרו השאלות (ניצחון / נגמרו הלבבות)
    if (window.fxRound && window.fxRound.isOver && window.fxRound.isOver()) {
        window.fxRound.finish();
        return;
    }
    currentQuestionIndex++;
    if (currentQuestionIndex < roundQuestions.length) renderQuestion();
    else showSummary();
}

function showSummary() {
    if (window.fxRound && window.fxRound.finish) {
        window.fxRound.finish();
        return;
    }
    apiQuiet('/api/activity', { body: { kind: currentCategory === 'corrections' ? 'corrections' : 'game' } });
    hideAllScreens();
    document.getElementById('summary-screen').classList.remove('hidden');

    const totalQ = roundQuestions.length;
    document.getElementById('summary-score').textContent = `${score}/${totalQ}`;
    document.getElementById('summary-stars-earned').textContent = `+${roundStarsEarned} ⭐`;

    const trophy = document.getElementById('summary-trophy');
    const title = document.getElementById('summary-title');
    const subtitle = document.getElementById('summary-subtitle');

    const ratio = score / totalQ;
    if (ratio >= 0.85) {
        playSound('victory');
        launchConfetti();
        trophy.textContent = '🏆';
        title.textContent = currentDifficulty === 'hard' ? g('אלוף האלופים!', 'אלופת האלופות!') : 'מדהים! כל הכבוד!';
        subtitle.textContent = `שליטה מעולה בכתיב! ${g('המשך', 'המשיכי')} כך.`;
    } else if (ratio >= 0.6) {
        playSound('correct');
        trophy.textContent = '🌟';
        title.textContent = 'עבודה נהדרת!';
        subtitle.textContent = `התקדמת יפה מאוד, עוד קצת תרגול ${g('ותהיה אלוף', 'ותהיי אלופה')}!`;
    } else {
        trophy.textContent = '💪';
        title.textContent = 'אימון מצוין!';
        subtitle.textContent = 'המילים שנשמרו ב"התיקון שלי" מחכות לך לסיבוב ניצחון.';
    }

    const mistakesBox = document.getElementById('summary-mistakes-box');
    const mistakesChips = document.getElementById('summary-mistakes-chips');

    if (sessionMistakes.length > 0) {
        mistakesBox.classList.remove('hidden');
        mistakesChips.innerHTML = '';
        sessionMistakes.forEach(item => {
            const chip = document.createElement('span');
            chip.className = 'word-chip';
            chip.textContent = item.word;
            mistakesChips.appendChild(chip);
        });
    } else {
        mistakesBox.classList.add('hidden');
    }
}

function restartCurrentCategory() {
    startGame(currentCategory);
}

// -------------------------------------------------------------------------
// 8. "בלש פסקאות" – סיפורים מתחלפים מהשרת, עם שגיאות שנשתלות כל פעם במילים אחרות
// -------------------------------------------------------------------------
let currentStory = null;
let storiesPlayed = 0;
let detectiveState = { tokens: [], selectedTokenIdx: -1, fixedCount: 0, totalFixes: 0, completed: false, misclicks: 0 };
const DETECTIVE_FREE_MISCLICKS = 3;

function startDetectiveMode() {
    initAudio();
    hideAllScreens();
    document.getElementById('detective-screen').classList.remove('hidden');
    document.getElementById('detective-stars-count').textContent = totalStars;
    if (currentStory && !detectiveState.completed) {
        renderDetectiveTokens();
        return;
    }
    loadNextDetectiveStory();
}

async function loadNextDetectiveStory() {
    const box = document.getElementById('detective-paragraph-box');
    const nextBtn = document.getElementById('btn-next-story');
    box.innerHTML = '<div class="scan-loading"><span class="spinner dark"></span> מביא סיפור חדש...</div>';
    document.getElementById('detective-fix-box').classList.add('hidden');
    document.getElementById('detective-tip-banner').classList.add('hidden');
    setBusy(nextBtn, true, 'טוען...');
    try {
        const story = await api('/api/detective-story');
        storiesPlayed++;
        loadDetectiveStory(story);
    } catch (err) {
        box.innerHTML = `<div class="scan-error">⚠️ ${escapeHtml(err.message)}</div>`;
    } finally {
        setBusy(nextBtn, false);
    }
}

function loadDetectiveStory(story) {
    currentStory = story;
    document.getElementById('detective-story-num').textContent = storiesPlayed;
    document.getElementById('detective-story-title').textContent = story.title + (story.source === 'ai' ? ' ✨' : '');
    document.getElementById('detective-fix-box').classList.add('hidden');
    document.getElementById('detective-tip-banner').classList.add('hidden');

    const fixMap = {};
    story.fixes.forEach(f => { fixMap[f.wrong] = f; });

    detectiveState = {
        tokens: story.text.split(/\s+/).map((raw, i) => {
            const match = raw.match(/^([^֐-׿]*)([֐-׿][֐-׿'"׳״]*[֐-׿]|[֐-׿])([^֐-׿]*)$/);
            const prefix = match ? match[1] : '';
            const core = match ? match[2] : raw;
            const suffix = match ? match[3] : '';
            return { index: i, prefix, core, suffix, fixInfo: fixMap[core] || null, isFixed: false };
        }),
        selectedTokenIdx: -1,
        fixedCount: 0,
        totalFixes: story.fixes.length,
        completed: false,
        misclicks: 0 // לחיצות על מילים תקינות – הרבה ניחושים מבטלים את בונוס הסיום
    };

    updateDetectiveProgress();
    renderDetectiveTokens();
}

function updateDetectiveProgress() {
    document.getElementById('detective-found-pill').textContent =
        `תוקנו ${detectiveState.fixedCount} מתוך ${detectiveState.totalFixes}`;
}

function renderDetectiveTokens() {
    const box = document.getElementById('detective-paragraph-box');
    box.innerHTML = '';

    detectiveState.tokens.forEach((tok, idx) => {
        if (tok.prefix) box.appendChild(document.createTextNode(tok.prefix));

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'story-word-btn';
        if (tok.isFixed) {
            btn.classList.add('fixed-word');
            btn.disabled = true;
        } else if (detectiveState.selectedTokenIdx === idx) {
            btn.classList.add('selected-wrong');
        }
        btn.textContent = tok.core;
        btn.onclick = () => onDetectiveWordClick(idx);
        box.appendChild(btn);

        if (tok.suffix) box.appendChild(document.createTextNode(tok.suffix));
        box.appendChild(document.createTextNode(' '));
    });
}

function onDetectiveWordClick(idx) {
    const tok = detectiveState.tokens[idx];
    if (!tok || tok.isFixed) return;

    if (!tok.fixInfo) {
        playSound('soft');
        detectiveState.misclicks++;
        if (detectiveState.misclicks === DETECTIVE_FREE_MISCLICKS + 1 && !detectiveState.completed) {
            showToast(`🔍 "${tok.core}" כתובה נכון. הרבה ניחושים – בונוס הסיום ירד. כדאי לקרוא לאט 🙂`);
        } else {
            showToast(`✓ "${tok.core}" כתובה נכון! ${g('חפש', 'חפשי')} מילה אחרת עם שגיאה.`);
        }
        return;
    }

    detectiveState.selectedTokenIdx = idx;
    renderDetectiveTokens();

    const fixInput = document.getElementById('detective-fix-input');
    document.getElementById('detective-fix-label').innerHTML = `מצאת שגיאה במילה <span class="typo-pill-wrong">${escapeHtml(tok.core)}</span>! ${g('כתוב', 'כתבי')} אותה נכון:`;
    fixInput.value = '';
    const giveUp = document.querySelector('.detective-giveup');
    if (giveUp) giveUp.textContent = `🤷 לא ${g('יודע', 'יודעת')} – תראו לי איך כותבים`;
    document.getElementById('detective-fix-box').classList.remove('hidden');

    fixInput.onkeydown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            submitDetectiveFix();
        }
    };
    setTimeout(() => fixInput.focus(), 60);
}

// בונה פריט תרגול מתוך תיקון בסיפור: האות החסרה = האות שבה הייתה הטעות
const CONFUSION_SETS = [['א', 'ע', 'ה'], ['ק', 'כ'], ['כ', 'ח'], ['ב', 'ו'], ['ת', 'ט'], ['ש', 'ס']];
const SET_TO_CAT = ['ahe', 'qk', 'kh', 'bv', 'tt', 'ss'];
function itemFromFix(fix, storyTitle) {
    const { wrong, correct } = fix;
    let missingIndex = 0;
    let category = 'ahe';
    let options = ['א', 'ע', 'ה'];
    if (wrong.length === correct.length) {
        for (let i = 0; i < correct.length; i++) {
            if (wrong[i] === correct[i]) continue;
            const a = baseLetter(correct[i]);
            const b = baseLetter(wrong[i]);
            const setIdx = CONFUSION_SETS.findIndex(s => s.includes(a) && s.includes(b));
            if (setIdx >= 0) {
                missingIndex = i;
                category = SET_TO_CAT[setIdx];
                options = CONFUSION_SETS[setIdx];
            }
            break;
        }
    }
    return {
        word: correct,
        category,
        missingIndex,
        options,
        context: `🕵️ מתוך הסיפור "${storyTitle}": איך כותבים נכון? ___`,
        tip: fix.tip
    };
}

function submitDetectiveFix() {
    const idx = detectiveState.selectedTokenIdx;
    if (idx < 0) return;

    const tok = detectiveState.tokens[idx];
    const input = document.getElementById('detective-fix-input');
    const typed = normalizeHebrewInput(input.value);
    const expected = normalizeHebrewInput(tok.fixInfo.correct);

    if (!typed) {
        input.focus();
        return;
    }

    if (typed === expected) {
        playSound('correct');
        tok.core = tok.fixInfo.correct;
        tok.isFixed = true;
        detectiveState.selectedTokenIdx = -1;
        detectiveState.fixedCount++;

        // מילה שהרמז הראה שווה פחות ממילה שהילד מצא לבד
        const earned = tok.hinted ? 1 : 2;
        addStars(earned);
        updateDetectiveProgress();
        renderDetectiveTokens();

        document.getElementById('detective-fix-box').classList.add('hidden');
        const tipBanner = document.getElementById('detective-tip-banner');
        tipBanner.innerHTML = `✅ מצוין! <strong>${escapeHtml(tok.fixInfo.correct)}</strong> (+${earned} ⭐) • 💡 ${escapeHtml(tok.fixInfo.tip)}`;
        tipBanner.classList.remove('hidden');

        if (detectiveState.fixedCount === detectiveState.totalFixes && !detectiveState.completed) {
            detectiveState.completed = true;
            apiQuiet('/api/activity', { body: { kind: 'detective' } });
            playSound('victory');
            launchConfetti();
            const champ = g('אלוף', 'אלופה');
            if (detectiveState.misclicks <= DETECTIVE_FREE_MISCLICKS) {
                addStars(3);
                showToast(`🏆 ${champ}! תיקנת את כל השגיאות בסיפור (+3 ⭐ בונוס)!`);
            } else {
                showToast(`🏆 ${champ}! תיקנת את כל השגיאות. בפעם הבאה – פחות ניחושים, ויהיה גם בונוס 😉`);
            }
        }
    } else {
        playSound('wrong');
        input.classList.add('anim-shake');
        setTimeout(() => input.classList.remove('anim-shake'), 350);
        addMistakeToStorage(itemFromFix(tok.fixInfo, currentStory.title), 'detective');
        showToast(`❌ לא מדויק, ${g('נסה', 'נסי')} שוב! רמז: ${tok.fixInfo.tip}`);
        input.focus();
    }
}

// "לא יודע": מראים את התיקון (בלי כוכבים), המילה נכנסת ל"התיקון שלי" – ואפשר להמשיך ולסיים את הסיפור
function revealDetectiveFix() {
    const idx = detectiveState.selectedTokenIdx;
    if (idx < 0) return;
    const tok = detectiveState.tokens[idx];
    tok.core = tok.fixInfo.correct;
    tok.isFixed = true;
    tok.revealed = true;
    detectiveState.selectedTokenIdx = -1;
    detectiveState.fixedCount++;
    addMistakeToStorage(itemFromFix(tok.fixInfo, currentStory.title), 'detective');
    updateDetectiveProgress();
    renderDetectiveTokens();
    document.getElementById('detective-fix-box').classList.add('hidden');
    const tipBanner = document.getElementById('detective-tip-banner');
    tipBanner.innerHTML = `📖 כותבים כך: <strong>${escapeHtml(tok.fixInfo.correct)}</strong> • 💡 ${escapeHtml(tok.fixInfo.tip)}<br><span style="font-size:0.85em; opacity:0.8;">המילה נוספה ל"התיקון שלי" – נתרגל אותה 💪</span>`;
    tipBanner.classList.remove('hidden');
    if (window.bSay) bSay(tok.fixInfo.correct, 0.85, true);
    if (detectiveState.fixedCount === detectiveState.totalFixes && !detectiveState.completed) {
        detectiveState.completed = true;
        apiQuiet('/api/activity', { body: { kind: 'detective' } });
        playSound('victory');
        showToast(`🏁 סיימת את הסיפור! ${g('בוא', 'בואי')} לסיפור הבא`);
    }
}

function giveDetectiveHint() {
    const unfixed = detectiveState.tokens.find(t => t.fixInfo && !t.isFixed);
    if (!unfixed) {
        showToast('🌟 כבר תיקנת את כל השגיאות בסיפור!');
        return;
    }
    unfixed.hinted = true;
    onDetectiveWordClick(unfixed.index);
    showToast(`💡 רמז: ${g('שים', 'שימי')} לב למילה "${unfixed.core}"! (מילה מרמז = ⭐ אחד)`);
}

function nextDetectiveStory() {
    loadNextDetectiveStory();
}

// -------------------------------------------------------------------------
// 9. "כתיבת פסקה חופשית" – נושאים מתחלפים + בדיקה בשרת (מילון + AI אם מחובר)
// -------------------------------------------------------------------------
let currentPrompt = '';
let currentTargetWords = [];
let lastCheckResult = null;
const REWARD_WORDS = 20; // כמו בשרת: פסקה מושלמת עם לפחות 20 מילים מקבלת כוכבים

// טיוטת הפסקה נשמרת במכשיר, כדי שרענון של הדף לא ימחק אותה
function draftKey() {
    return ME && ME.child ? `aluf-draft-${ME.child.id}` : null;
}
function saveDraft() {
    const key = draftKey();
    if (!key) return;
    try {
        localStorage.setItem(key, JSON.stringify({
            prompt: currentPrompt,
            targets: currentTargetWords,
            text: document.getElementById('writer-textarea').value
        }));
    } catch (e) {}
}
function restoreDraft() {
    const key = draftKey();
    if (!key) return false;
    try {
        const d = JSON.parse(localStorage.getItem(key) || 'null');
        if (!d || !d.prompt || !d.text || !d.text.trim()) return false;
        currentPrompt = d.prompt;
        currentTargetWords = Array.isArray(d.targets) ? d.targets : [];
        document.getElementById('writer-prompt-text').textContent = currentPrompt;
        document.getElementById('writer-textarea').value = d.text;
        document.getElementById('writer-report-box').classList.add('hidden');
        lastCheckResult = null;
        onWriterInput();
        return true;
    } catch (e) {
        return false;
    }
}

function startWriterMode() {
    initAudio();
    hideAllScreens();
    document.getElementById('writer-screen').classList.remove('hidden');
    document.getElementById('writer-stars-count').textContent = totalStars;
    if (!currentPrompt && !restoreDraft()) loadNextWriterPrompt();
}

async function loadNextWriterPrompt() {
    const promptEl = document.getElementById('writer-prompt-text');
    const btn = document.getElementById('btn-new-prompt');
    promptEl.innerHTML = '<span class="spinner dark"></span> מחפש רעיון...';
    setBusy(btn, true, 'טוען...');
    try {
        const p = await api('/api/writer-prompt');
        currentPrompt = p.prompt;
        promptEl.textContent = currentPrompt + (p.source === 'ai' ? ' ✨' : '');
    } catch (err) {
        currentPrompt = `✍️ ${g('כתוב', 'כתבי')} על הדבר הכי מעניין שקרה לך השבוע!`;
        promptEl.textContent = currentPrompt;
    } finally {
        setBusy(btn, false);
    }

    document.getElementById('writer-textarea').value = '';
    document.getElementById('writer-report-box').classList.add('hidden');
    lastCheckResult = null;

    // 3 מילות יעד: עדיפות למילים מ"התיקון שלי", והשלמה מהמאגר הכללי
    const picked = [];
    const seenSet = new Set();
    [...shuffleArray(savedMistakes), ...shuffleArray(ALL_WORDS_FLAT)].forEach(w => {
        if (picked.length < 3 && !seenSet.has(w.word)) {
            picked.push(w.word);
            seenSet.add(w.word);
        }
    });
    currentTargetWords = picked;
    onWriterInput();
    saveDraft();
}

function onWriterInput() {
    const text = document.getElementById('writer-textarea').value;
    const words = text.trim() ? text.trim().split(/\s+/) : [];
    document.getElementById('writer-word-count').textContent = words.length >= REWARD_WORDS
        ? `${words.length} מילים ✓`
        : `${words.length}/${REWARD_WORDS} מילים`;
    saveDraft();

    const chipsContainer = document.getElementById('writer-target-chips');
    chipsContainer.innerHTML = '';
    let matchedCount = 0;

    currentTargetWords.forEach(tw => {
        const isMatched = text.includes(tw);
        if (isMatched) matchedCount++;
        const chip = document.createElement('span');
        chip.className = 'target-word-chip' + (isMatched ? ' matched' : '');
        chip.textContent = (isMatched ? '✅ ' : '⬜ ') + tw;
        chipsContainer.appendChild(chip);
    });

    document.getElementById('writer-targets-status').textContent =
        `${matchedCount}/${currentTargetWords.length} מילות יעד שולבו`;
}

async function checkFreeParagraph() {
    const text = document.getElementById('writer-textarea').value.trim();
    const reportBox = document.getElementById('writer-report-box');
    const btn = document.getElementById('btn-check-paragraph');

    if (text.length < 12) {
        playSound('wrong');
        showToast(`✍️ ${g('כתוב', 'כתבי')} פסקה של לפחות 2–3 משפטים לפני הבדיקה!`);
        return;
    }

    setBusy(btn, true, 'בודק את הפסקה...');
    reportBox.className = 'writer-report-box';
    reportBox.innerHTML = '<div class="scan-loading"><span class="spinner dark"></span> המורה החכם קורא את הפסקה שלך...</div>';
    reportBox.classList.remove('hidden');

    let result;
    try {
        result = await api('/api/check-paragraph', {
            body: { text, prompt: currentPrompt, targetWords: currentTargetWords }
        });
    } catch (err) {
        reportBox.className = 'writer-report-box has-issues';
        reportBox.innerHTML = `⚠️ לא הצלחנו לבדוק עכשיו: ${escapeHtml(err.message)}. ${g('נסה', 'נסי')} שוב בעוד רגע.`;
        setBusy(btn, false);
        return;
    }
    setBusy(btn, false);
    lastCheckResult = { ...result, text };
    if (result.mistakesList) setMistakes(result.mistakesList);

    const engineNote = result.engine === 'offline'
        ? `<div class="engine-note">${escapeHtml(result.note || 'נבדק לפי מילון עברי ומאגר מילים נפוצות')}</div>`
        : '<div class="engine-note">נבדק ע"י AI ואומת מול מילון עברי ✓</div>';
    const suggestionsHtml = renderParagraphSuggestions(result.suggestions || []);

    if (result.isClean && result.missingTargets.length === 0) {
        reportBox.className = 'writer-report-box clean';
        // השרת מחליט על הכוכבים (ומוסיף אותם בעצמו)
        const awarded = result.starsAwarded || 0;
        let rewardLine = '';
        if (awarded) {
            rewardLine = `קיבלת ${awarded}+ כוכבים!`;
        } else if (result.rewardNote === 'short') {
            rewardLine = `<div style="font-size:0.85rem;">⭐ כוכבים מקבלים על פסקה של לפחות ${result.rewardWords || REWARD_WORDS} מילים – ${g('הוסף', 'הוסיפי')} עוד משפט ${g('ובדוק', 'ובדקי')} שוב!</div>`;
        } else if (result.rewardNote === 'repeat') {
            rewardLine = `<div style="font-size:0.85rem;">⭐ על הנושא הזה כבר קיבלת כוכבים היום. רוצה עוד? ${g('לחץ', 'לחצי')} על "נושא אחר" 🙂</div>`;
        }
        reportBox.innerHTML = `
            <div style="font-weight:900; font-size:1rem;">🏆 פסקה מושלמת! ${awarded ? rewardLine : ''}</div>
            ${awarded ? '' : rewardLine}
            <div>${escapeHtml(result.encouragement || '')}</div>
            <div>שילבת את כל מילות היעד ולא נמצאו שגיאות כתיב! אפשר לשלוח להורים בוואטסאפ 📲</div>
            ${suggestionsHtml}
            ${engineNote}
        `;
        if (awarded) {
            addStars(awarded, { sync: false });
            playSound('victory');
            launchConfetti();
        } else {
            playSound('correct');
        }
        return;
    }

    reportBox.className = 'writer-report-box has-issues';
    let html = `<div style="font-weight:800;">${escapeHtml(result.encouragement || '🔍 דוח בדיקת הפסקה שלך:')}</div>`;

    if (result.mistakes.length > 0) {
        html += '<ul class="mistakes-ul">';
        result.mistakes.forEach(t => {
            html += `<li>כתבת <span class="typo-pill-wrong">${escapeHtml(t.wrong)}</span> ➔ צריך לכתוב <span class="typo-pill-right">${escapeHtml(t.correct)}</span>
                ${t.tip ? `<div class="mistake-tip">💡 ${escapeHtml(t.tip)}</div>` : ''}</li>`;
        });
        html += '</ul>';
        html += `<div style="font-size:0.8rem; font-weight:800; color:#9a3412;">🎯 ${result.newlySaved > 0 ? `${result.newlySaved} מילים חדשות נוספו אוטומטית ל"התיקון שלי"` : 'המילים שמורות אצלך ב"התיקון שלי"'}!</div>`;
    }

    if (result.missingTargets.length > 0) {
        html += `<div>🎯 <strong>מילות יעד שעדיין חסרות בפסקה:</strong> ${result.missingTargets.map(w => `<span class="target-missing">${escapeHtml(w)}</span>`).join(', ')}</div>`;
    }

    html += suggestionsHtml;
    if (result.mistakes.length || result.missingTargets.length) {
        const todo = result.mistakes.length
            ? `${g('תקן', 'תקני')} את המילים למעלה`
            : `${g('שלב', 'שלבי')} בפסקה את מילות היעד`;
        html += `<div style="font-size:0.82rem; font-weight:700;">${todo} ${g('ולחץ', 'ולחצי')} שוב על "בדיקת פסקה" כדי לקבל +5 כוכבים!</div>`;
    }
    html += engineNote;
    reportBox.innerHTML = html;
    playSound('wrong');
}

// "כדאי לבדוק": מילים שקיימות במילון אבל כנראה לא אלה שהתכוונת אליהן (מעוד/מאוד, אם/עם)
function renderParagraphSuggestions(list) {
    if (!list.length) return '';
    return `<div class="suggest-box">
        <div style="font-weight:900;">💭 כדאי לבדוק גם את אלה:</div>
        ${list.map((s, i) => `
            <div class="suggest-row">
                <span class="typo-pill-wrong">${escapeHtml(s.wrong)}</span>
                ${s.correct ? `➔ אולי <span class="typo-pill-right">${escapeHtml(s.correct)}</span>?` : ''}
                <div class="mistake-tip">💡 ${escapeHtml(s.tip || '')}</div>
                ${s.correct ? `<div class="suggest-actions">
                    <button class="suggest-chip" onclick="acceptSuggestion(${i}, this)">✔ כן, התכוונתי ל"${escapeHtml(s.correct)}"</button>
                    <button class="suggest-chip keep" onclick="this.closest('.suggest-row').remove()">✋ כתבתי נכון</button>
                </div>` : ''}
            </div>`).join('')}
    </div>`;
}

async function acceptSuggestion(idx, btn) {
    if (!lastCheckResult) return;
    const s = (lastCheckResult.suggestions || [])[idx];
    if (!s || !s.correct) return;
    setBusy(btn, true, 'שומר...');
    try {
        const res = await api('/api/paragraph/accept', { body: { text: lastCheckResult.text, wrong: s.wrong, correct: s.correct, tip: s.tip } });
        setMistakes(res.mistakesList);
        const textarea = document.getElementById('writer-textarea');
        textarea.value = textarea.value.replace(new RegExp(`(^|[^\\u05D0-\\u05EA])${s.wrong}(?=$|[^\\u05D0-\\u05EA])`), `$1${s.correct}`);
        onWriterInput();
        btn.closest('.suggest-row').innerHTML = `✅ תוקן ל-<span class="typo-pill-right">${escapeHtml(s.correct)}</span> ונשמר ב"התיקון שלי"`;
    } catch (err) {
        showToast('⚠️ ' + err.message);
        setBusy(btn, false);
    }
}

function shareParagraphToParents() {
    const text = document.getElementById('writer-textarea').value.trim();
    if (!text) {
        showToast(`✍️ ${g('כתוב', 'כתבי')} קודם פסקה כדי לשלוח להורים!`);
        return;
    }

    let shareMsg = `🏆 *אלוף הכתיב!*\n*המשימה:* ${currentPrompt}\n\n*הפסקה שכתבתי:*\n${text}`;
    if (lastCheckResult && lastCheckResult.text === text && lastCheckResult.mistakes.length) {
        shareMsg += `\n\n*אחרי תיקון:*\n${lastCheckResult.correctedText}\n\n*מילים שתיקנתי:* ${lastCheckResult.mistakes.map(m => `${m.wrong} ➔ ${m.correct}`).join(', ')}`;
    }
    shareMsg += `\n\n⭐ סה״כ כוכבים שלי במשחק: ${totalStars}`;

    if (navigator.share) {
        navigator.share({ title: 'אלוף הכתיב! - הפסקה שלי', text: shareMsg }).catch(() => {});
    } else {
        window.open(`https://wa.me/?text=${encodeURIComponent(shareMsg)}`, '_blank');
    }
}

function nextWriterPrompt() {
    loadNextWriterPrompt();
}

// -------------------------------------------------------------------------
// 10. חזרה לבית, מודאל יציאה, קוד משפחתי ואתחול
// -------------------------------------------------------------------------
function confirmExit() {
    if (currentQuestionIndex > 0 && currentQuestionIndex < roundQuestions.length) {
        document.getElementById('exit-modal').classList.remove('hidden');
    } else {
        showMenu();
    }
}

function closeExitModal() {
    document.getElementById('exit-modal').classList.add('hidden');
}

function confirmExitNow() {
    closeExitModal();
    showMenu();
}

function showMenu() {
    clearTimeout(autoAdvanceTimer);
    try {
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
        if (window.bStop) bStop();
    } catch (e) {}

    window.fxRound = null;
    hideAllScreens();
    document.getElementById('menu-screen').classList.remove('hidden');
    initMenuCounts();
    if (window.renderHome) window.renderHome();
}

function escapeHtml(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// --- כניסה ---
function hideAuthScreens() {
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('child-picker').classList.add('hidden');
}

let googleScriptLoaded = false;
function showLogin(message) {
    document.getElementById('loading-overlay').classList.add('hidden');
    hideAuthScreens();
    document.getElementById('login-screen').classList.remove('hidden');
    const err = document.getElementById('login-error');
    err.classList.toggle('hidden', !message);
    err.textContent = message || '';
    document.getElementById('dev-login-btn').classList.toggle('hidden', !APP_CONFIG.devLogin);
    document.getElementById('google-missing').classList.toggle('hidden', Boolean(APP_CONFIG.googleClientId) || APP_CONFIG.devLogin);
    if (APP_CONFIG.googleClientId && !googleScriptLoaded) {
        googleScriptLoaded = true;
        const s = document.createElement('script');
        s.src = 'https://accounts.google.com/gsi/client';
        s.async = true;
        s.onload = renderGoogleButton;
        document.head.appendChild(s);
    } else if (APP_CONFIG.googleClientId) {
        renderGoogleButton();
    }
}

function renderGoogleButton() {
    if (!window.google || !google.accounts) return;
    google.accounts.id.initialize({ client_id: APP_CONFIG.googleClientId, callback: onGoogleCredential, ux_mode: 'popup' });
    google.accounts.id.renderButton(document.getElementById('google-btn'), {
        theme: 'filled_blue', size: 'large', shape: 'pill', text: 'signin_with', locale: 'he', width: 260
    });
}

async function onGoogleCredential(response) {
    try {
        await api('/api/auth/google', { body: { credential: response.credential } });
        boot();
    } catch (err) {
        showLogin(err.message);
    }
}

async function devLogin(btn) {
    setBusy(btn, true, 'מתחבר...');
    try {
        await api('/api/auth/dev', { body: {} });
        boot();
    } catch (err) {
        showLogin(err.message);
    } finally {
        setBusy(btn, false);
    }
}

async function submitPairCode(btn) {
    const code = document.getElementById('pair-code-input').value.replace(/\D/g, '');
    if (code.length !== 6) {
        showToast('הקוד צריך להיות 6 ספרות');
        return;
    }
    setBusy(btn, true, 'בודק...');
    try {
        await api('/api/auth/pair', { body: { code } });
        document.getElementById('pair-code-input').value = '';
        boot();
    } catch (err) {
        showLogin(err.message);
    } finally {
        setBusy(btn, false);
    }
}

async function logout() {
    if (!confirm('להתנתק מהמכשיר הזה?')) return;
    try { await api('/api/auth/logout', { body: {} }); } catch (e) {}
    ME = null;
    location.reload();
}

// --- "מי משחק?" (רק בחשבון הורה) ---
function showChildPicker() {
    document.getElementById('loading-overlay').classList.add('hidden');
    hideAuthScreens();
    const list = document.getElementById('child-picker-list');
    const children = (ME && ME.children) || [];
    list.innerHTML = children.map(c => `
        <button class="child-pick-btn" onclick="pickChild(${c.id})">
            <span class="child-pick-avatar">${escapeHtml(c.avatar)}</span>
            <span class="child-pick-name">${escapeHtml(c.name)}</span>
            <span class="child-pick-stars">⭐ ${c.stars}</span>
        </button>`).join('');
    document.getElementById('add-child-form').classList.toggle('collapsed', children.length > 0);
    document.getElementById('child-picker').classList.remove('hidden');
}

async function pickChild(id) {
    try {
        await api('/api/me/child', { body: { childId: id } });
        boot();
    } catch (err) {
        showToast('⚠️ ' + err.message);
    }
}

async function addChildFromPicker(btn) {
    const name = document.getElementById('new-child-name').value.trim();
    const gender = (document.querySelector('input[name=new-child-gender]:checked') || {}).value || 'boy';
    if (!name) {
        showToast('מה השם?');
        return;
    }
    setBusy(btn, true, 'מוסיף...');
    try {
        const res = await api('/api/children', { body: { name, gender } });
        document.getElementById('new-child-name').value = '';
        await pickChild(res.child.id);
    } catch (err) {
        showToast('⚠️ ' + err.message);
    } finally {
        setBusy(btn, false);
    }
}

function openProfileMenu() {
    if (!ME) return;
    if (ME.role === 'parent') {
        showChildPicker();
    } else {
        // ילד לא מתנתק בלחיצה בטעות – ניתוק מכשיר נעשה מאזור ההורים
        playSound('correct');
        showToast(`👋 היי ${ME.child.name}! יש לך ${totalStars} ⭐`);
    }
}

async function boot() {
    const loading = document.getElementById('loading-overlay');
    loading.classList.remove('hidden');
    hideAuthScreens();
    try {
        APP_CONFIG = await (await fetch('/api/config')).json();
        const meRes = await fetch('/api/me');
        if (meRes.status === 401) {
            showLogin();
            return;
        }
        ME = await meRes.json();
        if (!ME.child) {
            showChildPicker();
            return;
        }
        const [state, words] = await Promise.all([api('/api/state'), api('/api/words')]);
        setWordBank(words.bank);
        totalStars = state.stars || 0;
        currentDifficulty = state.difficulty || 'easy';
        seenWordsMap = state.seen || {};
        setMistakes(state.mistakes);
        applyAiVisibility();
        document.getElementById('profile-avatar').textContent = ME.child.avatar;
        document.getElementById('profile-name').textContent = ME.child.name;
        document.getElementById('parents-link').classList.toggle('hidden', ME.role !== 'parent');
        currentPrompt = '';
        currentStory = null;
        loading.classList.add('hidden');
        showMenu();
    } catch (err) {
        document.getElementById('loading-text').innerHTML =
            `⚠️ לא הצלחנו להתחבר לשרת<br><span style="font-size:0.85rem">${escapeHtml(err.message)}</span><br><button class="btn-modal-primary" style="margin-top:12px" onclick="boot()">לנסות שוב</button>`;
    }
}

// שליחת נתונים שנשארו בתור לפני סגירת הדף
// (fetch עם keepalive ולא sendBeacon, כי צריך header מותאם)
window.addEventListener('pagehide', () => {
    const send = (path, body) => fetch(path, {
        method: 'POST', keepalive: true,
        headers: { 'content-type': 'application/json', 'x-requested-with': 'aluf' },
        body: JSON.stringify(body)
    }).catch(() => {});
    if (pendingAttempts.length) { send('/api/attempts', { attempts: pendingAttempts }); pendingAttempts = []; }
    if (pendingStars) { send('/api/stars', { delta: pendingStars }); pendingStars = 0; }
});

window.addEventListener('DOMContentLoaded', boot);

// -------------------------------------------------------------------------
// המסך לא נכבה באמצע משחק (Wake Lock): נדלק בכל נגיעה, ומשתחרר אחרי 5 דקות בלי נגיעה
// כדי לא לרוקן סוללה כששוכחים את הטלפון פתוח. בדפדפן שלא תומך – פשוט לא קורה כלום
// -------------------------------------------------------------------------
const keepAwake = (() => {
    const IDLE_MS = 5 * 60 * 1000;
    let lock = null;
    let idleTimer = null;
    let asking = false;
    async function grab() {
        if (lock || asking || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
        asking = true;
        try {
            lock = await navigator.wakeLock.request('screen');
            lock.addEventListener('release', () => { lock = null; });
        } catch (e) {
            lock = null; // למשל מצב חיסכון בסוללה – לא נורא
        } finally {
            asking = false;
        }
    }
    function release() {
        clearTimeout(idleTimer);
        idleTimer = null;
        if (lock) { lock.release().catch(() => {}); lock = null; }
    }
    function touch() {
        grab();
        clearTimeout(idleTimer);
        idleTimer = setTimeout(release, IDLE_MS);
    }
    ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, touch, { passive: true, capture: true }));
    // חזרה לאפליקציה (הדפדפן משחרר את הנעילה כשעוברים לאפליקציה אחרת)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && idleTimer) grab(); });
    return { touch, release, get active() { return !!lock; } };
})();
