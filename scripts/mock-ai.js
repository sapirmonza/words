// שרת דמה שמחקה את Gemini API ואת Claude API, לבדיקת כל הצנרת בלי מפתח ובלי עלות:
//   npm run mock:ai     ואז בטרמינל אחר (PowerShell):
//   $env:DEV_LOGIN="1"; $env:GEMINI_BASE_URL="http://localhost:4010"; npm start
//   ובאזור ההורים שומרים מפתח פיקטיבי (למשל AIzaTEST_abcdefghijklmnopqrstuv).
// MOCK_429=1 מדמה חריגה ממגבלת השכבה החינמית של Gemini.
import http from 'node:http';

const canned = (system, userText) => {
  if (system.includes('checking a short paragraph')) return {
    isClean: false,
    mistakes: [
      { wrong: 'בקיתה', correct: 'בכיתה', baseWord: 'כיתה', tip: 'כיתה מתחילה ב-כ׳, כמו כיסא!' },
      { wrong: 'מעוד', correct: 'מאוד', baseWord: 'מאוד', tip: 'מאוד נכתב עם א׳' },
      { wrong: 'שלוםם', correct: 'שלוםם', baseWord: 'x', tip: 'should be dropped (same)' },
      { wrong: 'לאקיים', correct: 'בלגןןן', baseWord: 'x', tip: 'should be dropped (not in text / dict)' },
    ],
    correctedText: 'אתמול הלכתי עם אבא לים. בכיתה סיפרתי לכולם והיה מאוד כיף.',
    encouragement: 'איזה טיול כיפי עם אבא! בוא נתקן 2 מילים קטנות:',
  };
  if (userText.includes('NEW practice words')) return { words: [
    { word: 'תרמיל', missingIndex: 0, context: 'ארזתי את ה___ לטיול השנתי. 🎒', tip: 'תרמיל מתחיל ב-ת׳' },
    { word: 'טבח', missingIndex: 0, context: 'ה___ הכין לנו ארוחה טעימה. 👨‍🍳', tip: 'טבח, מטבח – עם ט׳' },
    { word: 'תכנית', missingIndex: 9, context: 'יש לי ___ מצוינת לשבת! 📋', tip: 'index out of range → auto-fix' },
    { word: 'טלפוון', missingIndex: 0, context: 'דיברתי ב___ עם סבתא.', tip: 'misspelled → rejected' },
    { word: 'תפוח', missingIndex: 0, context: 'אכלתי ___ אדום.', tip: 'duplicate → rejected' },
  ] };
  if (system.includes('proofreading exercises')) return { stories: [
    { title: '🚀 טיסה לירח', text: 'האסטרונאוטית עלתה לחללית ובדקה את כל הכפטורים. החללית טסה אל הירך הרחוק. היא צילמה טמונה של כדור הארץ.', fixes: [
      { wrong: 'הכפטורים', correct: 'הכפתורים', tip: 'כפתור עם ת׳' },
      { wrong: 'הירך', correct: 'הירח', tip: 'ירח עם ח׳' },
      { wrong: 'טמונה', correct: 'תמונה', tip: 'תמונה עם ת׳' },
    ] },
  ] };
  if (system.includes('writing prompts')) return { prompts: ['🐉 מצאת ביצת דרקון בחצר. מה קרה כשהיא בקעה?', '🎈 בלון ענק לקח אותך לטיול מעל העיר. מה ראית?'] };
  if (system.includes('notebook page')) return { transcription: 'אני אוחב לשחק כדורגל בהפסקה', words: [{ wrong: 'אוחב', correct: 'אוהב', tip: 'אהבה עם ה׳' }] };
  if (userText.includes('create a practice item')) return { items: [{ word: 'תמנון', category: 'tt', missingIndex: 0, context: 'ה___ שחה בים עם שמונה זרועות. 🐙', tip: 'תמנון – שמונה זרועות, מתחיל ב-ת׳' }] };
  return {};
};

const json = (res, status, obj) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
};

http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const p = JSON.parse(body || '{}');

    // ---- Gemini ----
    if (req.method === 'GET' && req.url.includes('/models')) {
      console.log('[mock] gemini: list models');
      return json(res, 200, { models: [
        { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-9.1-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-9.1-flash-lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-9.1-pro', supportedGenerationMethods: ['generateContent'] },
      ] });
    }
    if (req.url.includes(':generateContent')) {
      const system = (p.systemInstruction?.parts || []).map((x) => x.text).join('\n');
      const parts = p.contents?.[0]?.parts || [];
      const userText = parts.map((x) => x.text || '').join('\n');
      const cfg = p.generationConfig || {};
      console.log(`[mock] gemini ${req.url.split('?')[0]} mime=${cfg.responseMimeType} schema=${Boolean(cfg.responseJsonSchema)} image=${parts.some((x) => x.inlineData)}`);
      if (process.env.MOCK_429) return json(res, 429, { error: { code: 429, message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' } });
      return json(res, 200, { candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(canned(system, userText)) }] }, finishReason: 'STOP' }] });
    }

    // ---- Claude ----
    const system = typeof p.system === 'string' ? p.system : JSON.stringify(p.system || '');
    const content = p.messages?.[0]?.content;
    const userText = typeof content === 'string' ? content : (content || []).map((c) => c.text || '').join('\n');
    console.log(`[mock] claude ${req.url} model=${p.model} effort=${p.output_config?.effort}`);
    return json(res, 200, {
      id: 'msg_mock', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', stop_sequence: null,
      content: [{ type: 'text', text: JSON.stringify(canned(system, userText)) }],
      usage: { input_tokens: 10, output_tokens: 10 },
    });
  });
}).listen(4010, () => console.log('[mock] AI mock (Gemini + Claude) on :4010'));
