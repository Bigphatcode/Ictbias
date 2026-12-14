const $ = (id) => document.getElementById(id);

const state = {
  data: null,
  history: null,
  activePage: 'summary',
  summaryPillarAsset: 'xau',
  ictAsset: 'xau',
  calFilter: 'all',
  newsFilter: 'all',
  liveSpotPrice: null
};

function fmt(v, dp = 2, sign = false) {
  if (v == null || Number.isNaN(Number(v))) return '-';
  const n = Number(v);
  return `${sign && n > 0 ? '+' : ''}${n.toFixed(dp)}`;
}

function esc(s = '') {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function impactBadgeHtml(impact, labelPrefix = '') {
  const pref = labelPrefix ? `${labelPrefix}: ` : '';
  if (impact === 'POSITIVE') return `<span class="badge pos">▲ ${pref}ผลดี</span>`;
  if (impact === 'NEGATIVE') return `<span class="badge neg">▼ ${pref}ผลเสีย</span>`;
  if (impact === 'MIXED') return `<span class="badge warn">⇄ ${pref}ผันผวน 2 ทาง</span>`;
  return `<span class="badge neu">• ${pref}กลาง</span>`;
}

function getZoneClock(date, tz) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(date);
}

function getNyParts(date) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(date)) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  const hour = Number(parts.hour) === 24 ? 0 : Number(parts.hour);
  const wdMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { weekday: wdMap[parts.weekday], hour, minute: Number(parts.minute), second: Number(parts.second) };
}

function getLiveKillzone(now) {
  const ny = getNyParts(now);
  const mins = ny.hour * 60 + ny.minute;
  if (ny.weekday === 6 || (ny.weekday === 5 && mins >= 17 * 60) || (ny.weekday === 0 && mins < 18 * 60)) {
    return { text: 'ตลาดปิด (เสาร์–อาทิตย์)', live: false };
  }
  if (mins >= 20 * 60) return { text: 'ASIAN KILLZONE', live: true };
  if (mins >= 120 && mins < 300) return { text: 'LONDON OPEN KZ', live: true };
  if (mins >= 420 && mins < 600) return { text: 'NY AM KILLZONE', live: true };
  if (mins >= 600 && mins < 720) return { text: 'LONDON CLOSE / SB', live: true };
  if (mins >= 810 && mins < 960) return { text: 'NY PM SESSION', live: false };
  return { text: 'Inter-Session', live: false };
}

function formatAgeThai(isoString) {
  if (!isoString) return '-';
  const diffMin = Math.max(0, Math.round((Date.now() - Date.parse(isoString)) / 60000));
  if (diffMin < 2) return 'อัปเดตเมื่อสักครู่';
  if (diffMin < 60) return `อัปเดต ${diffMin} นาทีที่แล้ว`;
  const hrs = Math.floor(diffMin / 60);
  const rem = diffMin % 60;
  if (hrs < 24) return `อัปเดต ${hrs} ชม. ${rem} นาทีที่แล้ว`;
  return `อัปเดต ${Math.floor(hrs / 24)} วันที่แล้ว`;
}

