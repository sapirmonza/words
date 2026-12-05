// =============================================================================
// חיית הכתיב: דרקון שמצויר ב-SVG ב-5 שלבים, עם אנימציות (מצמוץ, קפיצה, כנפיים,
// זנב, אש) ואביזרים שיושבים בדיוק במקום בכל שלב.
// petSvg({ stage, skin, equip, sleeping, size, animate }) מחזיר מחרוזת SVG.
// =============================================================================

// ---- צבעים לכל "עור" ----
const PET_SKINS = {
    green: { body: '#6BD66B', belly: '#FFF4B8', wing: '#3BA55C', spike: '#2F855A', horn: '#FFE08A', egg: '#FFF7E0' },
    sky: { body: '#6EC6FF', belly: '#E3F5FF', wing: '#2B9BE0', spike: '#1E6FA8', horn: '#FFE08A', egg: '#F0F9FF' },
    pink: { body: '#FF9ECF', belly: '#FFE6F3', wing: '#F062A8', spike: '#C2417F', horn: '#FFF1A8', egg: '#FFF0F7' },
    purple: { body: '#B794F6', belly: '#F3EBFF', wing: '#805AD5', spike: '#553C9A', horn: '#FFE08A', egg: '#F7F2FF' },
    red: { body: '#FF6B5B', belly: '#FFE3B0', wing: '#E53E3E', spike: '#9B2C2C', horn: '#FFD27A', egg: '#FFF1E6' },
    gold: { body: '#F6C343', belly: '#FFF7D6', wing: '#D69E2E', spike: '#B7791F', horn: '#FFFFFF', egg: '#FFFBEA' },
    galaxy: { body: 'url(#gal-UID)', belly: '#D6CCFF', wing: '#3B1E8C', spike: '#A78BFA', horn: '#FDE68A', egg: '#3B2A80', starry: true },
    rainbow: { body: 'url(#rb-UID)', belly: '#FFFFFF', wing: '#A78BFA', spike: '#F472B6', horn: '#FDE68A', egg: '#FFFDF5' }
};

// ---- הראש בכל שלב: ממנו נגזרים מקום העיניים, הכובע והצוואר ----
const PET_HEADS = [
    { hx: 100, hy: 122, r: 38 }, // ביצה (הפנים על הביצה)
    { hx: 100, hy: 94, r: 44 },  // אפרוח שבוקע
    { hx: 100, hy: 84, r: 40 },  // דרקון תינוק
    { hx: 100, hy: 72, r: 36 },  // דרקון צעיר
    { hx: 100, hy: 64, r: 37 }   // דרקון ענק
];

let petUid = 0;

function petFace(h, c, sleeping) {
    const { hx, hy, r } = h;
    const ex = r * 0.36;
    const ey = hy - r * 0.04;
    const cheeks = `<ellipse cx="${hx - r * 0.6}" cy="${hy + r * 0.28}" rx="${r * 0.13}" ry="${r * 0.08}" fill="#FF8FA3" opacity="0.65"/>
        <ellipse cx="${hx + r * 0.6}" cy="${hy + r * 0.28}" rx="${r * 0.13}" ry="${r * 0.08}" fill="#FF8FA3" opacity="0.65"/>`;
    if (sleeping) {
        return `${cheeks}
            <path d="M${hx - ex - r * 0.16} ${ey} q${r * 0.16} ${r * 0.14} ${r * 0.32} 0" fill="none" stroke="#1B1838" stroke-width="${r * 0.06}" stroke-linecap="round"/>
            <path d="M${hx + ex - r * 0.16} ${ey} q${r * 0.16} ${r * 0.14} ${r * 0.32} 0" fill="none" stroke="#1B1838" stroke-width="${r * 0.06}" stroke-linecap="round"/>
            <ellipse cx="${hx}" cy="${hy + r * 0.36}" rx="${r * 0.07}" ry="${r * 0.05}" fill="#1B1838" opacity="0.7"/>`;
    }
    const eye = (x) => `<g class="pet-eye">
            <ellipse cx="${x}" cy="${ey}" rx="${r * 0.22}" ry="${r * 0.27}" fill="#fff"/>
            <ellipse cx="${x + r * 0.03}" cy="${ey + r * 0.04}" rx="${r * 0.14}" ry="${r * 0.17}" fill="#1B1838"/>
            <circle cx="${x + r * 0.09}" cy="${ey - r * 0.05}" r="${r * 0.06}" fill="#fff"/>
            <circle cx="${x - r * 0.04}" cy="${ey + r * 0.1}" r="${r * 0.03}" fill="#fff" opacity="0.8"/>
        </g>`;
    return `${cheeks}
        <g class="pet-blink">${eye(hx - ex)}${eye(hx + ex)}</g>
        <path d="M${hx - r * 0.16} ${hy + r * 0.32} q${r * 0.16} ${r * 0.18} ${r * 0.32} 0" fill="#1B1838" opacity="0.85"/>`;
}

