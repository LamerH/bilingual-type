/**
 * Accordion Settings Center (inspired by Entertrained Screenshot 4).
 * Includes Gemini / DeepSeek / OpenAI / Ollama 1-click presets (API Key stored ONLY in localStorage),
 * auto-pagination wordsPerPage (200~450), typing/reading/keyboard/theme/sound/TTS/backup controls.
 */

import {
  clearDictCache,
  exportLearningBackup,
  getAllVocab,
  getStorageStats,
  importLearningBackup,
} from '../db.js';
import { testAiConnection } from '../learning/ai.js';
import { tts } from '../learning/tts.js';
import { AI_PRESETS, APP_VERSION, store, THEMES } from '../store.js';
import { downloadFile, escapeHtml, showToast } from '../utils.js';
import { ensureDemoBooksSeeded } from './books-view.js';

export async function renderSettingsView(root) {
  const s = store.settings;
  const stats = await getStorageStats();
  const enVoices = tts.getVoicesForLang('en');
  const jaVoices = tts.getVoicesForLang('ja');
  const presetInfo = AI_PRESETS[s.aiPreset] || AI_PRESETS.gemini;

  root.innerHTML = `
    <div class="container container-narrow">
      <div class="settings-version">BilingualType · Version ${APP_VERSION}</div>

      <div class="accordion-list">
        <!-- 1. TYPING MODE -->
        <details class="acc-item" open>
          <summary class="acc-summary">
            <span class="acc-summary-left"><span class="acc-arrow">›</span> TYPING MODE · 打字模式</span>
          </summary>
          <div class="acc-body">
            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">自动分页目标词数（防长章节卡顿）</div>
                <div class="setting-desc">轻小说单章通常较长，按自然段边界切分为清爽短页，保证 120fps 零延迟。</div>
              </div>
              <div class="setting-ctrl">
                <select class="select" id="set-wpp">
                  ${[200, 280, 360, 450]
                    .map((n) => `<option value="${n}" ${s.wordsPerPage === n ? 'selected' : ''}>约 ${n} 词 / 页</option>`)
                    .join('')}
                </select>
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">默认双语字幕模式</div>
                <div class="setting-desc">练习时随时可按 Shift+Tab 切换，或按住 Tab 临时偷看当前段译文（零焦点冲突）。</div>
              </div>
              <div class="setting-ctrl">
                <select class="select" id="set-submode">
                  <option value="hidden" ${s.subtitleMode === 'hidden' ? 'selected' : ''}>盲打隐藏（按住 Tab 偷看）</option>
                  <option value="current" ${s.subtitleMode === 'current' ? 'selected' : ''}>当前段跟随显示</option>
                  <option value="reveal" ${s.subtitleMode === 'reveal' ? 'selected' : ''}>敲完本段后揭晓译文</option>
                  <option value="always" ${s.subtitleMode === 'always' ? 'selected' : ''}>全文上下对照</option>
                </select>
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">打字字体与字号 (<span id="lbl-tsize">${s.typingSize}px</span>)</div>
                <div class="setting-desc">等宽字体对标点与字符对齐最清晰，衬线体更有纸书阅读感。</div>
              </div>
              <div class="setting-ctrl">
                <select class="select" id="set-tfont" style="width:115px;">
                  <option value="mono" ${s.typingFont === 'mono' ? 'selected' : ''}>等宽 Mono</option>
                  <option value="serif" ${s.typingFont === 'serif' ? 'selected' : ''}>衬线 Serif</option>
                  <option value="sans" ${s.typingFont === 'sans' ? 'selected' : ''}>无衬线 Sans</option>
                </select>
                <input type="range" id="set-tsize" min="18" max="34" value="${s.typingSize}" style="width:110px;" />
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">光标样式 &amp; 已打字符配色</div>
                <div class="setting-desc">选择最顺眼的视觉反馈方式。</div>
              </div>
              <div class="setting-ctrl">
                <select class="select" id="set-caret" style="width:110px;">
                  <option value="bar" ${s.caretStyle === 'bar' ? 'selected' : ''}>竖线光标</option>
                  <option value="underline" ${s.caretStyle === 'underline' ? 'selected' : ''}>底划线</option>
                  <option value="block" ${s.caretStyle === 'block' ? 'selected' : ''}>柔和色块</option>
                </select>
                <select class="select" id="set-tstyle" style="width:115px;">
                  <option value="dim" ${s.typedStyle === 'dim' ? 'selected' : ''}>柔和暗化</option>
                  <option value="green" ${s.typedStyle === 'green' ? 'selected' : ''}>青绿高亮</option>
                </select>
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">智能标点归一化</div>
                <div class="setting-desc">自动将书中的弯引号 “” ‘’、省略号 … 与破折号 — 映射为普通键盘标点。</div>
              </div>
              <div class="setting-ctrl">
                <label class="switch"><input type="checkbox" id="set-smartpunc" ${s.smartPunctuation ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">严格纠错模式（敲错必须退格修正）</div>
                <div class="setting-desc">关闭时允许标记红字并继续敲下一字，节奏更连贯。</div>
              </div>
              <div class="setting-ctrl">
                <label class="switch"><input type="checkbox" id="set-stoperr" ${s.stopOnError ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">段尾必须按 Enter 换行</div>
                <div class="setting-desc">关闭后段尾按空格也可顺滑跳到下一段。</div>
              </div>
              <div class="setting-ctrl">
                <label class="switch"><input type="checkbox" id="set-reqenter" ${s.requireEnterForNewline ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">失焦自动毛玻璃暂停 &amp; 文内生词虚线标出</div>
                <div class="setting-desc">切窗时暂停计时防污染 WPM；已收藏生词在文中带柔和下划线。</div>
              </div>
              <div class="setting-ctrl">
                <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;">
                  <input type="checkbox" id="set-blur" ${s.blurOnUnfocus ? 'checked' : ''} /> 失焦模糊
                </label>
                <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;">
                  <input type="checkbox" id="set-hvocab" ${s.highlightVocabInText ? 'checked' : ''} /> 生词标出
                </label>
              </div>
            </div>
          </div>
        </details>

        <!-- 2. READING MODE -->
        <details class="acc-item">
          <summary class="acc-summary">
            <span class="acc-summary-left"><span class="acc-arrow">›</span> READING MODE · 阅读模式</span>
          </summary>
          <div class="acc-body">
            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">阅读字体与字号 (<span id="lbl-rsize">${s.readingSize}px</span>)</div>
                <div class="setting-desc">切换至阅读模式时的排版体验。</div>
              </div>
              <div class="setting-ctrl">
                <select class="select" id="set-rfont" style="width:115px;">
                  <option value="serif" ${s.readingFont === 'serif' ? 'selected' : ''}>衬线 Serif</option>
                  <option value="sans" ${s.readingFont === 'sans' ? 'selected' : ''}>无衬线 Sans</option>
                  <option value="mono" ${s.readingFont === 'mono' ? 'selected' : ''}>等宽 Mono</option>
                </select>
                <input type="range" id="set-rsize" min="15" max="28" value="${s.readingSize}" style="width:110px;" />
              </div>
            </div>
            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">阅读模式显示双语对照译文</div>
              </div>
              <div class="setting-ctrl">
                <label class="switch"><input type="checkbox" id="set-rtrans" ${s.readingShowTrans ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
            </div>
            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">阅读模式展示 EPUB 内页高清插图</div>
              </div>
              <div class="setting-ctrl">
                <label class="switch"><input type="checkbox" id="set-rimg" ${s.readingShowImages ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
            </div>
          </div>
        </details>

        <!-- 3. SCREEN KEYBOARD -->
        <details class="acc-item">
          <summary class="acc-summary">
            <span class="acc-summary-left"><span class="acc-arrow">›</span> SCREEN KEYBOARD · 屏幕键盘</span>
          </summary>
          <div class="acc-body">
            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">显示底部虚拟键盘</div>
                <div class="setting-desc">实时高亮下一个要敲的物理键与对应 Shift 键。</div>
              </div>
              <div class="setting-ctrl">
                <label class="switch"><input type="checkbox" id="set-showkb" ${s.showKeyboard ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
            </div>
            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">显示盲打指法分区色标</div>
                <div class="setting-desc">在键帽顶部以极柔和色条标示标准十指盲打分区。</div>
              </div>
              <div class="setting-ctrl">
                <label class="switch"><input type="checkbox" id="set-kbfinger" ${s.keyboardFingerHints ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
            </div>
          </div>
        </details>

        <!-- 4. THEMES -->
        <details class="acc-item">
          <summary class="acc-summary">
            <span class="acc-summary-left"><span class="acc-arrow">›</span> THEMES · 护眼主题</span>
          </summary>
          <div class="acc-body">
            <div class="theme-grid">
              ${THEMES.map(
                (t) => `
                  <button type="button" class="theme-card ${s.theme === t.id ? 'active' : ''}" data-theme-pick="${t.id}" style="background:${t.bg};color:${t.text};">
                    <div class="theme-dots">
                      <span style="background:${t.surface};border:1px solid rgba(128,128,128,0.3);"></span>
                      <span style="background:${t.accent};"></span>
                      <span style="background:${t.text};"></span>
                    </div>
                    <div style="font-weight:700;font-size:13.5px;">${t.name}</div>
                    <div style="font-size:12px;opacity:0.75;margin-top:2px;">${t.desc}</div>
                  </button>
                `,
              ).join('')}
            </div>
          </div>
        </details>

        <!-- 5. SOUNDS & TTS -->
        <details class="acc-item">
          <summary class="acc-summary">
            <span class="acc-summary-left"><span class="acc-arrow">›</span> SOUNDS &amp; TTS · 打字音效与语音朗读</span>
          </summary>
          <div class="acc-body">
            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">打字音效开关 &amp; 声学方案</div>
                <div class="setting-desc">基于 Web Audio API 零延迟实时合成，无需下载任何音频包。</div>
              </div>
              <div class="setting-ctrl">
                <label class="switch"><input type="checkbox" id="set-sound" ${s.soundEnabled ? 'checked' : ''} /><span class="switch-track"></span></label>
                <select class="select" id="set-sprofile" style="width:150px;">
                  <option value="mechanical" ${s.soundProfile === 'mechanical' ? 'selected' : ''}>机械轴 (Mechanical)</option>
                  <option value="typewriter" ${s.soundProfile === 'typewriter' ? 'selected' : ''}>复古打字机 + 换行铃</option>
                  <option value="soft" ${s.soundProfile === 'soft' ? 'selected' : ''}>轻柔静音薄膜</option>
                </select>
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">音效音量 (<span id="lbl-svol">${Math.round(s.soundVolume * 100)}%</span>)</div>
              </div>
              <div class="setting-ctrl">
                <input type="range" id="set-svol" min="0.1" max="1" step="0.05" value="${s.soundVolume}" style="width:160px;" />
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">TTS 朗读语速 (<span id="lbl-ttsrate">${s.ttsRate.toFixed(2)}x</span>)</div>
              </div>
              <div class="setting-ctrl">
                <input type="range" id="set-ttsrate" min="0.65" max="1.5" step="0.05" value="${s.ttsRate}" style="width:160px;" />
                <button type="button" class="btn btn-sm" id="btn-tts-test">试听</button>
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">每敲完一段自动朗读（手-眼-耳联动）</div>
                <div class="setting-desc">开启后，每次完成一整段打字时自动用 TTS 朗读一遍刚刚敲完的英文/日文。</div>
              </div>
              <div class="setting-ctrl">
                <label class="switch"><input type="checkbox" id="set-ttsauto" ${s.ttsAutoSpeakSentence ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
            </div>

            ${
              enVoices.length
                ? `
                  <div class="setting-row">
                    <div class="setting-info"><div class="setting-label">英语优先人声</div></div>
                    <div class="setting-ctrl">
                      <select class="select" id="set-voice-en" style="max-width:260px;">
                        <option value="">自动优选自然人声</option>
                        ${enVoices.map((v) => `<option value="${escapeHtml(v.name)}" ${s.ttsVoiceEn === v.name ? 'selected' : ''}>${escapeHtml(v.name)} (${escapeHtml(v.lang)})</option>`).join('')}
                      </select>
                    </div>
                  </div>
                `
                : ''
            }
            ${
              jaVoices.length
                ? `
                  <div class="setting-row">
                    <div class="setting-info"><div class="setting-label">日语优先人声</div></div>
                    <div class="setting-ctrl">
                      <select class="select" id="set-voice-ja" style="max-width:260px;">
                        <option value="">自动优选自然人声</option>
                        ${jaVoices.map((v) => `<option value="${escapeHtml(v.name)}" ${s.ttsVoiceJa === v.name ? 'selected' : ''}>${escapeHtml(v.name)} (${escapeHtml(v.lang)})</option>`).join('')}
                      </select>
                    </div>
                  </div>
                `
                : ''
            }
          </div>
        </details>

        <!-- 6. DICTIONARY & AI -->
        <details class="acc-item" open>
          <summary class="acc-summary">
            <span class="acc-summary-left"><span class="acc-arrow">›</span> DICTIONARY &amp; AI · 查词与 AI 语境精讲</span>
          </summary>
          <div class="acc-body">
            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">在线翻译补充（免费免配，已验证支持 CORS）</div>
                <div class="setting-desc">已内置约 26,000 词分片离线英汉词库（含音标，0ms 秒查）；开启此项后，遇到多词短语、生僻词或日语/法语划词时自动调用 MyMemory 免费接口补充译文。</div>
              </div>
              <div class="setting-ctrl">
                <label class="switch"><input type="checkbox" id="set-onlinedict" ${s.enableOnlineDict ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">AI 服务商一键预设</div>
                <div class="setting-desc" id="ai-preset-hint">${escapeHtml(presetInfo.hint)}</div>
              </div>
              <div class="setting-ctrl">
                <select class="select" id="set-ai-preset" style="min-width:240px;">
                  ${Object.values(AI_PRESETS)
                    .map((p) => `<option value="${p.id}" ${s.aiPreset === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`)
                    .join('')}
                </select>
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">API Endpoint (OpenAI 兼容 Chat Completions)</div>
              </div>
              <div class="setting-ctrl" style="flex:1;max-width:440px;">
                <input type="url" class="input" id="set-ai-url" value="${escapeHtml(s.aiBaseUrl)}" placeholder="https://.../chat/completions" />
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">模型名称 (Model)</div>
              </div>
              <div class="setting-ctrl" style="flex:1;max-width:440px;">
                <input type="text" class="input" id="set-ai-model" value="${escapeHtml(s.aiModel)}" placeholder="例如 gemini-2.5-flash / deepseek-chat" />
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">API Key（仅存本机浏览器 localStorage）</div>
                <div class="setting-desc">绝不上传第三方中转，导出存档时自动剥离密钥，安全可靠。</div>
              </div>
              <div class="setting-ctrl" style="flex:1;max-width:440px;">
                <input type="password" class="input" id="set-ai-key" value="${escapeHtml(s.aiApiKey)}" placeholder="在此粘贴你的 API Key…" autocomplete="off" />
                <button type="button" class="btn btn-sm" id="btn-test-ai">测试连接</button>
              </div>
            </div>

            <div style="padding-top:10px;">
              <div class="setting-label" style="margin-bottom:6px;">AI 语境解析 System Prompt（可自定义）</div>
              <textarea class="textarea" id="set-ai-prompt" rows="4">${escapeHtml(s.aiPrompt)}</textarea>
            </div>
          </div>
        </details>

        <!-- 7. MANAGE DATA -->
        <details class="acc-item">
          <summary class="acc-summary">
            <span class="acc-summary-left"><span class="acc-arrow">›</span> MANAGE DATA · 数据备份与本地存储</span>
          </summary>
          <div class="acc-body">
            <div class="setting-row">
              <div class="setting-info">
                <div class="setting-label">本地 IndexedDB 占用概况</div>
                <div class="setting-desc">
                  书架 ${stats.booksCount} 本书 · 生词本 ${stats.vocabCount} 条 · 练习记录 ${stats.sessionsCount} 条 · 词典缓存 ${stats.dictCacheCount} 条
                  ${stats.usageMB ? `（已用约 ${stats.usageMB} MB / 配额 ${stats.quotaMB} MB）` : ''}
                </div>
              </div>
            </div>

            <div style="display:flex;gap:10px;flex-wrap:wrap;padding-top:8px;">
              <button type="button" class="btn btn-primary" id="btn-export-backup">导出学习存档 JSON</button>
              <label class="btn" style="position:relative;overflow:hidden;">
                导入学习存档 JSON
                <input type="file" id="inp-import-backup" accept=".json,application/json" style="position:absolute;inset:0;opacity:0;cursor:pointer;" />
              </label>
              <button type="button" class="btn" id="btn-restore-demos">恢复内置双语示例书</button>
              <button type="button" class="btn" id="btn-clear-dictcache">清理在线词典缓存</button>
              <button type="button" class="btn btn-danger" id="btn-reset-settings">恢复默认设置</button>
            </div>
          </div>
        </details>
      </div>
    </div>
  `;

  // Bind controls
  const bindChange = (sel, key, parse = (v) => v) => {
    const el = root.querySelector(sel);
    if (!el) return;
    el.addEventListener('change', () => {
      const val = el.type === 'checkbox' ? el.checked : parse(el.value);
      store.saveSettings({ [key]: val });
    });
  };

  bindChange('#set-wpp', 'wordsPerPage', Number);
  bindChange('#set-submode', 'subtitleMode');
  bindChange('#set-tfont', 'typingFont');
  bindChange('#set-caret', 'caretStyle');
  bindChange('#set-tstyle', 'typedStyle');
  bindChange('#set-smartpunc', 'smartPunctuation');
  bindChange('#set-stoperr', 'stopOnError');
  bindChange('#set-reqenter', 'requireEnterForNewline');
  bindChange('#set-blur', 'blurOnUnfocus');
  bindChange('#set-hvocab', 'highlightVocabInText');
  bindChange('#set-rfont', 'readingFont');
  bindChange('#set-rtrans', 'readingShowTrans');
  bindChange('#set-rimg', 'readingShowImages');
  bindChange('#set-showkb', 'showKeyboard');
  bindChange('#set-kbfinger', 'keyboardFingerHints');
  bindChange('#set-sound', 'soundEnabled');
  bindChange('#set-sprofile', 'soundProfile');
  bindChange('#set-ttsauto', 'ttsAutoSpeakSentence');
  bindChange('#set-voice-en', 'ttsVoiceEn');
  bindChange('#set-voice-ja', 'ttsVoiceJa');
  bindChange('#set-onlinedict', 'enableOnlineDict');

  root.querySelector('#set-tsize')?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    root.querySelector('#lbl-tsize').textContent = `${v}px`;
    store.saveSettings({ typingSize: v });
  });
  root.querySelector('#set-rsize')?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    root.querySelector('#lbl-rsize').textContent = `${v}px`;
    store.saveSettings({ readingSize: v });
  });
  root.querySelector('#set-svol')?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    root.querySelector('#lbl-svol').textContent = `${Math.round(v * 100)}%`;
    store.saveSettings({ soundVolume: v });
  });
  root.querySelector('#set-ttsrate')?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    root.querySelector('#lbl-ttsrate').textContent = `${v.toFixed(2)}x`;
    store.saveSettings({ ttsRate: v });
  });
  root.querySelector('#btn-tts-test')?.addEventListener('click', () => {
    tts.speak('The first time Amane spoke to Mahiru was in the middle of the pouring rain.', 'en');
  });

  // Themes
  root.querySelectorAll('[data-theme-pick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.saveSettings({ theme: btn.dataset.themePick });
      root.querySelectorAll('[data-theme-pick]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  // AI Preset Dropdown
  const presetSel = root.querySelector('#set-ai-preset');
  const urlInp = root.querySelector('#set-ai-url');
  const modelInp = root.querySelector('#set-ai-model');
  const keyInp = root.querySelector('#set-ai-key');
  const promptInp = root.querySelector('#set-ai-prompt');
  const hintEl = root.querySelector('#ai-preset-hint');

  presetSel?.addEventListener('change', () => {
    const pid = presetSel.value;
    const p = AI_PRESETS[pid] || AI_PRESETS.custom;
    if (p.baseUrl) urlInp.value = p.baseUrl;
    if (p.model) modelInp.value = p.model;
    hintEl.textContent = p.hint;
    store.saveSettings({
      aiPreset: pid,
      aiBaseUrl: urlInp.value.trim(),
      aiModel: modelInp.value.trim(),
    });
    showToast(`已切换 AI 预设：${p.name}`, 'info', 1800);
  });

  urlInp?.addEventListener('change', () => store.saveSettings({ aiBaseUrl: urlInp.value.trim() }));
  modelInp?.addEventListener('change', () => store.saveSettings({ aiModel: modelInp.value.trim() }));
  keyInp?.addEventListener('change', () => store.saveSettings({ aiApiKey: keyInp.value.trim() }));
  promptInp?.addEventListener('change', () => store.saveSettings({ aiPrompt: promptInp.value }));

  root.querySelector('#btn-test-ai')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '测试中…';
    store.saveSettings({
      aiBaseUrl: urlInp.value.trim(),
      aiModel: modelInp.value.trim(),
      aiApiKey: keyInp.value.trim(),
    });
    try {
      const reply = await testAiConnection({
        preset: presetSel.value,
        baseUrl: urlInp.value.trim(),
        model: modelInp.value.trim(),
        apiKey: keyInp.value.trim(),
      });
      showToast(`连接成功！模型回复：${reply}`, 'success', 3000);
    } catch (err) {
      showToast(`测试失败：${err.message}`, 'error', 4200);
    } finally {
      btn.disabled = false;
      btn.textContent = '测试连接';
    }
  });

  // Data Management
  root.querySelector('#btn-export-backup')?.addEventListener('click', async () => {
    const data = await exportLearningBackup(store.settings);
    downloadFile(
      `bilingualtype-backup-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(data, null, 2),
      'application/json;charset=utf-8',
    );
    showToast('学习存档已导出（已自动剥离 API Key）', 'success');
  });

  root.querySelector('#inp-import-backup')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      const res = await importLearningBackup(payload);
      if (payload.settings) {
        // Keep current local API Key intact when importing
        const curKey = store.settings.aiApiKey;
        store.saveSettings({ ...payload.settings, aiApiKey: curKey });
      }
      store.setVocabCache(await getAllVocab());
      showToast(`导入成功：${res.progressCount} 条进度、${res.vocabCount} 条生词、${res.sessionsCount} 条统计`, 'success', 3500);
      renderSettingsView(root);
    } catch (err) {
      showToast(`导入失败：${err.message}`, 'error');
    }
  });

  root.querySelector('#btn-restore-demos')?.addEventListener('click', async () => {
    await ensureDemoBooksSeeded(true);
    showToast('已恢复内置中英双语示例书', 'success');
    renderSettingsView(root);
  });

  root.querySelector('#btn-clear-dictcache')?.addEventListener('click', async () => {
    await clearDictCache();
    showToast('已清理在线词典缓存', 'info');
    renderSettingsView(root);
  });

  root.querySelector('#btn-reset-settings')?.addEventListener('click', () => {
    if (!confirm('确定恢复所有设置为默认值吗？（书籍、进度与生词本不受影响）')) return;
    store.resetSettings();
    showToast('已恢复默认设置', 'info');
    renderSettingsView(root);
  });
}