function updateLiveClocks() {
  const now = new Date();
  $('clock-th').textContent = getZoneClock(now, 'Asia/Bangkok');
  $('clock-ny').textContent = getZoneClock(now, 'America/New_York');

  const kz = getLiveKillzone(now);
  const kzPill = $('live-kz-pill');
  kzPill.classList.toggle('live', kz.live);
  $('live-kz-text').textContent = kz.text;

  if (state.data?.generatedAt) {
    $('data-freshness').textContent = `${formatAgeThai(state.data.generatedAt)} • TH ${state.data.schedule?.nowTH || ''}`;
  }

  const cps = state.data?.schedule?.checkpoints || [];
  if (cps.length) {
    const ny = getNyParts(now);
    const nowSec = ny.hour * 3600 + ny.minute * 60 + ny.second;
    let best = null;
    let minDiff = Infinity;
    for (const cp of cps) {
      const cpSec = cp.nyHour * 3600 + cp.nyMinute * 60;
      let diff = cpSec - nowSec;
      if (diff <= 0) diff += 86400;
      if (diff < minDiff) {
        minDiff = diff;
        best = cp;
      }
    }
    if (best) {
      const h = Math.floor(minDiff / 3600);
      const m = Math.floor((minDiff % 3600) / 60);
      const s = minDiff % 60;
      $('next-cp-name').textContent = `${best.labelTh || best.label} (${best.thTimeStr})`;
      $('next-cp-countdown').textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
  }
}

/* ========================================================================= */
/* ROUTING (4 Clean Dedicated Pages via Hash)                                */
/* ========================================================================= */
function switchPage(pageId) {
  const valid = ['summary', 'news', 'ict', 'history'];
  const target = valid.includes(pageId) ? pageId : 'summary';
  state.activePage = target;
  if (window.location.hash !== `#${target}`) {
    history.replaceState(null, '', `#${target}`);
  }
  document.querySelectorAll('.page-view').forEach((el) => {
    el.classList.toggle('active', el.id === `page-${target}`);
  });
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.page === target);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ========================================================================= */
/* TELEMETRY STRIP                                                           */
/* ========================================================================= */
function renderTelemetryStrip() {
  const d = state.data;
  if (!d) return;
  const m = d.market;
  const f = d.fred;
  const xau = state.liveSpotPrice ?? d.ict.spotPrice;
  const liveTag = state.liveSpotPrice ? '<span class="live-pill">LIVE</span>' : '';

  const items = [
    { lbl: 'XAUUSD', val: fmt(xau, 2), chg: m.gold?.change1dPct, extra: liveTag },
    { lbl: 'NASDAQ NQ', val: fmt(d.nqIct?.spotPrice, 2), chg: m.nq?.change1dPct },
    { lbl: 'DXY', val: fmt(m.dxy?.price, 2), chg: m.dxy?.change1dPct },
    { lbl: 'US10Y', val: `${fmt(m.us10y?.price, 2)}%`, chg: m.us10y?.intradayChangeBps, unit: 'bps' },
    { lbl: '10Y TIPS Real', val: `${fmt(f.realYield10y?.value, 2)}%`, chg: f.realYield10y?.change5dBps, unit: 'bps' },
    { lbl: 'VIX', val: fmt(m.vix?.price, 2), chg: m.vix?.change1dPct },
    { lbl: 'XAG Silver', val: fmt(m.xagSpot, 2), chg: m.silver?.change1dPct },
    { lbl: 'USDJPY', val: fmt(m.usdjpy?.price, 2), chg: m.usdjpy?.change1dPct }
  ];

  $('telemetry-strip').innerHTML = items
    .map((it) => {
      const cls = it.chg == null ? 'muted' : it.chg > 0 ? 'text-green' : it.chg < 0 ? 'text-red' : 'muted';
      const chgTxt = it.chg != null ? `${fmt(it.chg, it.unit === 'bps' ? 1 : 2, true)}${it.unit === 'bps' ? ' bps' : '%'}` : '';
      return `<div class="tele-item"><span class="tele-lbl">${it.lbl}</span><span class="tele-val mono">${it.val}</span><span class="mono ${cls}">${chgTxt}</span>${it.extra || ''}</div>`;
    })
    .join('');
}

/* ========================================================================= */
/* PAGE 1: SUMMARY & DUAL-ASSET BIAS                                         */
/* ========================================================================= */
function setMeterFill(elId, score) {
  const el = $(elId);
  const pct = Math.min(50, (Math.abs(score) / 100) * 50);
  if (score >= 0) {
    el.style.left = '50%';
    el.style.width = `${pct}%`;
    el.style.background = score >= 10 ? '#10b981' : '#f59e0b';
  } else {
    el.style.left = `${50 - pct}%`;
    el.style.width = `${pct}%`;
    el.style.background = score <= -10 ? '#ef4444' : '#f59e0b';
  }
}

function renderSummaryPage() {
  const d = state.data;
  const { bias, nqBias, ict, nqIct, crossAsset, market, narrative, calendar } = d;

  // Global Warning Banner
  const warnEl = $('global-warning');
  if (bias.seekAndDestroyActive || bias.dashForCashWarning) {
    warnEl.classList.remove('hidden');
    warnEl.innerHTML = `
      <div>⚠️ ${esc(calendar.eventRiskReasonTh)}${bias.dashForCashWarning ? ' • DASH FOR CASH (VIX > 35)' : ''}</div>
      <button class="btn-soft" data-goto="news">เปิดดูปฏิทินข่าวแดง →</button>`;
  } else {
    warnEl.classList.add('hidden');
  }

  // Regime Banner
  $('regime-title').textContent = crossAsset.regimeTitleTh;
  $('regime-desc').textContent = crossAsset.regimeDescTh;

  // XAUUSD Hero
  const xauPrice = state.liveSpotPrice ?? ict.spotPrice;
  $('xau-price').textContent = fmt(xauPrice, 2);
  const xChg = market.gold?.change1dPct;
  $('xau-chg').innerHTML = `<span class="${xChg >= 0 ? 'text-green' : 'text-red'}">${fmt(xChg, 2, true)}% (1D)</span> • ATR ${fmt(ict.atr14, 1)}`;
  $('xau-sub-meta').textContent = `GC=F ${fmt(market.goldFutures, 2)} • EFP ${fmt(market.efpSpread, 2, true)} • ${d.checkpoint.id}`;

  $('xau-verdict').textContent = bias.biasTh;
  $('xau-verdict').style.color = bias.colorHex;
  $('xau-score').textContent = `${fmt(bias.totalScore, 1, true)}`;
  $('xau-score').style.color = bias.colorHex;
  setMeterFill('xau-meter-fill', bias.totalScore);
  $('xau-htf').textContent = fmt(bias.htfScore, 1, true);
  $('xau-sess').textContent = fmt(bias.sessionScore, 1, true);
  $('xau-conv').textContent = bias.conviction;

  $('xau-dol').textContent = fmt(bias.primaryDOL?.price, 2);
  $('xau-dol-lbl').textContent = bias.primaryDOL?.label || '-';
  $('xau-inval').textContent = fmt(bias.invalidationLevel?.price, 2);
  $('xau-inval-lbl').textContent = bias.invalidationLevel?.label || '-';
  $('xau-mid').textContent = fmt(ict.keyLevels.midnightOpen, 2);
  $('xau-pdhl').textContent = `H ${fmt(ict.keyLevels.pdh, 1)} / L ${fmt(ict.keyLevels.pdl, 1)}`;
  $('xau-plan').textContent = narrative.executionPlanTh;

  // NASDAQ Hero
  $('nq-price').textContent = fmt(nqIct.spotPrice, 2);
  const nqChg = market.nq?.change1dPct;
  $('nq-chg').innerHTML = `<span class="${nqChg >= 0 ? 'text-green' : 'text-red'}">${fmt(nqChg, 2, true)}% (1D)</span> • ATR ${fmt(nqIct.atr14, 0)}`;
  $('nq-sub-meta').textContent = `NDX ${fmt(market.ndxCash, 1)} • NQ-ES 5D ${fmt(market.nqEsSpread5d, 2, true)}%`;

  $('nq-verdict').textContent = nqBias.biasTh;
  $('nq-verdict').style.color = nqBias.colorHex;
  $('nq-score').textContent = `${fmt(nqBias.totalScore, 1, true)}`;
  $('nq-score').style.color = nqBias.colorHex;
  setMeterFill('nq-meter-fill', nqBias.totalScore);
  $('nq-htf').textContent = fmt(nqBias.htfScore, 1, true);
  $('nq-sess').textContent = fmt(nqBias.sessionScore, 1, true);
  $('nq-conv').textContent = nqBias.conviction;

  $('nq-dol').textContent = fmt(nqBias.primaryDOL?.price, 2);
  $('nq-dol-lbl').textContent = nqBias.primaryDOL?.label || '-';
  $('nq-inval').textContent = fmt(nqBias.invalidationLevel?.price, 2);
  $('nq-inval-lbl').textContent = nqBias.invalidationLevel?.label || '-';
  $('nq-mid').textContent = `${fmt(nqIct.keyLevels.midnightOpen, 1)} / ${fmt(nqIct.keyLevels.ny930Open, 1)}`;
  $('nq-pdhl').textContent = `H ${fmt(nqIct.keyLevels.pdh, 1)} / L ${fmt(nqIct.keyLevels.pdl, 1)}`;
  $('nq-plan').textContent = narrative.nqExecutionPlanTh;

  // Cross-Asset Impact Comparison Matrix
  $('impact-matrix-tbody').innerHTML = (crossAsset.rows || [])
    .map(
      (r) => `
      <tr>
        <td>
          <strong>${esc(r.factor)}</strong>
          <div class="muted mono" style="margin-top:3px">${esc(r.value)}</div>
        </td>
        <td>
          ${impactBadgeHtml(r.xauImpact, 'XAU')}
          <span class="impact-cell-desc">${esc(r.xauTextTh)}</span>
        </td>
        <td>
          ${impactBadgeHtml(r.nqImpact, 'NQ')}
          <span class="impact-cell-desc">${esc(r.nqTextTh)}</span>
        </td>
        <td class="muted" style="color:var(--text-soft)">${esc(r.relationTh)}</td>
      </tr>`
    )
    .join('');

  renderSummaryPillars();
}

function renderSummaryPillars() {
  const d = state.data;
  if (!d) return;
  const isXau = state.summaryPillarAsset === 'xau';
  const model = isXau ? d.bias : d.nqBias;

  const meta = isXau
    ? [
        { k: 'macro', label: '1. Macro & Real Yields', max: 30 },
        { k: 'ict', label: '2. ICT Structure & Liquidity', max: 30 },
        { k: 'intermarket', label: '3. SMT (XAU/XAG, XAU/DXY)', max: 15 },
        { k: 'positioning', label: '4. CFTC COT & GLD Flow', max: 15 },
        { k: 'riskRegime', label: '5. VIX Regime & Seasonality', max: 10 }
      ]
    : [
        { k: 'ratesMacro', label: '1. Yields, DXY & Valuation', max: 30 },
        { k: 'ict', label: '2. ICT NQ Structure & Liquidity', max: 30 },
        { k: 'triadSmt', label: '3. Index Triad SMT (NQ/ES/YM)', max: 20 },
        { k: 'flowBreadth', label: '4. QQQ Flow & Tech Breadth', max: 10 },
        { k: 'riskRegime', label: '5. VIX Fear & Seasonality', max: 10 }
      ];

  $('summary-pillar-bars').innerHTML = meta
    .map((m) => {
      const val = model.pillarTotals[m.k] ?? 0;
      const pct = Math.min(50, (Math.abs(val) / m.max) * 50);
      const fill = val >= 0
        ? `left:50%;width:${pct}%;background:#10b981;`
        : `left:${50 - pct}%;width:${pct}%;background:#ef4444;`;
      const cls = val > 1 ? 'text-green' : val < -1 ? 'text-red' : 'muted';
      return `
        <div>
          <div class="pillar-item-top">
            <span>${m.label}</span>
            <span class="mono ${cls}">${fmt(val, 1, true)} / ${m.max}</span>
          </div>
          <div class="p-track">
            <div class="p-mid"></div>
            <div class="p-fill" style="${fill}"></div>
          </div>
        </div>`;
    })
    .join('');

  $('summary-factor-list').innerHTML = (model.factors || [])
    .map((f) => {
      const cls = f.signal === 'BULLISH' ? 'text-green' : f.signal === 'BEARISH' ? 'text-red' : 'muted';
      return `
        <div class="factor-card">
          <div class="factor-top">
            <span>${esc(f.name)}</span>
            <span class="mono ${cls}">${fmt(f.score, 1, true)}/${f.maxScore}</span>
          </div>
          <div class="factor-val mono">${esc(f.valueText)}</div>
          <div class="factor-note">${esc(f.reasonTh)}</div>
        </div>`;
    })
    .join('');
}

/* ========================================================================= */
/* PAGE 2: DETAILED NEWS & ECONOMIC CALENDAR                                 */
/* ========================================================================= */
function renderNewsPage() {
  const d = state.data;
  if (!d) return;
  const { calendar, news } = d;

  const upcomingCount = (calendar.upcomingUsdRed24h || []).length;
  const badge = $('nav-news-badge');
  if (upcomingCount > 0) {
    badge.classList.remove('hidden');
    badge.textContent = String(upcomingCount);
  } else {
    badge.classList.add('hidden');
  }

  $('news-risk-level').textContent = `ระดับความเสี่ยงข่าว: ${calendar.eventRiskLevel}`;
  $('news-risk-level').className = ['EXTREME', 'HIGH'].includes(calendar.eventRiskLevel)
    ? 'text-red'
    : calendar.eventRiskLevel === 'MODERATE'
      ? 'text-amber'
      : 'text-green';
  $('news-risk-desc').textContent = calendar.eventRiskReasonTh;

  // Calendar Cards with Dual-Asset Scenario Guide
  let events = calendar.weekHighImpact || [];
  if (state.calFilter === 'high') events = events.filter((e) => e.impact === 'High');
  else if (state.calFilter === 'today') events = events.filter((e) => e.isTodayNY);
  else if (state.calFilter === 'upcoming') events = events.filter((e) => !e.isPast);

  $('detailed-calendar-grid').innerHTML = events.length
    ? events
        .map((e) => {
          const g = e.impactGuide;
          const timeStatus = e.isPast
            ? '<span class="badge neu">ประกาศแล้ว</span>'
            : e.hoursFromNow <= 6
              ? `<span class="badge bear">อีก ${Math.max(0.1, e.hoursFromNow).toFixed(1)} ชม.</span>`
              : `<span class="badge warn">อีก ${Math.round(e.hoursFromNow)} ชม.</span>`;

          return `
            <div class="cal-card ${e.impact === 'High' ? 'high' : ''} ${e.isPast ? 'past' : ''}">
              <div class="cal-card-top">
                <div>
                  <span class="badge ${e.impact === 'High' ? 'bear' : 'warn'}">${e.country} • ${e.impact}</span>
                  <div class="cal-title" style="margin-top:6px">${esc(e.title)}</div>
                </div>
                ${timeStatus}
              </div>

              <div class="cal-meta mono">
                <span>🕒 TH: <strong>${esc(e.timeTH)} น.</strong></span>
                <span>คาดการณ์: <strong>${esc(e.forecast)}</strong></span>
                <span>ครั้งก่อน: <strong>${esc(e.previous)}</strong></span>
              </div>

              ${
                g
                  ? `<div class="scenario-box">
                      <div class="scen-row">
                        <div class="scen-tags">
                          <strong>📈 ถ้าออกสูงกว่าคาด:</strong>
                          ${impactBadgeHtml(g.higher.xau, 'XAU')}
                          ${impactBadgeHtml(g.higher.nq, 'NQ')}
                        </div>
                        <span class="muted" style="color:var(--text-soft)">${esc(g.higher.summaryTh)}</span>
                      </div>
                      <div class="scen-row" style="border-top:1px solid var(--border-soft);padding-top:7px">
                        <div class="scen-tags">
                          <strong>📉 ถ้าออกต่ำกว่าคาด:</strong>
                          ${impactBadgeHtml(g.lower.xau, 'XAU')}
                          ${impactBadgeHtml(g.lower.nq, 'NQ')}
                        </div>
                        <span class="muted" style="color:var(--text-soft)">${esc(g.lower.summaryTh)}</span>
                      </div>
                    </div>`
                  : ''
              }
            </div>`;
        })
        .join('')
    : '<p class="muted">ไม่พบรายการข่าวในตัวกรองที่เลือก</p>';

  // Detailed News Feed
  let headlines = news.headlines || [];
  if (state.newsFilter === 'xau') headlines = headlines.filter((h) => h.xauImpact !== 'NEUTRAL');
  else if (state.newsFilter === 'nq') headlines = headlines.filter((h) => h.nqImpact !== 'NEUTRAL');
  else if (state.newsFilter === 'geo') headlines = headlines.filter((h) => ['GEOPOLITICS', 'FED_RATES', 'RECESSION_RISK'].includes(h.category));

  $('detailed-news-list').innerHTML = headlines.length
    ? headlines
        .map(
          (h) => `
          <article class="news-card">
            <div class="news-card-meta">
              <span><strong>${esc(h.source)}</strong> • ${esc(h.category || 'MACRO')}</span>
              <span class="mono">${esc(h.timeTH || '')}</span>
            </div>
            <a href="${esc(h.link)}" target="_blank" rel="noopener noreferrer">${esc(h.title)} ↗</a>
            ${h.snippet ? `<p class="news-snippet">${esc(h.snippet)}</p>` : ''}
            <div class="dual-impact-bar">
              <div class="dual-badges">
                ${impactBadgeHtml(h.xauImpact, 'XAUUSD')}
                ${impactBadgeHtml(h.nqImpact, 'NASDAQ')}
              </div>
              <div class="dual-note">${esc(h.impactNoteTh || '')}</div>
            </div>
          </article>`
        )
        .join('')
    : '<p class="muted">ไม่พบพาดหัวข่าวในตัวกรองที่เลือก</p>';
}

/* ========================================================================= */
/* PAGE 3: ICT LIQUIDITY MAP & SMT HUB                                       */
/* ========================================================================= */
function renderSvgLiquidityChart(candles, ictObj) {
  const wrap = $('ict-svg-wrap');
  if (!candles || candles.length < 5) {
    wrap.innerHTML = '<p class="muted" style="padding:20px">ยังไม่มีข้อมูลแท่ง 15m</p>';
    return;
  }

  const W = 980;
  const H = 315;
  const padL = 12;
  const padR = 88;
  const padT = 18;
  const padB = 22;

  const kl = ictObj.keyLevels || {};
  const asian = ictObj.sessions?.asian;
  const refLevels = [
    kl.midnightOpen != null ? { price: kl.midnightOpen, label: 'Midnight', color: '#ebb94b', dash: '5,3' } : null,
    kl.ny930Open != null && state.ictAsset === 'nq' ? { price: kl.ny930Open, label: '9:30 Open', color: '#a78bfa', dash: '4,3' } : null,
    kl.pdh != null ? { price: kl.pdh, label: 'PDH', color: '#10b981', dash: '6,3' } : null,
    kl.pdl != null ? { price: kl.pdl, label: 'PDL', color: '#ef4444', dash: '6,3' } : null,
    asian?.high != null ? { price: asian.high, label: 'Asia H', color: '#38bdf8', dash: '3,3' } : null,
    asian?.low != null ? { price: asian.low, label: 'Asia L', color: '#38bdf8', dash: '3,3' } : null
  ].filter(Boolean);

  let maxP = Math.max(...candles.map((c) => c.h));
  let minP = Math.min(...candles.map((c) => c.l));
  const span = Math.max(maxP - minP, 5);
  for (const lv of refLevels) {
    if (lv.price >= minP - span * 0.45 && lv.price <= maxP + span * 0.45) {
      maxP = Math.max(maxP, lv.price);
      minP = Math.min(minP, lv.price);
    }
  }
  const margin = (maxP - minP) * 0.08 || 2;
  maxP += margin;
  minP -= margin;

  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const yOf = (p) => padT + ((maxP - p) / (maxP - minP)) * plotH;
  const stepX = plotW / candles.length;
  const bodyW = Math.max(3.5, stepX * 0.62);

  let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">`;

  for (let i = 0; i <= 5; i++) {
    const p = minP + ((maxP - minP) * i) / 5;
    const y = yOf(p);
    svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#1a2436" stroke-width="1"/>`;
    svg += `<text x="${W - padR + 6}" y="${y + 3}" fill="#64748b" font-size="10" font-family="JetBrains Mono">${p.toFixed(1)}</text>`;
  }

  const drawFvg = (fvg, fill) => {
    if (!fvg || fvg.top < minP || fvg.bottom > maxP) return;
    const y1 = yOf(Math.min(fvg.top, maxP));
    const y2 = yOf(Math.max(fvg.bottom, minP));
    svg += `<rect x="${padL}" y="${y1}" width="${plotW}" height="${Math.max(3, y2 - y1)}" fill="${fill}" />`;
  };
  drawFvg(ictObj.fvgs?.h4?.bullish?.[0], 'rgba(16,185,129,0.14)');
  drawFvg(ictObj.fvgs?.h4?.bearish?.[0], 'rgba(239,68,68,0.14)');

  for (const lv of refLevels) {
    if (lv.price < minP || lv.price > maxP) continue;
    const y = yOf(lv.price);
    svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${lv.color}" stroke-width="1.3" stroke-dasharray="${lv.dash}" opacity="0.9"/>`;
    svg += `<rect x="${W - padR + 3}" y="${y - 8}" width="80" height="16" rx="4" fill="${lv.color}" opacity="0.22"/>`;
    svg += `<text x="${W - padR + 7}" y="${y + 3.5}" fill="${lv.color}" font-size="9.5" font-weight="700" font-family="JetBrains Mono">${lv.label}</text>`;
  }

  candles.forEach((c, idx) => {
    const cx = padL + idx * stepX + stepX / 2;
    const isUp = c.c >= c.o;
    const col = isUp ? '#10b981' : '#ef4444';
    const top = Math.min(yOf(c.o), yOf(c.c));
    const bh = Math.max(1.5, Math.abs(yOf(c.c) - yOf(c.o)));
    svg += `<line x1="${cx}" y1="${yOf(c.h)}" x2="${cx}" y2="${yOf(c.l)}" stroke="${col}" stroke-width="1.1"/>`;
    svg += `<rect x="${cx - bodyW / 2}" y="${top}" width="${bodyW}" height="${bh}" fill="${col}" rx="1"/>`;
  });

  svg += '</svg>';
  wrap.innerHTML = svg;
}

function renderIctPage() {
  const d = state.data;
  if (!d) return;
  const isXau = state.ictAsset === 'xau';
  const ictObj = isXau ? d.ict : d.nqIct;
  const candles = isXau ? d.sparkline15m : d.nqSparkline15m;

  $('ict-chart-title').textContent = isXau
    ? `XAUUSD (Gold Spot) — กราฟ 15m & แผนที่สภาพคล่อง`
    : `NASDAQ (NQ Futures) — กราฟ 15m & แผนที่สภาพคล่อง`;
  $('ict-levels-title').textContent = isXau
    ? `แนวอ้างอิงสำคัญ XAUUSD & กรอบ IPDA`
    : `แนวอ้างอิงสำคัญ NASDAQ (NQ) & กรอบ IPDA`;

  renderSvgLiquidityChart(candles, ictObj);

  // Sweeps
  const sweepChips = [];
  if (ictObj.asianVolatilityNote) {
    sweepChips.push(`<div class="sweep-pill neu">📊 ${esc(ictObj.asianVolatilityNote.noteTh)}</div>`);
  }
  for (const sw of ictObj.sessions?.sweeps || []) {
    const cls = sw.direction === 'BULLISH' ? 'bull' : sw.direction === 'BEARISH' ? 'bear' : 'neu';
    sweepChips.push(`<div class="sweep-pill ${cls}">⚡ ${esc(sw.labelTh)}</div>`);
  }
  if (!ictObj.sessions?.sweeps?.length) {
    sweepChips.push(`<div class="sweep-pill neu">👀 ยังไม่พบ Judas Swing / Session Sweep ใหญ่ในวันทำการปัจจุบัน</div>`);
  }
  $('ict-sweeps-wrap').innerHTML = sweepChips.join('');

  // 4-Pair SMT Hub (Always shows all 4!)
  const allSmt = [
    d.ict.smt?.goldSilver,
    d.ict.smt?.goldDxy,
    d.nqIct.smt?.nqEs,
    d.nqIct.smt?.nqYm
  ].filter(Boolean);

  $('smt-hub-grid').innerHTML = allSmt
    .map((s) => {
      const cls = s.signal === 'BULLISH_SMT' ? 'bull' : s.signal === 'BEARISH_SMT' ? 'bear' : '';
      const bCls = s.signal === 'BULLISH_SMT' ? 'bull' : s.signal === 'BEARISH_SMT' ? 'bear' : 'neu';
      return `
        <div class="smt-box ${cls}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
            <strong>${esc(s.pair)}</strong>
            <span class="badge ${bCls}">${esc(s.signal)}</span>
          </div>
          <p>${esc(s.detailTh)}</p>
        </div>`;
    })
    .join('');

  // Key Levels Grid
  const kl = ictObj.keyLevels;
  const kvList = [
    { l: 'NY Midnight Open', v: fmt(kl.midnightOpen, 2) },
    { l: isXau ? 'NY 8:30 Open' : 'NY 9:30 Open', v: fmt(isXau ? kl.ny830Open : kl.ny930Open, 2) },
    { l: 'Prev Day EQ (50%)', v: fmt(kl.pdeq, 2) },
    { l: 'PDH / PDL', v: `${fmt(kl.pdh, 1)} / ${fmt(kl.pdl, 1)}` },
    { l: 'PWH / PWL', v: `${fmt(kl.pwh, 1)} / ${fmt(kl.pwl, 1)}` },
    { l: 'Asian High / Low', v: ictObj.sessions.asian ? `${fmt(ictObj.sessions.asian.high, 1)} / ${fmt(ictObj.sessions.asian.low, 1)}` : '-' },
    { l: 'London High / Low', v: ictObj.sessions.london ? `${fmt(ictObj.sessions.london.high, 1)} / ${fmt(ictObj.sessions.london.low, 1)}` : '-' },
    { l: 'NY AM High / Low', v: ictObj.sessions.nyAm ? `${fmt(ictObj.sessions.nyAm.high, 1)} / ${fmt(ictObj.sessions.nyAm.low, 1)}` : '-' },
    { l: 'Daily EMA 20 / 50', v: `${fmt(ictObj.ema20, 1)} / ${fmt(ictObj.ema50, 1)}` }
  ];
  $('ict-key-grid').innerHTML = kvList
    .map((x) => `<div class="kv-item"><span class="label-sm">${x.l}</span><strong class="mono">${x.v}</strong></div>`)
    .join('');

  // IPDA
  $('ict-ipda-wrap').innerHTML = [ictObj.ipda?.d20, ictObj.ipda?.d40, ictObj.ipda?.d60]
    .filter(Boolean)
    .map((r) => {
      const pct = Math.max(0, Math.min(100, r.positionPct));
      return `
        <div class="ipda-card">
          <div class="ipda-head">
            <span><strong>IPDA ${r.days}D</strong> (${fmt(r.low, 1)} – ${fmt(r.high, 1)} • EQ ${fmt(r.eq, 1)})</span>
            <strong class="mono ${r.positionPct > 55 ? 'text-red' : r.positionPct < 45 ? 'text-green' : 'text-gold'}">${r.positionPct}% ${r.zone}</strong>
          </div>
          <div class="ipda-bar"><div class="ipda-dot" style="left:${pct}%"></div></div>
        </div>`;
    })
    .join('');

  // Liquidity Ladder
  $('ict-bsl-list').innerHTML = (ictObj.liquidityLadder?.bsl || [])
    .map((x) => `<li><span>${esc(x.label)}</span><strong class="mono text-green">${fmt(x.price, 2)}</strong></li>`)
    .join('') || '<li class="muted">ราคาอยู่โซนจุดสูงสุดใหม่</li>';

  $('ict-ssl-list').innerHTML = (ictObj.liquidityLadder?.ssl || [])
    .map((x) => `<li><span>${esc(x.label)}</span><strong class="mono text-red">${fmt(x.price, 2)}</strong></li>`)
    .join('') || '<li class="muted">ราคาอยู่โซนจุดต่ำสุดใหม่</li>';

  // FVGs
  const fvgs = [
    ...(ictObj.fvgs?.h4?.bullish || []).map((f) => ({ ...f, dir: 'bull' })),
    ...(ictObj.fvgs?.daily?.bullish || []).map((f) => ({ ...f, dir: 'bull' })),
    ...(ictObj.fvgs?.h4?.bearish || []).map((f) => ({ ...f, dir: 'bear' })),
    ...(ictObj.fvgs?.daily?.bearish || []).map((f) => ({ ...f, dir: 'bear' }))
  ].slice(0, 6);
  $('ict-fvg-grid').innerHTML = fvgs.length
    ? fvgs
        .map(
          (f) => `
          <div class="fvg-item ${f.dir}">
            <strong class="${f.dir === 'bull' ? 'text-green' : 'text-red'}">${f.tf} ${f.type}</strong>
            <div class="mono" style="margin:3px 0">${fmt(f.bottom, 2)} – ${fmt(f.top, 2)}</div>
            <span class="muted">CE 50%: ${fmt(f.ce, 2)} • ${f.mitigatedCE ? 'Tapped' : 'Fresh'}</span>
          </div>`
        )
        .join('')
    : '<p class="muted">ไม่พบ FVG ค้างบน 1D/4H ในระยะใกล้</p>';

  // COT Gold Section
  const cot = d.cot;
  $('cot-date-pill').textContent = cot?.reportDate ? `As of ${cot.reportDate}` : 'N/A';
  if (cot?.reportDate) {
    const hist = cot.history12w || [];
    const maxNet = Math.max(...hist.map((h) => Math.abs(h.mmNet)), 1);
    const bars = hist
      .map((h) => `<div class="cot-bar" style="height:${Math.max(10, Math.round((Math.abs(h.mmNet) / maxNet) * 100))}%" title="${h.date}: MM Net ${h.mmNet.toLocaleString()}"></div>`)
      .join('');
    $('cot-detail-box').innerHTML = `
      <div class="cot-grid">
        <div class="kv-item"><span class="label-sm">Managed Money Net (Funds)</span><strong class="mono">${(cot.managedMoney.net ?? 0).toLocaleString()}</strong><div class="muted">52W Index: ${cot.managedMoney.cotIndex52w}% (WoW: ${(cot.managedMoney.wowChange ?? 0) > 0 ? '+' : ''}${(cot.managedMoney.wowChange ?? 0).toLocaleString()})</div></div>
        <div class="kv-item"><span class="label-sm">Commercials Net (Smart Money)</span><strong class="mono">${(cot.commercials.net ?? 0).toLocaleString()}</strong><div class="muted">26W Index: ${cot.commercials.cotIndex26w}% (WoW: ${(cot.commercials.wowChange ?? 0) > 0 ? '+' : ''}${(cot.commercials.wowChange ?? 0).toLocaleString()})</div></div>
        <div class="kv-item"><span class="label-sm">Total Open Interest</span><strong class="mono">${(cot.openInterest ?? 0).toLocaleString()}</strong><div class="muted">${esc(cot.regimeTh)}</div></div>
      </div>
      <div class="cot-bars">${bars}</div>`;
  } else {
    $('cot-detail-box').innerHTML = '<p class="muted">กำลังรอรายงาน CFTC COT ล่าสุด</p>';
  }
}

/* ========================================================================= */
/* PAGE 4: SCHEDULE & HISTORY JOURNAL                                        */
/* ========================================================================= */
function renderHistoryPage() {
  const d = state.data;
  const h = state.history;
  if (!d) return;

  const stats = h?.accuracyStats || d.accuracyStats || {};
  $('history-kpis').innerHTML = `
    <div class="kpi-box"><span class="label-sm">LOGGED SESSIONS</span><strong class="mono">${stats.totalLogged ?? 0}</strong></div>
    <div class="kpi-box"><span class="label-sm">XAUUSD WIN RATE</span><strong class="mono text-gold">${stats.winRatePct != null ? `${stats.winRatePct}%` : 'รอตรวจผล'}</strong></div>
    <div class="kpi-box"><span class="label-sm">NASDAQ WIN RATE</span><strong class="mono text-cyan">${stats.nqWinRatePct != null ? `${stats.nqWinRatePct}%` : 'รอตรวจผล'}</strong></div>
  `;

  $('sched-dst-pill').textContent = d.schedule.nyOffsetLabel;
  $('schedule-cards-grid').innerHTML = (d.schedule.checkpoints || [])
    .map((cp) => {
      const isCurrent = cp.id === d.checkpoint.id;
      const statusBadge = cp.sentToday
        ? '<span class="badge bull">✓ ยิง Discord แล้ว</span>'
        : isCurrent
          ? '<span class="badge warn">● รอบปัจจุบัน</span>'
          : '<span class="badge neu">⏳ รอถึงรอบ</span>';
      return `
        <div class="sched-card ${isCurrent ? 'active' : ''}">
          <div class="sched-head">
            <strong class="mono text-gold">${esc(cp.thTimeStr)}</strong>
            ${statusBadge}
          </div>
          <div style="font-weight:700">${esc(cp.labelTh || cp.label)}</div>
          <div class="muted">${esc(cp.nyTimeStr)} — ${esc(cp.focusTh)}</div>
        </div>`;
    })
    .join('');

  const recs = h?.records || [];
  $('history-table-body').innerHTML = recs.slice(0, 40)
    .map((r) => {
      const xb = (r.bias || '').includes('BULL') ? 'bull' : (r.bias || '').includes('BEAR') ? 'bear' : 'warn';
      const nb = (r.nqBias || '').includes('BULL') ? 'bull' : (r.nqBias || '').includes('BEAR') ? 'bear' : 'warn';
      const xo = r.outcome === 'WIN' ? 'bull' : r.outcome === 'LOSS' ? 'bear' : 'neu';
      const no = r.nqOutcome === 'WIN' ? 'bull' : r.nqOutcome === 'LOSS' ? 'bear' : 'neu';
      return `
        <tr>
          <td class="mono">${esc(r.timeTH)}</td>
          <td><strong>${esc(r.checkpointId)}</strong></td>
          <td class="mono right">${fmt(r.spotPrice, 2)}</td>
          <td><span class="badge ${xb}">${esc(r.bias)} (${fmt(r.totalScore, 1, true)})</span></td>
          <td class="mono right ${r.deltaPts > 0 ? 'text-green' : r.deltaPts < 0 ? 'text-red' : 'muted'}">${r.deltaPts != null ? fmt(r.deltaPts, 1, true) : '-'}</td>
          <td><span class="badge ${xo}">${esc(r.outcome)}</span></td>
          <td class="mono right">${r.nqPrice != null ? fmt(r.nqPrice, 1) : '-'}</td>
          <td>${r.nqBias ? `<span class="badge ${nb}">${esc(r.nqBias)} (${fmt(r.nqScore, 1, true)})</span>` : '<span class="muted">-</span>'}</td>
          <td>${r.nqOutcome ? `<span class="badge ${no}">${esc(r.nqOutcome)}</span>` : '<span class="muted">-</span>'}</td>
        </tr>`;
    })
    .join('') || '<tr><td colspan="9" class="muted">ยังไม่มีประวัติย้อนหลัง</td></tr>';
}

/* ========================================================================= */
/* AUTO LIVE SPOT FETCH & EVENT BINDINGS                                     */
/* ========================================================================= */
async function fetchBrowserLiveSpot() {
  try {
    const res = await fetch('https://api.gold-api.com/price/XAU');
    if (!res.ok) return;
    const j = await res.json();
    if (j?.price) {
      state.liveSpotPrice = Number(j.price);
      renderTelemetryStrip();
      if ($('xau-price')) $('xau-price').textContent = fmt(state.liveSpotPrice, 2);
    }
  } catch {
    // Graceful fallback to snapshot spot price
  }
}

function bindEvents() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchPage(btn.dataset.page));
  });

  document.addEventListener('click', (e) => {
    const goto = e.target.closest('[data-goto]');
    if (goto) switchPage(goto.dataset.goto);
  });

  window.addEventListener('hashchange', () => {
    const h = window.location.hash.replace('#', '');
    if (h) switchPage(h);
  });

  $('summary-pillar-toggle')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.summaryPillarAsset = btn.dataset.asset;
    $('summary-pillar-toggle').querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderSummaryPillars();
  });

  $('ict-asset-toggle')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.ictAsset = btn.dataset.asset;
    $('ict-asset-toggle').querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderIctPage();
  });

  $('cal-filters')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.pill-btn');
    if (!btn) return;
    state.calFilter = btn.dataset.filter;
    $('cal-filters').querySelectorAll('.pill-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderNewsPage();
  });

  $('news-filters')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.pill-btn');
    if (!btn) return;
    state.newsFilter = btn.dataset.filter;
    $('news-filters').querySelectorAll('.pill-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderNewsPage();
  });
}

