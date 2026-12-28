export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const body = req.body || {};
  const session = body.session || {};
  const state = body.state?.session || {};
  const userUtterance = body.request?.original_utterance || '';
  const version = body.version || '1.0';

  const makeResponse = (text, updatedHistory = state.history || []) => {
    const trimmedHistory = updatedHistory.slice(-4);
    return res.status(200).json({
      response: {
        text,
        end_session: false
      },
      session_state: {
        history: trimmedHistory
      },
      version
    });
  };

  if (session.new) {
    return makeResponse('Привет! Я умный помощник на базе Gemini. Можешь задать любой вопрос или спросить про свежие новости.', []);
  }

  if (!userUtterance.trim()) {
    return makeResponse('Я тебя не расслышала, повтори, пожалуйста.');
  }

  const newsKeywords = ['новости', 'события', 'сегодня', 'сейчас', 'вчера', 'цены'];
  const needsNews = newsKeywords.some(word => userUtterance.toLowerCase().includes(word));

  let newsContext = '';

  if (needsNews && process.env.SERPER_API_KEY) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 1000);

      const serperRes = await fetch('https://serper.dev', {
        method: 'POST',
        headers: {
          'X-API-KEY': process.env.SERPER_API_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          q: userUtterance,
          gl: 'ru',
          hl: 'ru'
        }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (serperRes.ok) {
        const serperData = await serperRes.json();
        const topNews = (serperData.news || []).slice(0, 3);
        if (topNews.length > 0) {
          newsContext = 'Свежие новости по теме:\n' + topNews.map(n => `- ${n.title}: ${n.snippet}`).join('\n');
        }
      }
    } catch (e) {
      return makeResponse('Не успела, спроси ещё раз');
    }
  }

  const history = Array.isArray(state.history) ? state.history : [];
  const historyText = history.map(item => `${item.role === 'user' ? 'Пользователь' : 'Ассистент'}: ${item.text}`).join('\n');

  const prompt = `Ты голосовой ассистент Алиса. Отвечай по-русски, 2–3 коротких предложения, без списков и разметки, так как ответ озвучат голосом. Если в найденных новостях нет ответа на вопрос о событиях, честно скажи, что не нашла.

${historyText ? 'История диалога:\n' + historyText + '\n' : ''}${newsContext ? newsContext + '\n' : ''}Вопрос пользователя: ${userUtterance}`;

  try {
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 1500);

    const geminiRes = await fetch(`https://googleapis.com{model}:generateContent`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': process.env.GEMINI_API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }]
      }),
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (!geminiRes.ok) {
      return makeResponse('Не успела, спроси ещё раз');
    }

    const geminiData = await geminiRes.json();
    const replyText = geminiData.candidates?.[0]?.content?.parts?.[0]?.text?.trim();

    if (!replyText) {
      return makeResponse('Не успела, спроси ещё раз');
    }

    const newHistory = [
      ...history,
      { role: 'user', text: userUtterance },
      { role: 'model', text: replyText }
    ];

    return makeResponse(replyText, newHistory);
  } catch (e) {
    return makeResponse('Не успела, спроси ещё раз');
  }
}
