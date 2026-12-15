/**
 * Statistics Dashboard View:
 * KPI cards, SVG WPM & Accuracy Trend Chart, 16-Week Daily Activity Heatmap,
 * and QWERTY Error-Key Heatmap.
 */

import { getAllBooks, getAllProgress, getAllSessions } from '../db.js';
import { escapeHtml, formatDuration, todayKey } from '../utils.js';

const ERR_KB_ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm'],
];

function renderWpmChartSvg(sessions) {
  const recent = sessions.slice(-24);
  if (recent.length < 2) {
    return `<div style="padding:44px 12px;text-align:center;color:var(--text-muted);font-size:13px;">完成至少 2 次打字练习后，此处将展示你的 WPM 与准确率成长曲线。</div>`;
  }

  const W = 540;
  const H = 190;
  const padL = 36;
  const padR = 16;
  const padT = 18;
  const padB = 26;
  const maxWpm = Math.max(40, ...recent.map((s) => s.wpm || 0)) * 1.12;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const pts = recent.map((s, idx) => {
    const x = padL + (idx / (recent.length - 1)) * innerW;
    const y = padT + innerH - ((s.wpm || 0) / maxWpm) * innerH;
    return { x, y, wpm: s.wpm || 0, acc: s.acc || 100, date: s.date };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} Z`;

  const gridLines = [0, 0.5, 1].map((r) => {
    const y = padT + innerH * (1 - r);
    const val = Math.round(maxWpm * r);
    return `
      <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--border)" stroke-dasharray="3,3" />
      <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="var(--text-muted)">${val}</text>
    `;
  }).join('');

  const dots = pts.map((p) => `
    <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="var(--accent)">
      <title>${p.date} · ${p.wpm} WPM · ${p.acc}% acc</title>
    </circle>
  `).join('');

  return `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">
      <defs>
        <linearGradient id="wpmGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.32" />
          <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      ${gridLines}
      <path d="${areaPath}" fill="url(#wpmGrad)" />
      <path d="${linePath}" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />
      ${dots}
    </svg>
  `;
}

function renderActivityHeatmap(sessions) {
  const byDate = new Map();
  for (const s of sessions) {
    byDate.set(s.date, (byDate.get(s.date) || 0) + (s.words || 0));
  }

  // Last 16 weeks (112 days)
  const cells = [];
  const today = new Date();
  for (let i = 111; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = todayKey(d);
    const words = byDate.get(key) || 0;
    let lvl = '';
    if (words >= 800) lvl = 'l4';
    else if (words >= 400) lvl = 'l3';
    else if (words >= 150) lvl = 'l2';
    else if (words > 0) lvl = 'l1';
    cells.push(`<div class="hm-cell ${lvl}" title="${key}: ${words} 词"></div>`);
  }

  return `<div class="heatmap-wrap"><div class="heatmap-grid">${cells.join('')}</div></div>`;
}

function renderErrorKeyboard(errorTotals) {
  const maxErr = Math.max(1, ...Object.values(errorTotals));
  const hasAny = Object.keys(errorTotals).length > 0;

  return `
    <div class="err-kb">
      ${ERR_KB_ROWS.map(
        (row) => `
          <div class="err-kb-row">
            ${row
              .map((k) => {
                const cnt = errorTotals[k] || 0;
                const intensity = cnt ? 0.16 + (cnt / maxErr) * 0.56 : 0;
                const style = cnt
                  ? `background:rgba(248,113,113,${intensity.toFixed(2)});border-color:rgba(248,113,113,0.55);color:var(--text-strong);`
                  : '';
                return `<div class="err-key" style="${style}" title="按键 ${k.toUpperCase()}: 误敲 ${cnt} 次"><span>${k.toUpperCase()}</span><small>${cnt || ''}</small></div>`;
              })
              .join('')}
          </div>
        `,
      ).join('')}
      ${!hasAny ? `<div style="text-align:center;font-size:12px;color:var(--text-muted);margin-top:8px;">开始打字练习后，系统会自动统计你最常按错的字母键位。</div>` : ''}
    </div>
  `;
}

export async function renderStatsView(root) {
  const [sessions, books, progressMap] = await Promise.all([
    getAllSessions(),
    getAllBooks(),
    getAllProgress(),
  ]);

  const totalSec = sessions.reduce((a, s) => a + (s.durationSec || 0), 0);
  const totalWords = sessions.reduce((a, s) => a + (s.words || 0), 0);
  const avgWpm = sessions.length
    ? Math.round(sessions.reduce((a, s) => a + (s.wpm || 0), 0) / sessions.length)
    : 0;
  const avgAcc = sessions.length
    ? Math.round(sessions.reduce((a, s) => a + (s.acc || 100), 0) / sessions.length)
    : 100;
  const bestWpm = sessions.length ? Math.max(...sessions.map((s) => s.wpm || 0)) : 0;

  const errorTotals = {};
  for (const s of sessions) {
    for (const [k, cnt] of Object.entries(s.errorKeys || {})) {
      errorTotals[k] = (errorTotals[k] || 0) + cnt;
    }
  }

  const today = todayKey();
  const todayWords = sessions.filter((s) => s.date === today).reduce((a, s) => a + (s.words || 0), 0);

  const recentRows = sessions
    .slice(-10)
    .reverse()
    .map(
      (s) => `
        <div class="chapter-row" style="cursor:default;transform:none;">
          <div>
            <div class="chapter-title" style="color:var(--text-strong);">${escapeHtml(s.bookTitle || '练习记录')}</div>
            <div class="chapter-sub">${s.date} · 约 ${s.words || 0} 词 · 用时 ${formatDuration(s.durationSec)}</div>
          </div>
          <div class="chapter-right">
            <span class="badge badge-accent">${s.wpm || 0} WPM</span>
            <span class="badge">${s.acc || 100}% acc</span>
          </div>
        </div>
      `,
    )
    .join('');

  root.innerHTML = `
    <div class="container">
      <div class="page-header">
        <div>
          <h1 class="page-title">练习统计</h1>
          <p class="page-subtitle">记录纯打字有效时长（查词与失焦暂停不计入 WPM）· 全本地存储</p>
        </div>
      </div>

      <section class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">累计打字词数</div>
          <div class="kpi-value">${totalWords.toLocaleString()}</div>
          <div class="kpi-sub">今日 +${todayWords.toLocaleString()} 词</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">平均打字速度</div>
          <div class="kpi-value">${avgWpm} <span style="font-size:14px;color:var(--text-muted);">WPM</span></div>
          <div class="kpi-sub">历史最高 ${bestWpm} WPM</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">平均准确率</div>
          <div class="kpi-value">${avgAcc}%</div>
          <div class="kpi-sub">共 ${sessions.length} 次记录</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">累计有效时长</div>
          <div class="kpi-value">${formatDuration(totalSec)}</div>
          <div class="kpi-sub">书架 ${books.length} 本书 · ${progressMap.size} 本在读</div>
        </div>
      </section>

      <section class="charts-grid">
        <div class="card chart-card">
          <h3>最近 WPM 速度趋势</h3>
          ${renderWpmChartSvg(sessions)}
        </div>
        <div class="card chart-card">
          <h3>易错按键热力图</h3>
          ${renderErrorKeyboard(errorTotals)}
        </div>
      </section>

      <section class="card chart-card" style="margin-bottom:22px;">
        <h3>近 16 周每日打卡热力图</h3>
        ${renderActivityHeatmap(sessions)}
      </section>

      <section>
        <h2 class="section-label">最近练习记录</h2>
        ${
          recentRows
            ? `<div class="chapter-list">${recentRows}</div>`
            : `<div class="card" style="text-align:center;color:var(--text-muted);padding:32px;">完成任意一页打字练习后，详细记录将显示在此处。</div>`
        }
      </section>
    </div>
  `;
}