async function init() {
  bindEvents();
  const initialHash = window.location.hash.replace('#', '');
  if (initialHash) switchPage(initialHash);

  try {
    const [latestRes, historyRes] = await Promise.all([
      fetch(`./data/latest.json?t=${Date.now()}`),
      fetch(`./data/history.json?t=${Date.now()}`).catch(() => null)
    ]);
    if (!latestRes.ok) throw new Error(`HTTP ${latestRes.status}`);
    state.data = await latestRes.json();
    state.history = historyRes && historyRes.ok ? await historyRes.json() : { records: [] };

    $('dst-chip').textContent = state.data.schedule?.isUSDST ? 'EDT' : 'EST';

    renderTelemetryStrip();
    renderSummaryPage();
    renderNewsPage();
    renderIctPage();
    renderHistoryPage();
    updateLiveClocks();
    setInterval(updateLiveClocks, 1000);

    // Non-blocking browser live spot refresh + repeat every 60s
    fetchBrowserLiveSpot();
    setInterval(fetchBrowserLiveSpot, 60000);
  } catch (err) {
    $('page-summary').innerHTML = `
      <div class="card">
        <h2>ไม่สามารถโหลดข้อมูล Snapshot ล่าสุดได้</h2>
        <p class="muted">รัน <code>npm run update</code> หรือกด Run Workflow บน GitHub Actions (${esc(err.message)})</p>
      </div>`;
  }
}

init();
