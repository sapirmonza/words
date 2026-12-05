// =============================================================================
// קול "הילה" (Microsoft Edge read-aloud) – לקוח קטן בצד השרת.
// העברה ל-JS של הספרייה edge-tts (Python, v7.4.2): אותו טוקן, אותה הודעה.
// שימו לב: זה שירות ההקראה של דפדפן Edge, לא מוצר רשמי של מיקרוסופט למפתחים.
// מייצרים כל טקסט פעם אחת ושומרים במסד – כך שגם אם השירות ייחסם, מה שנוצר נשאר.
// =============================================================================
import { randomBytes, randomUUID } from 'node:crypto';
import WebSocket from 'ws';

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const WSS_URL = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}`;
const CHROMIUM_FULL_VERSION = '143.0.3650.75';
const CHROMIUM_MAJOR = CHROMIUM_FULL_VERSION.split('.')[0];
const SEC_MS_GEC_VERSION = `2-${CHROMIUM_FULL_VERSION}`;
const WIN_EPOCH = 11644473600;

// ---------------------------------------------------------------------------
// הטוקן Sec-MS-GEC (גרסה 2): SHA-256 "מותאם" + CS64 – העתקה מדויקת מ-drm.py
// כל החישובים ב-BigInt כדי לשמור על אותן תוצאות כמו מספרים בלי גבול של Python
// ---------------------------------------------------------------------------
const B = BigInt;
const M = 0xFFFFFFFFn;
const h = (arr) => arr.map((x) => B(x));
const SHA_INITIAL = h([0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19]);
const SHA_STATE = h([0xFD9FBEA2, 0x91243CE7, 0xBE499094, 0xCD2E1E0A, 0x6C006F49, 0x04BD35AB, 0xFEB0A7E4, 0x03EFFBD2]);
const SHA_SCHEDULE = h([0xEB24BF9E, 0x1558691F, 0xA0C09EE2, 0x0CFA32BA, 0xA622EE8C, 0xD1DD9491, 0xC0DD25A0, 0xF9E70AB6, 0xF0C31573, 0x7058CE4E, 0x7188E606, 0x00E5AB33, 0xD258B060, 0x72766564]);
const SHA_K = h([
  0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5, 0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174,
  0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA, 0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967,
  0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85, 0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
  0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3, 0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2,
]);
const SHA_ADJ = 0xC9DC06A7n;
const SHA_BLOCK_K = [...SHA_K.slice(0, 14), SHA_ADJ, ...SHA_K.slice(15)];
const SIGMA0_ADJ = 0x059C0B80n;
const SIGMA1_ADJ = 0x000B92C0n;
const CS64_COEF = [
  [0xE82E91B1, 0xB32700D0], [0x44DE24C6, 0x88DFF51D], [0x3BEB65BC, 0x29514038], [0xC89C5933, 0xB328CBDF], [0x8D1EC211, 0xD405B4D5], [0x314EF5D5, 0x26E55F3C], [0xE92491B1, 0x607801C6],
  [0xF0A5B9D5, 0x82B2C1FB], [0x06064CF3, 0xFA51A3DA], [0xDA79FA60, 0x207CC464], [0xBED20560, 0x3C3C74F3], [0x89F9C9F8, 0xD2D14B61], [0x35FA38C6, 0xBB04A2C1], [0xCB49E3C6, 0xC5626167],
].map(([a, b]) => [B(a), B(b)]);
const CS64_FACTOR = 0x82893933n;
const CS64_ADJ0 = 0xF2F90B1An;
const CS64_ADJ1 = 0x0B1A0000n;

const rol16 = (v) => { v &= M; return ((v << 16n) | (v >> 16n)) & M; };
const sigma0 = (v) => ((v >> 7n) ^ (v << 25n) ^ (v >> 18n) ^ (v << 14n) ^ (v >> 3n)) & M;
const sigma1 = (v) => ((v >> 17n) ^ (v << 15n) ^ (v >> 19n) ^ (v << 13n) ^ (v >> 10n)) & M;
const R64 = 0x100000001n;
const bigS1 = (e) => { const r = e * R64; return (r >> 6n) ^ (r >> 11n) ^ (r >> 25n); };
const bigS0 = (a) => { const r = a * R64; return (r >> 2n) ^ (r >> 13n) ^ (r >> 22n); };

// סבבי SHA-256 (בלי הסידור-מחדש של המקור – אותה תוצאה בדיוק)
function shaRounds(state, words, firstRound = 0) {
  let [a, b, c, d, e, f, g, hh] = state;
  const K = firstRound === 14 ? SHA_BLOCK_K : SHA_K;
  for (let i = firstRound; i < 64; i++) {
    const t1 = hh + bigS1(e) + (g ^ (e & (f ^ g))) + K[i] + words[i];
    const t2 = bigS0(a) + ((a & b) | (c & (a | b)));
    hh = g; g = f; f = e; e = (d + t1) & M; d = c; c = b; b = a; a = (t1 + t2) & M;
  }
  return [a, b, c, d, e, f, g, hh];
}

function expandSchedule(words, first = 16) {
  for (let i = first; i < 64; i++) {
    const x = words[i - 2]; const y = words[i - 15];
    const s1 = (x >> 17n) ^ (x << 15n) ^ (x >> 19n) ^ (x << 13n) ^ (x >> 10n);
    const s0 = (y >> 7n) ^ (y << 25n) ^ (y >> 18n) ^ (y << 14n) ^ (y >> 3n);
    words.push((s1 + words[i - 7] + s0 + words[i - 16]) & M);
  }
}

const beInt = (bytes) => bytes.reduce((acc, x) => (acc << 8n) | B(x), 0n);

function shaInit(data7) {
  const words = new Array(14).fill(0n);
  words.push(beInt(data7.subarray(0, 3)));
  words.push(beInt(data7.subarray(3, 7)));
  for (let i = 16; i < 30; i++) {
    let v = SHA_SCHEDULE[i - 16];
    if (i - 2 >= 14) v += i === 16 ? (sigma1(words[i - 2]) ^ SIGMA1_ADJ) : sigma1(words[i - 2]);
    if (i - 7 >= 14) v += words[i - 7];
    if (i - 15 >= 14) v += i === 29 ? (sigma0(words[i - 15]) ^ SIGMA0_ADJ) : sigma0(words[i - 15]);
    words.push(v & M);
  }
  words.push((sigma1(words[28]) + words[23] + sigma0(words[15]) + words[14] + SHA_ADJ - SHA_K[14]) & M);
  expandSchedule(words, 31);
  const working = shaRounds(SHA_STATE, words, 14);
  return SHA_INITIAL.map((x, i) => (x + working[i]) & M);
}

function shaDigest(data) {
  const length = 57 + data.length;
  const padLen = (((55 - length) % 64) + 64) % 64;
  const lenBuf = Buffer.alloc(8);
  lenBuf.writeBigUInt64BE(B(length * 8));
  const padded = Buffer.concat([data.subarray(7), Buffer.from([0x80]), Buffer.alloc(padLen), lenBuf]);
  let state = shaInit(data.subarray(0, 7));
  for (let off = 0; off < padded.length; off += 64) {
    const words = [];
    for (let j = 0; j < 16; j++) words.push(B(padded.readUInt32BE(off + j * 4)));
    expandSchedule(words);
    const working = shaRounds(state, words);
    state = state.map((x, i) => (x + working[i]) & M);
  }
  const out = Buffer.alloc(32);
  state.forEach((x, i) => out.writeUInt32BE(Number(x), i * 4));
  return out;
}

function wordsLe4Even(data) {
  const pad = (4 - (data.length % 4)) % 4;
  const padded = Buffer.concat([data, Buffer.alloc(pad)]);
  const words = [];
  for (let i = 0; i < padded.length; i += 4) words.push(B(padded.readUInt32LE(i)));
  if (words.length % 2) words.push(0n);
  return words;
}

function cs64Digest(data, digest) {
  let keyA = B(digest.readUInt32LE(0)) | 1n;
  let keyB = B(digest.readUInt32LE(4)) | 1n;
  const factors = [(keyA * CS64_FACTOR) & M, (keyB * CS64_FACTOR) & M];
  const terms = CS64_COEF.map(([c], i) => (c * factors[i % 2]) & M);
  const offsets = CS64_COEF.map(([, o]) => o);
  wordsLe4Even(Buffer.concat([Buffer.from([0]), data])).forEach((word, i) => {
    let term = word * (i % 2 === 0 ? keyA : keyB);
    let offset = rol16(word) * (i % 2 === 0 ? 0xEF0569FBn : 0xC31713DBn);
    if (i === 0) { term += CS64_ADJ0 * factors[0]; offset += CS64_ADJ1; }
    terms.push(term & M);
    offsets.push(offset & M);
  });
  let swapAcc = 0n; let swapLast = 0n; let state = 0n; let acc = 0n;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i]; const y = terms[i + 1];
    let t = rol16((offsets[i] + x) & M);
    let q = (t * 0x76F50F34n) & M;
    swapAcc += (rol16(q) * 0xC3EFEA97n + q) & M;
    t = rol16((offsets[i + 1] + y) & M);
    q = (t * 0x1881CE3Cn) & M;
    swapLast = (rol16(q) * 0x35BD1EC9n + q) & M;
    swapAcc = (swapAcc + swapLast) & M;
    state = (state * keyA + x) & M;
    state = (rol16(state) * 0xCF98B111n) & M;
    state = (rol16(state) * 0x87085B9Fn) & M;
    state = (rol16(state) * 0x12CEB96Dn) & M;
    state = (rol16(state) * 0x257E1D83n) & M;
    acc += state;
    t = (state * keyB + y) & M;
    t = (rol16(t) * 0xA27416F5n) & M;
    t = (rol16(t) * 0xD38396FFn) & M;
    state = (rol16((rol16(t) * 0x7C932B89n) & M) * 0xBFA49F69n) & M;
    acc = (acc + state) & M;
  }
  return [swapLast ^ state, swapAcc ^ acc];
}

let clockSkew = 0;
export function secMsGec(unixSeconds = Date.now() / 1000 + clockSkew) {
  let ticks = unixSeconds + WIN_EPOCH;
  ticks -= ticks % 300;
  ticks *= 1e9 / 100;
  const data = Buffer.from(`${BigInt(Math.round(ticks))}${TRUSTED_CLIENT_TOKEN}`, 'ascii');
  const digest = shaDigest(data);
  const [c0, c1] = cs64Digest(data, digest);
  const cs = Buffer.alloc(8);
  cs.writeUInt32LE(Number(c0), 0);
  cs.writeUInt32LE(Number(c1), 4);
  return `${cs.toString('hex').toUpperCase()}-${digest.toString('hex').toUpperCase()}`;
}

// ---------------------------------------------------------------------------
// סינתזה: מחזיר Buffer של MP3 (24kHz, 48kbps, מונו)
// ---------------------------------------------------------------------------
const escapeXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const jsDate = () => new Date().toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) /, '$1 $3 $2 $4 ').replace('GMT', 'GMT+0000 (Coordinated Universal Time)');

export function edgeSpeak(text, { voice = 'he-IL-HilaNeural', rate = '-15%', pitch = '+0Hz', timeoutMs = 20000 } = {}) {
  const m = voice.match(/^([a-z]{2,})-([A-Z]{2,})-(.+Neural)$/);
  const voiceName = m ? `Microsoft Server Speech Text to Speech Voice (${m[1]}-${m[2]}, ${m[3]})` : voice;
  const url = `${WSS_URL}&ConnectionId=${randomUUID().replace(/-/g, '')}&Sec-MS-GEC=${secMsGec()}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      headers: {
        Pragma: 'no-cache', 'Cache-Control': 'no-cache',
        Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR}.0.0.0 Safari/537.36 Edg/${CHROMIUM_MAJOR}.0.0.0`,
        'Accept-Encoding': 'gzip, deflate, br, zstd', 'Accept-Language': 'en-US,en;q=0.9',
        Cookie: `muid=${randomBytes(16).toString('hex').toUpperCase()};`,
      },
      perMessageDeflate: true,
    });
    const chunks = [];
    let finished = false;
    const done = (err, val) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { ws.close(); } catch (e) {}
      if (err) reject(err); else resolve(val);
    };
    const timer = setTimeout(() => done(new Error('edge-tts timeout')), timeoutMs);
    ws.on('unexpected-response', (_req, res) => {
      // השעון של השרת שונה – מתקנים לפי התאריך של מיקרוסופט וזורקים (הניסיון הבא יצליח)
      const date = res.headers.date && Date.parse(res.headers.date);
      if (date) clockSkew = date / 1000 - Date.now() / 1000;
      done(new Error(`edge-tts HTTP ${res.statusCode}`));
    });
    ws.on('error', (err) => done(err));
    ws.on('open', () => {
      ws.send(`X-Timestamp:${jsDate()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n`
        + '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"true","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n');
      const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${voiceName}'><prosody pitch='${pitch}' rate='${rate}' volume='+0%'>${escapeXml(text)}</prosody></voice></speak>`;
      ws.send(`X-RequestId:${randomUUID().replace(/-/g, '')}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${jsDate()}Z\r\nPath:ssml\r\n\r\n${ssml}`);
    });
    ws.on('message', (data, isBinary) => {
      if (!isBinary) {
        if (String(data).includes('Path:turn.end')) {
          const mp3 = Buffer.concat(chunks);
          return mp3.length ? done(null, mp3) : done(new Error('edge-tts: no audio'));
        }
        return;
      }
      const buf = Buffer.from(data);
      if (buf.length < 2) return;
      const headerLen = buf.readUInt16BE(0);
      const headers = buf.subarray(2, 2 + headerLen).toString('utf8');
      if (!headers.includes('Path:audio')) return;
      const audio = buf.subarray(2 + headerLen);
      if (audio.length) chunks.push(audio);
    });
  });
}