// ---- אביזרים, מצוירים סביב (0,0) לראש ברדיוס 40 ----
const PET_HATS = {
    'hat-top': '<rect x="-30" y="-6" width="60" height="9" rx="4.5" fill="#1F2937"/><rect x="-19" y="-42" width="38" height="38" rx="5" fill="#273244"/><rect x="-19" y="-15" width="38" height="8" fill="#E11D48"/>',
    'hat-crown': '<path d="M-27 0 L-27 -24 L-14 -11 L0 -32 L14 -11 L27 -24 L27 0 Z" fill="#FBBF24" stroke="#B45309" stroke-width="2.5" stroke-linejoin="round"/><circle cx="0" cy="-12" r="4.5" fill="#EF4444"/><circle cx="-16" cy="-6" r="3.2" fill="#3B82F6"/><circle cx="16" cy="-6" r="3.2" fill="#22C55E"/>',
    'hat-cap': '<path d="M-30 2 C-31 -33 31 -33 30 2 Z" fill="#2563EB"/><path d="M6 -1 L54 4 C52 11 18 11 6 6 Z" fill="#1D4ED8"/><circle cx="0" cy="-28" r="4" fill="#1E40AF"/><path d="M-12 -14 h10" stroke="#fff" stroke-width="3" stroke-linecap="round"/>',
    'hat-wizard': '<ellipse cx="0" cy="-2" rx="38" ry="8" fill="#4C1D95"/><path d="M-24 -5 Q-4 -40 14 -70 Q12 -30 24 -5 Z" fill="#7C3AED"/><path d="M0 -36 l2.5 5 5.5 .8 -4 3.9 1 5.5 -5 -2.6 -5 2.6 1 -5.5 -4 -3.9 5.5 -.8 z" fill="#FDE047"/><circle cx="-10" cy="-16" r="2.5" fill="#FDE047"/><circle cx="10" cy="-50" r="2" fill="#FDE047"/>',
    'hat-party': '<path d="M-20 0 L0 -50 L20 0 Z" fill="#F472B6"/><path d="M-12 -20 L12 -20 M-7 -34 L7 -34" stroke="#FDE047" stroke-width="5" stroke-linecap="round"/><circle cx="0" cy="-52" r="7" fill="#22D3EE"/>',
    'hat-pirate': '<path d="M-44 -2 C-32 -36 32 -36 44 -2 C22 -12 -22 -12 -44 -2 Z" fill="#1F2937"/><path d="M-44 -2 C-22 -8 22 -8 44 -2" stroke="#FBBF24" stroke-width="2.5" fill="none"/><circle cx="0" cy="-18" r="5.5" fill="#fff"/><path d="M-4 -12 l8 0" stroke="#fff" stroke-width="2"/>',
    'hat-cowboy': '<ellipse cx="0" cy="-2" rx="46" ry="9" fill="#92400E"/><path d="M-23 -4 C-25 -36 -8 -28 0 -36 C8 -28 25 -36 23 -4 Z" fill="#B45309"/><rect x="-23" y="-12" width="46" height="6" fill="#78350F"/>',
    'hat-beanie': '<path d="M-33 2 C-33 -42 33 -42 33 2 Z" fill="#EF4444"/><path d="M-20 -26 v20 M-6 -32 v26 M8 -32 v26 M22 -26 v20" stroke="#DC2626" stroke-width="3"/><rect x="-35" y="-8" width="70" height="11" rx="5.5" fill="#FECACA"/><circle cx="0" cy="-38" r="9" fill="#fff"/>',
    'hat-viking': '<path d="M-28 -14 C-50 -16 -54 -40 -44 -52 C-42 -36 -34 -26 -22 -24 Z" fill="#FEF3C7" stroke="#D6B98C" stroke-width="1.5"/><path d="M28 -14 C50 -16 54 -40 44 -52 C42 -36 34 -26 22 -24 Z" fill="#FEF3C7" stroke="#D6B98C" stroke-width="1.5"/><path d="M-31 2 C-31 -36 31 -36 31 2 Z" fill="#9CA3AF"/><rect x="-33" y="-7" width="66" height="9" rx="2" fill="#6B7280"/><path d="M0 -34 v26" stroke="#6B7280" stroke-width="5"/>',
    'hat-chef': '<rect x="-23" y="-16" width="46" height="16" rx="2" fill="#fff" stroke="#E5E7EB" stroke-width="2"/><circle cx="-15" cy="-26" r="13" fill="#fff" stroke="#E5E7EB" stroke-width="2"/><circle cx="15" cy="-26" r="13" fill="#fff" stroke="#E5E7EB" stroke-width="2"/><circle cx="0" cy="-33" r="15" fill="#fff" stroke="#E5E7EB" stroke-width="2"/><rect x="-21" y="-18" width="42" height="6" fill="#fff"/>',
    'hat-flowers': [[-30, 4, '#F472B6'], [-20, -4, '#FDE047'], [-8, -8, '#A78BFA'], [5, -9, '#F472B6'], [17, -6, '#FDE047'], [28, 1, '#60A5FA']]
        .map(([x, y, col]) => `<g transform="translate(${x} ${y})"><circle r="7" fill="${col}"/><circle r="2.8" fill="#FFF7D6"/></g>`).join('')
        + '<path d="M-32 6 Q0 -12 32 4" stroke="#22C55E" stroke-width="3" fill="none"/>',
    'hat-unicorn': '<path d="M-8 0 L0 -50 L8 0 Z" fill="#FDE68A" stroke="#F59E0B" stroke-width="1.5"/><path d="M-6 -10 L5 -14 M-4 -22 L4 -26 M-2 -34 L3 -37" stroke="#F59E0B" stroke-width="2"/><circle cx="-14" cy="-6" r="4" fill="#F9A8D4"/><circle cx="14" cy="-6" r="4" fill="#A5B4FC"/>',
    'hat-halo': '<g class="pet-halo"><ellipse cx="0" cy="-18" rx="25" ry="7" fill="none" stroke="#FDE047" stroke-width="6"/><ellipse cx="0" cy="-18" rx="25" ry="7" fill="none" stroke="#FFF9C4" stroke-width="2"/></g>'
};
// אביזר שמתלבש סביב כל הראש (ולא מעליו)
const PET_HEAD_WRAP = {
    'hat-headphones': '<path d="M-44 4 C-46 -62 46 -62 44 4" fill="none" stroke="#111827" stroke-width="7" stroke-linecap="round"/><rect x="-54" y="-12" width="16" height="28" rx="7" fill="#EF4444"/><rect x="38" y="-12" width="16" height="28" rx="7" fill="#EF4444"/>'
};
const PET_FACES = {
    'hat-glasses': '<rect x="-27" y="-8" width="23" height="16" rx="6" fill="#111827"/><rect x="4" y="-8" width="23" height="16" rx="6" fill="#111827"/><path d="M-4 -3 H4" stroke="#111827" stroke-width="3.5"/><path d="M-23 -4 l7 0" stroke="#fff" stroke-width="2.5" opacity="0.5" stroke-linecap="round"/><path d="M8 -4 l7 0" stroke="#fff" stroke-width="2.5" opacity="0.5" stroke-linecap="round"/>',
    'face-stars': ['-14', '14'].map(x => `<path transform="translate(${x} 0)" d="M0 -14 l4 8.5 9.5 1.4 -6.9 6.6 1.6 9.4 -8.2 -4.5 -8.2 4.5 1.6 -9.4 -6.9 -6.6 9.5 -1.4 z" fill="#F472B6" stroke="#BE185D" stroke-width="1.5" opacity="0.92"/>`).join('') + '<path d="M-3 -2 H3" stroke="#BE185D" stroke-width="3"/>',
    'face-nerd': '<circle cx="-14" cy="0" r="11" fill="rgba(255,255,255,0.25)" stroke="#111827" stroke-width="4"/><circle cx="14" cy="0" r="11" fill="rgba(255,255,255,0.25)" stroke="#111827" stroke-width="4"/><path d="M-3 -1 Q0 -4 3 -1" stroke="#111827" stroke-width="3.5" fill="none"/>',
    'face-3d': '<rect x="-29" y="-9" width="58" height="18" rx="4" fill="#fff" stroke="#E5E7EB"/><rect x="-25" y="-6" width="20" height="12" rx="3" fill="#EF4444" opacity="0.75"/><rect x="5" y="-6" width="20" height="12" rx="3" fill="#3B82F6" opacity="0.75"/>',
    'face-monocle': '<circle cx="14" cy="0" r="12" fill="rgba(255,255,255,0.2)" stroke="#D4A017" stroke-width="3.5"/><path d="M24 7 C31 22 27 33 20 42" stroke="#D4A017" stroke-width="1.8" fill="none"/>',
    'face-patch': '<path d="M-42 -16 L42 12" stroke="#111827" stroke-width="2.5"/><ellipse cx="14" cy="1" rx="12" ry="11" fill="#111827"/><path d="M8 -2 l12 0" stroke="#374151" stroke-width="2"/>',
    'face-mask': '<path fill="#DC2626" fill-rule="evenodd" d="M-36 -6 C-22 -15 22 -15 36 -6 L32 9 C20 14 -20 14 -32 9 Z M-22 0 a8 6 0 1 0 16 0 a8 6 0 1 0 -16 0 Z M6 0 a8 6 0 1 0 16 0 a8 6 0 1 0 -16 0 Z"/><path d="M36 -4 L46 -10 M36 2 L47 4" stroke="#DC2626" stroke-width="3" stroke-linecap="round"/>'
};
const PET_NECKS = {
    'hat-bow': '<path d="M0 0 L-19 -11 L-19 11 Z" fill="#E11D48"/><path d="M0 0 L19 -11 L19 11 Z" fill="#E11D48"/><circle r="5.5" fill="#BE123C"/>',
    'neck-scarf': '<path d="M-31 -5 C-10 6 10 6 31 -5 L31 7 C10 18 -10 18 -31 7 Z" fill="#3B82F6"/><path d="M13 7 L23 38 L9 38 L4 9 Z" fill="#2563EB"/><path d="M-20 2 v8 M-6 4 v9 M8 4 v9 M22 1 v8" stroke="#fff" stroke-width="2.5" opacity="0.8"/>',
    'neck-bandana': '<path d="M-31 -4 L31 -4 L0 28 Z" fill="#F97316"/><circle cx="-10" cy="4" r="2.2" fill="#fff"/><circle cx="8" cy="2" r="2.2" fill="#fff"/><circle cx="0" cy="14" r="2.2" fill="#fff"/>',
    'neck-bell': '<path d="M-31 -3 C-10 7 10 7 31 -3" stroke="#DC2626" stroke-width="7" fill="none" stroke-linecap="round"/><circle cx="0" cy="11" r="9" fill="#FBBF24" stroke="#B45309" stroke-width="2"/><path d="M-4 13 H4" stroke="#78350F" stroke-width="2"/>',
    'neck-necklace': [-3, -2, -1, 0, 1, 2, 3].map(i => `<circle cx="${i * 8}" cy="${1 + i * i * 0.9}" r="3.6" fill="#F8FAFC" stroke="#CBD5E1"/>`).join('') + '<path d="M0 12 C-6 6 -12 12 0 22 C12 12 6 6 0 12 Z" fill="#F472B6"/>',
    'neck-medal': '<path d="M-13 -6 L0 18 L13 -6" stroke="#2563EB" stroke-width="7" fill="none" stroke-linejoin="round"/><circle cx="0" cy="25" r="11" fill="#FBBF24" stroke="#B45309" stroke-width="2.5"/><path d="M0 18 l2.2 4.5 5 .7 -3.6 3.5 .9 5 -4.5 -2.4 -4.5 2.4 .9 -5 -3.6 -3.5 5 -.7 z" fill="#FEF3C7"/>'
};
// גלימה מצוירת מאחורי הגוף
const PET_BACK = {
    'neck-cape': '<path d="M-26 -4 C-52 40 -58 80 -62 108 L62 108 C58 80 52 40 26 -4 Z" fill="#DC2626"/><path d="M-26 -4 C-40 30 -44 60 -46 90" stroke="#B91C1C" stroke-width="3" fill="none"/>'
};

