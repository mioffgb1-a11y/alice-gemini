const MY_GEMINI_KEY = "AQ.Ab8RN6I593taUcOX52694CO8Fc80_8K0dgMM4mT19e5xxXyI3g";
const MY_SERPER_KEY = "6ec14e5ea382f1df0471247569e34a204381903b";
export default {
  async fetch(request, env) {
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    const body = await request.json().catch(() => ({}));
    const session = body.session || {};
    const state = body.state?.session || {};
    const userUtterance = body.request?.original_utterance || '';
    const version = body.version || '1.0';

    const makeResponse = (text, updatedHistory = state.history || []) => {
      return new Response(JSON.stringify({
        response: { text, end_session: false },
        session_state: { history: updatedHistory.slice(-4) },
        version
      }), {
        headers: { 'Content-Type': 'application/json' }
      });
    };

    if (session.new) {
      return makeResponse('Привет! Я умный помощник на базе Gemini. Задай любой вопрос или спроси про новости.', []);
    }

    if (!userUtterance.trim()) {
      return makeResponse('Я тебя не расслышала, повтори, пожалуйста.');
    }

    if (!env.GEMINI_API_KEY) {
      return makeResponse('Ошибка: не добавлен ключ GEMINI_API_KEY в настройках Cloudflare.');
    }

    const newsKeywords = ['новости', 'события', 'сегодня', 'сейчас', 'вчера', 'цены'];
    const needsNews = newsKeywords.some(word => userUtterance.toLowerCase().includes(word));
    let newsContext = '';

    if (needsNews && env.SERPER_API_KEY) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 1500);
        const sUrl = ['https:/', 'google.serper.dev', 'news'].join('/');
        const serperRes = await fetch(sUrl, {
          method: 'POST',
          headers: { 'X-API-KEY': env.SERPER_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: userUtterance, gl: 'ru', hl: 'ru' }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        if (serperRes.ok) {
          const serperData = await serperRes.json();
          const topNews = (serperData.news || []).slice(0, 3);
          if (topNews.length > 0) {
            newsContext = 'Свежие новости:\n' + topNews.map(n => `- ${n.title}: ${n.snippet}`).join('\n');
          }
        }
      } catch (e) {
      }
    }

    const history = Array.isArray(state.history) ? state.history : [];
    const historyText = history.map(i => `${i.role === 'user' ? 'Пользователь' : 'Ассистент'}: ${i.text}`).join('\n');
    const prompt = `Ты голосовой ассистент Алиса. Отвечай по-русски, 2–3 коротких предложения, без списков и разметки. Если в найденных новостях нет ответа, честно скажи, что не нашла.\n\n${historyText ? 'История:\n' + historyText + '\n' : ''}${newsContext ? newsContext + '\n' : ''}Вопрос: ${userUtterance}`;

    try {
      const model = env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2800);
      const gHost = ['generativelanguage', 'googleapis', 'com'].join('.');
      const gUrl = ['https:/', gHost, 'v1beta', 'models', `${model}:generateContent`].join('/');
      const geminiRes = await fetch(gUrl, {
        method: 'POST',
        headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (!geminiRes.ok) {
        return makeResponse(`Ошибка от Google: код ${geminiRes.status}. Проверь ключ или модель.`);
      }

      const geminiData = await geminiRes.json();
      const replyText = geminiData.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!replyText) return makeResponse('Пустой ответ от модели, спроси ещё раз.');

      return makeResponse(replyText, [...history, { role: 'user', text: userUtterance }, { role: 'model', text: replyText }]);
    } catch (e) {
      return makeResponse('Нейросеть думала дольше 3 секунд, спроси ещё раз покороче.');
    }
  }
};
