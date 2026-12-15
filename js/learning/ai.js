/**
 * BYOK (Bring Your Own Key) OpenAI-Compatible Streaming AI Client.
 * Works directly from the browser with Gemini (OpenAI-compatible endpoint),
 * DeepSeek, OpenAI, local Ollama, and any custom OpenAI-compatible provider.
 * API Key is read exclusively from user's local browser storage (store.settings.aiApiKey).
 */

import { store } from '../store.js';

export function isAiConfigured() {
  const s = store.settings;
  if (!s.aiBaseUrl || !s.aiModel) return false;
  if (s.aiPreset === 'ollama') return true;
  return !!(s.aiApiKey && s.aiApiKey.trim());
}

/**
 * Stream a contextual explanation for a clicked/selected word or phrase.
 */
export async function streamContextExplain(
  { term, sentence = '', translation = '', lang = 'en' },
  { onChunk = () => {}, signal } = {},
) {
  const s = store.settings;
  if (!s.aiBaseUrl || !s.aiModel) {
    throw new Error('请先在「设置 → 词典与 AI」中填写接口地址与模型名称');
  }
  if (s.aiPreset !== 'ollama' && !s.aiApiKey.trim()) {
    throw new Error('请先在「设置 → 词典与 AI」中填入你的 API Key（仅保存在本地浏览器）');
  }

  const userLines = [
    `目标语言：${lang.toUpperCase()}`,
    `选中词/短语：${term}`,
  ];
  if (sentence) userLines.push(`所在完整原句：${sentence}`);
  if (translation) userLines.push(`原书参考译文：${translation}`);

  const headers = { 'Content-Type': 'application/json' };
  const key = (s.aiApiKey || '').trim();
  if (key) headers.Authorization = `Bearer ${key}`;

  const resp = await fetch(s.aiBaseUrl.trim(), {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model: s.aiModel.trim(),
      stream: true,
      temperature: 0.35,
      messages: [
        { role: 'system', content: s.aiPrompt },
        { role: 'user', content: userLines.join('\n') },
      ],
    }),
  });

  if (!resp.ok) {
    let errText = '';
    try { errText = await resp.text(); } catch {}
    throw new Error(`AI 请求失败 (${resp.status}): ${errText.slice(0, 180) || resp.statusText}`);
  }

  const ct = (resp.headers.get('content-type') || '').toLowerCase();
  if (!resp.body || !ct.includes('text/event-stream')) {
    // Non-streaming JSON fallback
    const json = await resp.json();
    const content = json?.choices?.[0]?.message?.content || '';
    if (content) onChunk(content);
    return content;
  }

  const reader = resp.body.getReader();
  const dec = new TextDecoder('utf-8');
  let buffer = '';
  let full = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += dec.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const parsed = JSON.parse(data);
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (delta) {
          full += delta;
          onChunk(delta);
        }
      } catch {}
    }
  }
  return full;
}

/**
 * Quick non-streaming connectivity test for Settings page.
 */
export async function testAiConnection({ baseUrl, model, apiKey, preset }) {
  if (!baseUrl || !model) throw new Error('请填写接口地址与模型名称');
  if (preset !== 'ollama' && !apiKey.trim()) throw new Error('请先填写 API Key');
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;

  const resp = await fetch(baseUrl.trim(), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: model.trim(),
      max_tokens: 24,
      messages: [{ role: 'user', content: 'Reply with OK only.' }],
    }),
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`HTTP ${resp.status}: ${txt.slice(0, 160)}`);
  }
  const data = await resp.json();
  return data?.choices?.[0]?.message?.content?.trim() || 'OK';
}