function petDefs(uid, c) {
    return `<defs>
        <linearGradient id="gal-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1E1B4B"/><stop offset="0.55" stop-color="#5B21B6"/><stop offset="1" stop-color="#DB2777"/></linearGradient>
        <linearGradient id="rb-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F87171"/><stop offset="0.25" stop-color="#FBBF24"/><stop offset="0.5" stop-color="#34D399"/><stop offset="0.75" stop-color="#60A5FA"/><stop offset="1" stop-color="#A78BFA"/></linearGradient>
        <radialGradient id="shine-${uid}" cx="0.35" cy="0.3" r="0.7"><stop offset="0" stop-color="#fff" stop-opacity="0.45"/><stop offset="0.6" stop-color="#fff" stop-opacity="0"/></radialGradient>
    </defs>`;
}

function stars(c, pts) {
    if (!c.starry) return '';
    return pts.map(([x, y, s]) => `<circle cx="${x}" cy="${y}" r="${s}" fill="#fff" opacity="0.85"/>`).join('');
}

function petBody(stage, c, uid, progress) {
    const shine = `url(#shine-${uid})`;
    if (stage === 1) {
        // ביצה מנומרת, עם סדקים כשהיא כמעט בוקעת
        const cracks = progress >= 0.34 ? `<path d="M78 70 l8 9 -6 7 9 8" fill="none" stroke="#A16207" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>` : '';
        const cracks2 = progress >= 0.67 ? `<path d="M126 62 l-7 10 7 6 -6 9" fill="none" stroke="#A16207" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>` : '';
        return `<g class="pet-wobble">
            <path d="M100 38 C142 38 160 110 154 142 C148 176 126 188 100 188 C74 188 52 176 46 142 C40 110 58 38 100 38 Z" fill="${c.egg}" stroke="rgba(0,0,0,0.08)" stroke-width="2"/>
            <circle cx="70" cy="92" r="10" fill="${c.body}" opacity="0.9"/><circle cx="130" cy="84" r="8" fill="${c.body}" opacity="0.9"/>
            <circle cx="136" cy="148" r="11" fill="${c.body}" opacity="0.9"/><circle cx="64" cy="156" r="8" fill="${c.body}" opacity="0.9"/>
            <circle cx="102" cy="58" r="6" fill="${c.body}" opacity="0.9"/>
            ${stars(c, [[84, 70, 1.5], [120, 110, 1.2], [76, 130, 1.4], [118, 170, 1.3]])}
            ${cracks}${cracks2}
            <path d="M100 38 C142 38 160 110 154 142 C148 176 126 188 100 188 C74 188 52 176 46 142 C40 110 58 38 100 38 Z" fill="${shine}"/>
            FACE
            NECK
        </g>`;
    }
    if (stage === 2) {
        // דרקון קטנטן שמציץ מתוך הקליפה
        return `<g class="pet-bob">
            <path d="M74 60 l-8 -20 18 12 Z M126 60 l8 -20 -18 12 Z" fill="${c.horn}"/>
            <circle cx="100" cy="94" r="44" fill="${c.body}"/>
            ${stars(c, [[80, 70, 1.5], [124, 80, 1.3], [110, 60, 1]])}
            <circle cx="100" cy="94" r="44" fill="${shine}"/>
            FACE
            <ellipse cx="62" cy="136" rx="11" ry="9" fill="${c.body}"/><ellipse cx="138" cy="136" rx="11" ry="9" fill="${c.body}"/>
            <path d="M46 130 L58 118 L70 131 L84 116 L100 131 L116 116 L130 131 L142 118 L154 130 C154 172 130 188 100 188 C70 188 46 172 46 130 Z" fill="${c.egg}" stroke="rgba(0,0,0,0.08)" stroke-width="2"/>
            <circle cx="72" cy="160" r="8" fill="${c.body}" opacity="0.85"/><circle cx="128" cy="166" r="7" fill="${c.body}" opacity="0.85"/>
            NECK
        </g>`;
    }
    const wings = {
        3: ['M64 124 C40 108 34 88 44 80 C50 96 58 102 70 106 Z', 'M136 124 C160 108 166 88 156 80 C150 96 142 102 130 106 Z'],
        4: ['M62 118 C30 104 18 72 30 58 C36 80 48 88 70 96 C58 86 56 76 60 68 C66 86 74 94 80 98 Z', 'M138 118 C170 104 182 72 170 58 C164 80 152 88 130 96 C142 86 144 76 140 68 C134 86 126 94 120 98 Z'],
        5: ['M66 112 C26 104 4 64 14 34 C24 62 40 70 56 74 C44 58 42 44 48 32 C56 54 68 64 80 70 C76 56 78 46 84 40 C88 62 92 76 96 90 Z', 'M134 112 C174 104 196 64 186 34 C176 62 160 70 144 74 C156 58 158 44 152 32 C144 54 132 64 120 70 C124 56 122 46 116 40 C112 62 108 76 104 90 Z']
    }[stage];
    const tail = {
        3: 'M128 166 C152 172 168 162 170 146 C164 154 152 158 140 154 Z',
        4: 'M130 166 C160 176 182 160 184 138 L194 132 L186 146 C180 162 160 172 138 160 Z',
        5: 'M132 170 C168 184 194 166 194 140 L200 128 L190 140 C186 162 164 178 138 162 Z'
    }[stage];
    const body = { 3: [100, 146, 40, 38], 4: [100, 138, 44, 46], 5: [100, 134, 50, 50] }[stage];
    const [bx, by, brx, bry] = body;
    const belly = `<ellipse cx="${bx}" cy="${by + bry * 0.18}" rx="${brx * 0.62}" ry="${bry * 0.66}" fill="${c.belly}"/>
        ${[0.05, 0.3, 0.55].map(t => `<path d="M${bx - brx * 0.4} ${by + bry * t} q${brx * 0.4} ${bry * 0.12} ${brx * 0.8} 0" stroke="${c.spike}" stroke-width="2" fill="none" opacity="0.25"/>`).join('')}`;
    const feet = `<ellipse cx="${bx - brx * 0.5}" cy="${by + bry - 2}" rx="${brx * 0.34}" ry="${bry * 0.2}" fill="${c.wing}"/>
        <ellipse cx="${bx + brx * 0.5}" cy="${by + bry - 2}" rx="${brx * 0.34}" ry="${bry * 0.2}" fill="${c.wing}"/>
        ${stage >= 4 ? [-1, 1].map(sgn => [-0.12, 0, 0.12].map(o => `<circle cx="${bx + sgn * brx * 0.5 + o * brx}" cy="${by + bry + bry * 0.12}" r="2.4" fill="#fff"/>`).join('')).join('') : ''}`;
    const arms = `<ellipse cx="${bx - brx * 0.82}" cy="${by - bry * 0.05}" rx="${brx * 0.2}" ry="${bry * 0.26}" fill="${c.body}" transform="rotate(20 ${bx - brx * 0.82} ${by})"/>
        <ellipse cx="${bx + brx * 0.82}" cy="${by - bry * 0.05}" rx="${brx * 0.2}" ry="${bry * 0.26}" fill="${c.body}" transform="rotate(-20 ${bx + brx * 0.82} ${by})"/>`;
    const h = PET_HEADS[stage - 1];
    const horns = {
        3: `<path d="M${h.hx - 22} ${h.hy - 30} l-6 -16 16 9 Z M${h.hx + 22} ${h.hy - 30} l6 -16 -16 9 Z" fill="${c.horn}"/>`,
        4: `<path d="M${h.hx - 20} ${h.hy - 28} C${h.hx - 30} ${h.hy - 44} ${h.hx - 34} ${h.hy - 52} ${h.hx - 28} ${h.hy - 60} C${h.hx - 22} ${h.hy - 48} ${h.hx - 14} ${h.hy - 40} ${h.hx - 8} ${h.hy - 34} Z M${h.hx + 20} ${h.hy - 28} C${h.hx + 30} ${h.hy - 44} ${h.hx + 34} ${h.hy - 52} ${h.hx + 28} ${h.hy - 60} C${h.hx + 22} ${h.hy - 48} ${h.hx + 14} ${h.hy - 40} ${h.hx + 8} ${h.hy - 34} Z" fill="${c.horn}"/>`,
        5: `<path d="M${h.hx - 18} ${h.hy - 26} C${h.hx - 34} ${h.hy - 40} ${h.hx - 44} ${h.hy - 44} ${h.hx - 46} ${h.hy - 58} C${h.hx - 30} ${h.hy - 52} ${h.hx - 18} ${h.hy - 44} ${h.hx - 6} ${h.hy - 32} Z M${h.hx + 18} ${h.hy - 26} C${h.hx + 34} ${h.hy - 40} ${h.hx + 44} ${h.hy - 44} ${h.hx + 46} ${h.hy - 58} C${h.hx + 30} ${h.hy - 52} ${h.hx + 18} ${h.hy - 44} ${h.hx + 6} ${h.hy - 32} Z" fill="${c.horn}"/>`
    }[stage];
    const backSpikes = stage >= 4
        ? [-0.62, -0.3, 0.3, 0.62].map(t => `<path d="M${bx + t * brx - 7} ${by - bry * 0.75 + Math.abs(t) * 14} l7 -14 7 14 Z" fill="${c.spike}"/>`).join('')
        : '';
    const snout = stage === 5
        ? `<ellipse cx="${h.hx}" cy="${h.hy + h.r * 0.42}" rx="${h.r * 0.5}" ry="${h.r * 0.3}" fill="${c.belly}" opacity="0.9"/><circle cx="${h.hx - 6}" cy="${h.hy + h.r * 0.36}" r="2" fill="#1B1838"/><circle cx="${h.hx + 6}" cy="${h.hy + h.r * 0.36}" r="2" fill="#1B1838"/>`
        : '';
    const flame = stage === 5
        ? `<g class="pet-flame"><path d="M${h.hx} ${h.hy + h.r * 0.75} c-10 10 -14 22 -4 34 c-2 -10 4 -14 4 -22 c2 8 8 12 4 22 c10 -12 6 -24 -4 -34 z" fill="#F97316"/><path d="M${h.hx} ${h.hy + h.r * 0.95} c-5 6 -6 13 0 20 c5 -7 4 -14 0 -20 z" fill="#FDE047"/></g>`
        : '';
    return `<g class="pet-bob">
        BACK
        <path class="pet-tail" d="${tail}" fill="${c.body}"/>
        <path class="pet-wing pet-wing-l" d="${wings[0]}" fill="${c.wing}"/>
        <path class="pet-wing pet-wing-r" d="${wings[1]}" fill="${c.wing}"/>
        ${backSpikes}
        <ellipse cx="${bx}" cy="${by}" rx="${brx}" ry="${bry}" fill="${c.body}"/>
        ${stars(c, [[bx - 24, by - 12, 1.6], [bx + 26, by + 4, 1.3], [bx + 10, by - 26, 1.2], [bx - 30, by + 20, 1.3]])}
        ${belly}${feet}${arms}
        ${horns}
        <circle cx="${h.hx}" cy="${h.hy}" r="${h.r}" fill="${c.body}"/>
        ${stars(c, [[h.hx - 18, h.hy - 22, 1.4], [h.hx + 22, h.hy - 14, 1.2]])}
        <circle cx="${h.hx}" cy="${h.hy}" r="${h.r}" fill="${shine}"/>
        ${snout}
        FACE
        NECK
        ${flame}
    </g>`;
}

