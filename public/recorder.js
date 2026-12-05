// =============================================================================
// מקליט קטן שעובד בכל טלפון (גם באייפון): מקליט מהמיקרופון ושומר WAV מונו ב-16kHz.
// const rec = await WavRecorder.start({ maxMs, onLevel }); ... const { base64, mime, ms, url } = await rec.stop();
// =============================================================================
const WavRecorder = {
    async start({ maxMs = 30000, onLevel = null, onAutoStop = null } = {}) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
        const Ctx = window.AudioContext || window.webkitAudioContext;
        const ctx = new Ctx();
        if (ctx.state === 'suspended') await ctx.resume();
        const src = ctx.createMediaStreamSource(stream);
        const proc = ctx.createScriptProcessor(4096, 1, 1);
        const chunks = [];
        let stopped = false;
        proc.onaudioprocess = (e) => {
            if (stopped) return;
            const data = e.inputBuffer.getChannelData(0);
            chunks.push(new Float32Array(data));
            if (onLevel) {
                let sum = 0;
                for (let i = 0; i < data.length; i += 16) sum += data[i] * data[i];
                onLevel(Math.min(1, Math.sqrt(sum / (data.length / 16)) * 6));
            }
        };
        src.connect(proc);
        proc.connect(ctx.destination);
        const t0 = Date.now();
        let resolveStop;
        const stopPromise = new Promise((r) => { resolveStop = r; });
        const finish = () => {
            if (stopped) return stopPromise;
            stopped = true;
            clearTimeout(timer);
            try { proc.disconnect(); src.disconnect(); } catch (e) {}
            stream.getTracks().forEach((t) => t.stop());
            const ms = Date.now() - t0;
            const rate = ctx.sampleRate;
            ctx.close().catch(() => {});
            const wav = WavRecorder._encode(chunks, rate, 16000);
            const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
            resolveStop({ base64: WavRecorder._b64(wav), mime: 'audio/wav', ms, url });
            return stopPromise;
        };
        // תקרה קשיחה: אי אפשר להקליט יותר מ-maxMs
        const timer = setTimeout(() => { finish(); if (onAutoStop) onAutoStop(); }, maxMs);
        return { stop: finish, startedAt: t0 };
    },

    _encode(chunks, fromRate, toRate) {
        const total = chunks.reduce((s, c) => s + c.length, 0);
        const ratio = fromRate / toRate;
        const outLen = Math.floor(total / ratio);
        const pcm = new Int16Array(outLen);
        let ci = 0, offset = 0, pos = 0;
        for (let i = 0; i < outLen; i++) {
            // ממוצע של הדגימות בטווח (הורדת קצב פשוטה)
            const end = Math.floor((i + 1) * ratio);
            let sum = 0, n = 0;
            while (pos < end && ci < chunks.length) {
                sum += chunks[ci][offset];
                n++; pos++; offset++;
                if (offset >= chunks[ci].length) { ci++; offset = 0; }
            }
            const v = Math.max(-1, Math.min(1, n ? sum / n : 0));
            pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
        }
        const buf = new ArrayBuffer(44 + pcm.length * 2);
        const dv = new DataView(buf);
        const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
        str(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
        str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
        dv.setUint32(24, toRate, true); dv.setUint32(28, toRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
        str(36, 'data'); dv.setUint32(40, pcm.length * 2, true);
        new Int16Array(buf, 44).set(pcm);
        return new Uint8Array(buf);
    },

    _b64(bytes) {
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(s);
    }
};

// const בקובץ לא נרשם על window – רושמים במפורש כדי שהבדיקות "יש מקליט?" יעבדו
window.WavRecorder = WavRecorder;