function petSvg({ stage = 1, skin, equip = {}, sleeping = false, size = 160, animate = true, progress = 0 } = {}) {
    const uid = ++petUid;
    const skinKey = (skin || 'skin-green').replace('skin-', '');
    const c0 = PET_SKINS[skinKey] || PET_SKINS.green;
    const c = Object.fromEntries(Object.entries(c0).map(([k, v]) => [k, typeof v === 'string' ? v.replace('UID', uid) : v]));
    const st = Math.min(5, Math.max(1, stage));
    const h = PET_HEADS[st - 1];
    const s = h.r / 40;
    const at = (x, y, inner) => `<g transform="translate(${x} ${y}) scale(${s})">${inner}</g>`;

    const hatId = equip.hat;
    let hat = '';
    // בביצה הכובע יושב על הקצה העליון שלה
    if (hatId && PET_HATS[hatId]) hat = at(h.hx, st === 1 ? 50 : h.hy - h.r * 0.82, PET_HATS[hatId]);
    if (hatId && PET_HEAD_WRAP[hatId]) hat = at(h.hx, h.hy, PET_HEAD_WRAP[hatId]);
    const face = equip.face && PET_FACES[equip.face] && !sleeping ? at(h.hx, h.hy - h.r * 0.04, PET_FACES[equip.face]) : '';
    const neckY = st === 2 ? 132 : h.hy + h.r * 0.94;
    const neck = equip.neck && PET_NECKS[equip.neck] ? at(h.hx, neckY, PET_NECKS[equip.neck]) : '';
    // גלימה רק מהדרקון התינוק והלאה (על ביצה זה נראה מוזר)
    const back = st >= 3 && equip.neck && PET_BACK[equip.neck] ? at(h.hx, h.hy + h.r * 0.9, PET_BACK[equip.neck]) : '';

    let body = petBody(st, c, uid, progress)
        .replace('FACE', petFace(h, c, sleeping) + face + hat)
        .replace('NECK', neck)
        .replace('BACK', back);
    const zzz = sleeping ? '<g class="pet-zzz"><text x="150" y="40" font-size="26" font-weight="900" fill="#93C5FD">z</text><text x="166" y="22" font-size="18" font-weight="900" fill="#BFDBFE">z</text></g>' : '';
    return `<svg class="pet-svg ${animate ? 'pet-anim' : ''} ${sleeping ? 'pet-sleeping' : ''} pet-stage-${st}" width="${size}" height="${size}" viewBox="-12 -34 224 234" aria-hidden="true">
        ${petDefs(uid, c)}
        <ellipse cx="100" cy="192" rx="${st === 1 ? 44 : 52}" ry="7" fill="rgba(0,0,0,0.2)"/>
        ${body}
        ${zzz}
    </svg>`;
}
