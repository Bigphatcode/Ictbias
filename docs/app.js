const $ = (id) => document.getElementById(id);

function fmt(v, dp = 2, showSign = false) {
  if (v == null || Number.isNaN(Number(v))) return '-';
  const num = Number(v);
  const sign = showSign && num > 0 ? '+' : '';
  return `${sign}${num.toFixed(dp)}`;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getTimeInZone(date, timeZone) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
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
  return {
    weekday: wdMap[parts.weekday],
    hour,
    minute: Number(parts.minute),
    second: Number(parts.second)
  };
}

function getLiveKillzoneStatus(now) {
  const ny = getNyParts(now);
  const mins = ny.hour * 60 + ny.minute;
  const closed =
    ny.weekday === 6 ||
    (ny.weekday === 5 && mins >= 17 * 60) ||
    (ny.weekday === 0 && mins < 18 * 60);

  if (closed) return { label: 'Market Closed (Weekend)', active: false };
  if (mins >= 20 * 60) return { label: 'ASIAN KILLZONE LIVE', active: true };
  if (mins >= 2 * 60 && mins < 5 * 60) return { label: 'LONDON OPEN KILLZONE LIVE', active: true };
  if (mins >= 7 * 60 && mins < 10 * 60) return { label: 'NY AM KILLZONE LIVE', active: true };
  if (mins >= 10 * 60 && mins < 12 * 60) return { label: 'LONDON CLOSE / SILVER BULLET LIVE', active: true };
  if (mins >= 13 * 60 + 30 && mins < 16 * 60) return { label: 'NY PM SESSION', active: false };
  return { label: 'Inter-Session / Dead Zone', active: false };
}

function updateClocksAndCountdown(schedule) {
  const now = new Date();
  $('clock-th').textContent = getTimeInZone(now, 'Asia/Bangkok');
  $('clock-ny').textContent = getTimeInZone(now, 'America/New_York');
  $('clock-ldn').textContent = getTimeInZone(now, 'Europe/London');

  const kz = getLiveKillzoneStatus(now);
  const pill = $('live-killzone-pill');
  pill.classList.toggle('active', kz.active);
  $('live-killzone-text').textContent = kz.label;

  // Countdown to next ICT checkpoint (in NY time)
  if (schedule?.checkpoints?.length) {
    const ny = getNyParts(now);
    const nowSec = ny.hour * 3600 + ny.minute * 60 + ny.second;
    let best = null;
    let minDiff = Infinity;
    for (const cp of schedule.checkpoints) {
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
      $('next-checkpoint-name').textContent = `${best.label} (${best.thTimeStr})`;
      $('next-checkpoint-countdown').textContent =
        `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
  }
}

function renderSvgChart(data) {
  const container = $('ict-chart-container');
  const candles = data.sparkline15m || [];
  if (candles.length < 5) {
    container.innerHTML = '<p class="muted" style="padding:20px">ยังไม่มีข้อมูลแท่ง 15m สำหรับแสดงกราฟ</p>';
    return;
  }

  const W = 640;
  const H = 265;
  const padL = 10;
  const padR = 68;
  const padT = 16;
  const padB = 20;

  const kl = data.ict.keyLevels || {};
  const asian = data.ict.sessions?.asian;
  const refLevels = [
    kl.midnightOpen != null ? { price: kl.midnightOpen, label: 'Midnight', color: '#e6b84c', dash: '4,3' } : null,
    kl.pdh != null ? { price: kl.pdh, label: 'PDH', color: '#10b981', dash: '5,3' } : null,
    kl.pdl != null ? { price: kl.pdl, label: 'PDL', color: '#ef4444', dash: '5,3' } : null,
    asian?.high != null ? { price: asian.high, label: 'Asia H', color: '#38bdf8', dash: '2,3' } : null,
    asian?.low != null ? { price: asian.low, label: 'Asia L', color: '#38bdf8', dash: '2,3' } : null
  ].filter(Boolean);

  const highs = candles.map((c) => c.h);
  const lows = candles.map((c) => c.l);
  let maxP = Math.max(...highs);
  let minP = Math.min(...lows);

  // Include nearby key levels inside chart view cleanly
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
  const bodyW = Math.max(2.5, stepX * 0.62);

  let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">`;

  // Horizontal grid lines
  for (let i = 0; i <= 4; i++) {
    const p = minP + ((maxP - minP) * i) / 4;
    const y = yOf(p);
    svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#1a2232" stroke-width="1"/>`;
    svg += `<text x="${W - padR + 5}" y="${y + 3}" fill="#64748b" font-size="9" font-family="JetBrains Mono">${p.toFixed(1)}</text>`;
  }

  // Shaded Nearest Active 4H FVGs if in view
  const drawFvgBox = (fvg, fill) => {
    if (!fvg || fvg.top < minP || fvg.bottom > maxP) return;
    const y1 = yOf(Math.min(fvg.top, maxP));
    const y2 = yOf(Math.max(fvg.bottom, minP));
    svg += `<rect x="${padL}" y="${y1}" width="${plotW}" height="${Math.max(2, y2 - y1)}" fill="${fill}" />`;
  };
  drawFvgBox(data.ict.fvgs?.h4?.bullish?.[0], 'rgba(16,185,129,0.12)');
  drawFvgBox(data.ict.fvgs?.h4?.bearish?.[0], 'rgba(239,68,68,0.12)');

  // Key ICT Levels lines
  for (const lv of refLevels) {
    if (lv.price < minP || lv.price > maxP) continue;
    const y = yOf(lv.price);
    svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${lv.color}" stroke-width="1.2" stroke-dasharray="${lv.dash}" opacity="0.85"/>`;
    svg += `<rect x="${W - padR + 2}" y="${y - 7}" width="63" height="14" rx="3" fill="${lv.color}" opacity="0.22"/>`;
    svg += `<text x="${W - padR + 5}" y="${y + 3}" fill="${lv.color}" font-size="8.5" font-weight="700" font-family="JetBrains Mono">${lv.label}</text>`;
  }

  // Candlesticks
  candles.forEach((c, idx) => {
    const cx = padL + idx * stepX + stepX / 2;
    const isUp = c.c >= c.o;
    const color = isUp ? '#10b981' : '#ef4444';
    const yH = yOf(c.h);
    const yL = yOf(c.l);
    const yO = yOf(c.o);
    const yC = yOf(c.c);
    const top = Math.min(yO, yC);
    const bh = Math.max(1.4, Math.abs(yC - yO));
    svg += `<line x1="${cx}" y1="${yH}" x2="${cx}" y2="${yL}" stroke="${color}" stroke-width="1"/>`;
    svg += `<rect x="${cx - bodyW / 2}" y="${top}" width="${bodyW}" height="${bh}" fill="${color}" rx="0.8"/>`;
  });

  // Current Spot line
  const lastPrice = data.ict.spotPrice;
  if (lastPrice >= minP && lastPrice <= maxP) {
    const yNow = yOf(lastPrice);
    svg += `<line x1="${padL}" y1="${yNow}" x2="${W - padR}" y2="${yNow}" stroke="#ffffff" stroke-width="1" stroke-dasharray="2,2" opacity="0.6"/>`;
  }

  svg += '</svg>';
  container.innerHTML = svg;
}

function renderDashboard(data, history) {
  const { checkpoint, schedule, market, fred, cot, calendar, news, ict, bias, narrative } = data;

  $('dst-tag').textContent = schedule.isUSDST ? 'EDT' : 'EST';
  $('dst-summary').textContent = schedule.nyOffsetLabel;

  // Alert Banner for Seek & Destroy / Dash for Cash
  const banner = $('alert-banner');
  if (bias.seekAndDestroyActive || bias.dashForCashWarning) {
    banner.classList.remove('hidden');
    banner.innerHTML = `⚠️ <span>${escapeHtml(calendar.eventRiskReasonTh)}${bias.dashForCashWarning ? ' | DASH FOR CASH (VIX > 35)' : ''}</span>`;
  } else {
    banner.classList.add('hidden');
  }

  // Hero Card
  $('checkpoint-badge').textContent = checkpoint.id.replace(/_/g, ' ');
  $('checkpoint-title').textContent = checkpoint.labelTh || checkpoint.label;
  $('snapshot-time').textContent = `TH ${schedule.nowTH}`;

  $('spot-price').textContent = fmt(ict.spotPrice, 2);
  $('fut-price').textContent = fmt(market.goldFutures, 2);
  $('efp-spread').textContent = fmt(market.efpSpread, 2, true);
  $('atr-val').textContent = ict.atr14 != null ? `${fmt(ict.atr14, 1)} pts` : '-';

  // Gauge Needle rotation (-90deg at -100, +90deg at +100)
  const angle = Math.max(-90, Math.min(90, (bias.totalScore / 100) * 90));
  $('gauge-needle').setAttribute('transform', `rotate(${angle} 130 128)`);

  const scoreEl = $('total-score');
  scoreEl.textContent = `${fmt(bias.totalScore, 1, true)} / 100`;
  scoreEl.style.color = bias.colorHex;

  const labelEl = $('bias-label');
  labelEl.textContent = bias.biasTh;
  labelEl.style.color = bias.colorHex;

  $('conviction-tag').textContent = `CONVICTION: ${bias.conviction}`;

  const htfEl = $('htf-score');
  htfEl.textContent = fmt(bias.htfScore, 1, true);
  htfEl.className = `mono ${bias.htfScore >= 8 ? 'text-green' : bias.htfScore <= -8 ? 'text-red' : 'text-amber'}`;

  const sessEl = $('session-score');
  sessEl.textContent = fmt(bias.sessionScore, 1, true);
  sessEl.className = `mono ${bias.sessionScore >= 8 ? 'text-green' : bias.sessionScore <= -8 ? 'text-red' : 'text-amber'}`;

  $('align-status').innerHTML = bias.alignedHtfSession
    ? '<span class="text-green">✓ ALIGNED</span>'
    : '<span class="text-amber">⇄ MIXED</span>';

  // Playbook
  $('narrative-source').textContent = narrative.source || 'Quant Engine';
  const pbHtml = [];
  if (narrative.aiBriefTh) {
    pbHtml.push(`<div class="playbook-item"><strong>AI ICT BRIEF (GEMINI)</strong>${escapeHtml(narrative.aiBriefTh).replace(/\n/g, '<br/>')}</div>`);
  }
  pbHtml.push(
    `<div class="playbook-item"><strong>สรุปหน้าเทรด (VERDICT)</strong>${escapeHtml(narrative.headlineTh)}</div>`,
    `<div class="playbook-item"><strong>โฟกัสประจำ SESSION</strong>${escapeHtml(narrative.sessionFocusTh)}</div>`,
    `<div class="playbook-item"><strong>แผนเข้าเทรด ICT (AMD / PD ARRAY)</strong>${escapeHtml(narrative.executionPlanTh)}</div>`,
    `<div class="playbook-item risk"><strong>MACRO, SMT &amp; EVENT GUARD</strong>${escapeHtml(narrative.macroSmtLineTh)}<br/>${escapeHtml(narrative.riskNoteTh)}</div>`
  );
  $('playbook-body').innerHTML = pbHtml.join('');

  $('primary-dol').textContent = fmt(bias.primaryDOL?.price, 2);
  $('primary-dol-label').textContent = bias.primaryDOL?.label || '-';
  $('secondary-dol').textContent = bias.secondaryDOL ? fmt(bias.secondaryDOL.price, 2) : '-';
  $('secondary-dol-label').textContent = bias.secondaryDOL?.label || 'No secondary target';
  $('invalidation-val').textContent = fmt(bias.invalidationLevel?.price, 2);
  $('invalidation-label').textContent = bias.invalidationLevel?.label || '-';

  // SVG Chart + Sweeps
  renderSvgChart(data);
  const sweeps = ict.sessions?.sweeps || [];
  const volNote = ict.asianVolatilityNote;
  const sweepChips = [];
  if (volNote) {
    sweepChips.push(`<div class="sweep-chip neutral">📊 ${escapeHtml(volNote.noteTh)}</div>`);
  }
  for (const sw of sweeps) {
    const cls = sw.direction === 'BULLISH' ? 'bull' : sw.direction === 'BEARISH' ? 'bear' : 'neutral';
    sweepChips.push(`<div class="sweep-chip ${cls}">⚡ ${escapeHtml(sw.labelTh)}</div>`);
  }
  if (!sweeps.length) {
    sweepChips.push(`<div class="sweep-chip neutral">👀 ยังไม่พบ Judas Swing / Session Sweep ใหญ่ในวันทำการปัจจุบัน</div>`);
  }
  $('sweeps-strip').innerHTML = sweepChips.join('');

  // 5-Pillar Bars
  const pillarMeta = [
    { key: 'macro', label: '1. Macro & Yields', max: 30 },
    { key: 'ict', label: '2. ICT Structure', max: 30 },
    { key: 'intermarket', label: '3. SMT & Intermkt', max: 15 },
    { key: 'positioning', label: '4. COT & ETF Flow', max: 15 },
    { key: 'riskRegime', label: '5. Risk & Season', max: 10 }
  ];
  $('pillar-bars').innerHTML = pillarMeta
    .map((pm) => {
      const val = bias.pillarTotals[pm.key] ?? 0;
      const pct = Math.min(50, (Math.abs(val) / pm.max) * 50);
      const isPos = val >= 0;
      const fillStyle = isPos
        ? `left:50%;width:${pct}%;background:#10b981;`
        : `left:${50 - pct}%;width:${pct}%;background:#ef4444;`;
      const cls = val > 1 ? 'text-green' : val < -1 ? 'text-red' : 'muted';
      return `
        <div class="pillar-row">
          <span>${pm.label}</span>
          <div class="bar-track">
            <div class="bar-center"></div>
            <div class="bar-fill" style="${fillStyle}"></div>
          </div>
          <strong class="mono right ${cls}">${fmt(val, 1, true)}/${pm.max}</strong>
        </div>`;
    })
    .join('');

  // Detailed Factors Table
  $('factors-tbody').innerHTML = (bias.factors || [])
    .map((f) => {
      const cls = f.signal === 'BULLISH' ? 'text-green' : f.signal === 'BEARISH' ? 'text-red' : 'muted';
      return `
        <tr>
          <td>
            <strong>${escapeHtml(f.name)}</strong>
            <span class="factor-reason">${escapeHtml(f.reasonTh)}</span>
          </td>
          <td class="mono" style="font-size:0.74rem">${escapeHtml(f.valueText)}</td>
          <td class="mono right ${cls}"><strong>${fmt(f.score, 1, true)}</strong><span class="muted">/${f.maxScore}</span></td>
        </tr>`;
    })
    .join('');

  // ICT Key Levels Grid
  const kl = ict.keyLevels;
  const levelsArr = [
    { label: 'NY Midnight Open', val: fmt(kl.midnightOpen, 2) },
    { label: 'NY 8:30 Open', val: fmt(kl.ny830Open, 2) },
    { label: 'Prev Day EQ (50%)', val: fmt(kl.pdeq, 2) },
    { label: 'PDH / PDL', val: `${fmt(kl.pdh, 2)} / ${fmt(kl.pdl, 2)}` },
    { label: 'PWH / PWL', val: `${fmt(kl.pwh, 2)} / ${fmt(kl.pwl, 2)}` },
    { label: 'Asian High / Low', val: ict.sessions.asian ? `${fmt(ict.sessions.asian.high, 2)} / ${fmt(ict.sessions.asian.low, 2)}` : '-' },
    { label: 'London High / Low', val: ict.sessions.london ? `${fmt(ict.sessions.london.high, 2)} / ${fmt(ict.sessions.london.low, 2)}` : '-' },
    { label: 'NY AM High / Low', val: ict.sessions.nyAm ? `${fmt(ict.sessions.nyAm.high, 2)} / ${fmt(ict.sessions.nyAm.low, 2)}` : '-' },
    { label: 'Daily EMA 20 / 50', val: `${fmt(ict.ema20, 1)} / ${fmt(ict.ema50, 1)}` }
  ];
  $('ict-levels-grid').innerHTML = levelsArr
    .map((x) => `<div class="kv-card"><span class="muted">${x.label}</span><strong class="mono">${x.val}</strong></div>`)
    .join('');

  // IPDA 20/40/60 Meters
  const ipdaList = [ict.ipda?.d20, ict.ipda?.d40, ict.ipda?.d60].filter(Boolean);
  $('ipda-meters').innerHTML = ipdaList
    .map((r) => {
      const clamped = Math.max(0, Math.min(100, r.positionPct));
      return `
        <div class="ipda-row">
          <div class="ipda-top">
            <span><strong>IPDA ${r.days}D</strong> (${fmt(r.low, 1)} – ${fmt(r.high, 1)} | EQ ${fmt(r.eq, 1)})</span>
            <strong class="mono ${r.positionPct > 55 ? 'text-red' : r.positionPct < 45 ? 'text-green' : 'text-gold'}">${r.positionPct}% ${r.zone}</strong>
          </div>
          <div class="ipda-bar">
            <div class="ipda-marker" style="left:${clamped}%"></div>
          </div>
        </div>`;
    })
    .join('');

  // BSL & SSL Lists
  $('bsl-list').innerHTML = (ict.liquidityLadder?.bsl || [])
    .map((x) => `<li><span>${escapeHtml(x.label)}</span><strong class="mono text-green">${fmt(x.price, 2)}</strong></li>`)
    .join('') || '<li class="muted">ราคาอยู่จุดสูงสุดใหม่ (Price Discovery)</li>';

  $('ssl-list').innerHTML = (ict.liquidityLadder?.ssl || [])
    .map((x) => `<li><span>${escapeHtml(x.label)}</span><strong class="mono text-red">${fmt(x.price, 2)}</strong></li>`)
    .join('') || '<li class="muted">ราคาอยู่จุดต่ำสุดใหม่</li>';

  // Active FVGs
  const allBullFvgs = [...(ict.fvgs?.h4?.bullish || []), ...(ict.fvgs?.daily?.bullish || [])].slice(0, 3);
  const allBearFvgs = [...(ict.fvgs?.h4?.bearish || []), ...(ict.fvgs?.daily?.bearish || [])].slice(0, 3);
  const fvgCards = [
    ...allBullFvgs.map((f) => `<div class="fvg-card bull"><strong class="text-green">${f.tf} Bullish FVG (BISI)</strong><div class="mono">${fmt(f.bottom, 2)} – ${fmt(f.top, 2)}</div><span class="muted">CE: ${fmt(f.ce, 2)} ${f.mitigatedCE ? '(Tapped)' : '(Fresh)'}</span></div>`),
    ...allBearFvgs.map((f) => `<div class="fvg-card bear"><strong class="text-red">${f.tf} Bearish FVG (SIBI)</strong><div class="mono">${fmt(f.bottom, 2)} – ${fmt(f.top, 2)}</div><span class="muted">CE: ${fmt(f.ce, 2)} ${f.mitigatedCE ? '(Tapped)' : '(Fresh)'}</span></div>`)
  ];
  $('fvg-list').innerHTML = fvgCards.length ? fvgCards.join('') : '<p class="muted">ไม่พบ FVG ค้างบน 1D/4H ในระยะใกล้</p>';

  // SMT Cards
  const smtList = [ict.smt?.goldSilver, ict.smt?.goldDxy].filter(Boolean);
  $('smt-cards').innerHTML = smtList
    .map((s) => {
      const cls = s.signal === 'BULLISH_SMT' ? 'bull' : s.signal === 'BEARISH_SMT' ? 'bear' : '';
      const badgeCls = s.signal === 'BULLISH_SMT' ? 'bull' : s.signal === 'BEARISH_SMT' ? 'bear' : 'neutral';
      return `
        <div class="smt-card ${cls}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
            <strong>${escapeHtml(s.pair)}</strong>
            <span class="badge ${badgeCls}">${escapeHtml(s.signal)}</span>
          </div>
          <p>${escapeHtml(s.detailTh)}</p>
        </div>`;
    })
    .join('');

  // Macro Telemetry Grid
  const macroTiles = [
    { label: '10Y Real Yield (TIPS)', val: `${fmt(fred.realYield10y?.value, 2)}%`, sub: `5D: ${fmt(fred.realYield10y?.change5dBps, 1, true)} bps`, inv: true, chg: fred.realYield10y?.change5dBps },
    { label: 'US 10Y Yield', val: `${fmt(market.us10y?.price, 2)}%`, sub: `Intraday: ${fmt(market.us10y?.intradayChangeBps, 1, true)} bps`, inv: true, chg: market.us10y?.intradayChangeBps },
    { label: 'US Dollar (DXY)', val: fmt(market.dxy?.price, 2), sub: `1D: ${fmt(market.dxy?.change1dPct, 2, true)}%`, inv: true, chg: market.dxy?.change1dPct },
    { label: '10Y Breakeven Infl.', val: `${fmt(fred.breakeven10y?.value, 2)}%`, sub: `5D: ${fmt(fred.breakeven10y?.change5dBps, 1, true)} bps`, inv: false, chg: fred.breakeven10y?.change5dBps },
    { label: 'US 2Y / 10Y-2Y Curve', val: `${fmt(fred.nominal2y?.value, 2)}%`, sub: `Spread: ${fmt(fred.yieldCurve10y2y?.value, 2, true)}%`, inv: true, chg: fred.nominal2y?.change5dBps },
    { label: 'CBOE VIX', val: fmt(market.vix?.price, 2), sub: `1D: ${fmt(market.vix?.change1dPct, 2, true)}%`, inv: false, chg: market.vix?.change1dPct },
    { label: 'Silver (XAGUSD)', val: fmt(market.xagSpot, 2), sub: `GSR: ${fmt(market.goldSilverRatio, 2)}`, inv: false, chg: market.silver?.change1dPct },
    { label: 'USD/JPY', val: fmt(market.usdjpy?.price, 2), sub: `1D: ${fmt(market.usdjpy?.change1dPct, 2, true)}%`, inv: true, chg: market.usdjpy?.change1dPct },
    { label: 'GLD ETF / GDX-GLD', val: fmt(market.gld?.price, 2), sub: `Flow: ${market.gld?.flowProxy?.netFlowBias ?? '-'}`, inv: false, chg: market.gld?.change5dPct }
  ];
  $('macro-grid').innerHTML = macroTiles
    .map((t) => {
      const goldBull = t.chg == null ? null : t.inv ? t.chg < 0 : t.chg > 0;
      const colorCls = goldBull == null ? 'muted' : goldBull ? 'text-green' : 'text-red';
      return `
        <div class="macro-tile">
          <span class="muted">${t.label}</span>
          <strong class="mono">${t.val}</strong>
          <small class="mono ${colorCls}">${t.sub}</small>
        </div>`;
    })
    .join('');

  // COT Box
  if (cot?.reportDate) {
    const hist = cot.history12w || [];
    const maxNet = Math.max(...hist.map((h) => Math.abs(h.mmNet)), 1);
    const barsHtml = hist
      .map((h) => {
        const pct = Math.max(8, Math.round((Math.abs(h.mmNet) / maxNet) * 100));
        return `<div class="cot-bar" style="height:${pct}%" title="${h.date}: MM Net ${h.mmNet.toLocaleString()}"></div>`;
      })
      .join('');
    $('cot-box').innerHTML = `
      <div class="cot-stats">
        <div><span class="muted">MM Net (Funds)</span><strong class="mono">${(cot.managedMoney.net ?? 0).toLocaleString()}</strong><div class="muted">52W Idx: ${cot.managedMoney.cotIndex52w}%</div></div>
        <div><span class="muted">Commercials Net</span><strong class="mono">${(cot.commercials.net ?? 0).toLocaleString()}</strong><div class="muted">26W Idx: ${cot.commercials.cotIndex26w}%</div></div>
        <div><span class="muted">Open Interest</span><strong class="mono">${(cot.openInterest ?? 0).toLocaleString()}</strong><div class="muted">As of ${cot.reportDate}</div></div>
      </div>
      <div class="muted" style="margin-bottom:6px">${escapeHtml(cot.regimeTh)}</div>
      <div class="cot-bars" aria-label="12-Week Managed Money Net Trend">${barsHtml}</div>`;
  } else {
    $('cot-box').innerHTML = '<span class="muted">กำลังรอข้อมูล CFTC COT Report ล่าสุด</span>';
  }

  // Economic Calendar
  const erBadge = $('event-risk-badge');
  erBadge.textContent = calendar.eventRiskLevel || 'UNKNOWN';
  erBadge.className = `badge ${['EXTREME', 'HIGH'].includes(calendar.eventRiskLevel) ? 'bear' : calendar.eventRiskLevel === 'MODERATE' ? 'warn' : 'bull'}`;

  const calEvents = calendar.weekHighImpact || [];
  $('calendar-list').innerHTML = calEvents.length
    ? calEvents
        .map((e) => {
          const cls = `${e.impact === 'High' ? 'high' : 'med'} ${e.isPast ? 'past' : ''}`;
          return `
            <div class="cal-item ${cls}">
              <div style="display:flex;justify-content:space-between;gap:8px">
                <strong>${e.country} · ${escapeHtml(e.title)}</strong>
                <span class="badge ${e.impact === 'High' ? 'bear' : 'warn'}">${e.impact}</span>
              </div>
              <div class="muted mono" style="margin-top:3px">TH: ${e.timeTH} | Fcst: ${escapeHtml(e.forecast)} / Prev: ${escapeHtml(e.previous)}</div>
            </div>`;
        })
        .join('')
    : '<p class="muted">ไม่พบข่าว High/Medium Impact สัปดาห์นี้</p>';

  // News Feed
  const ntBadge = $('news-tone-badge');
  ntBadge.textContent = news.netTone || 'MIXED';
  ntBadge.className = `badge ${news.netTone === 'BULLISH' ? 'bull' : news.netTone === 'BEARISH' ? 'bear' : 'neutral'}`;
  $('news-list').innerHTML = (news.headlines || []).length
    ? news.headlines
        .map((h) => {
          const bCls = h.tone === 'BULLISH_GOLD' ? 'bull' : h.tone === 'BEARISH_GOLD' ? 'bear' : 'neutral';
          const bTxt = h.tone === 'BULLISH_GOLD' ? 'GOLD +' : h.tone === 'BEARISH_GOLD' ? 'GOLD -' : 'INFO';
          return `
            <div class="news-item">
              <div style="display:flex;justify-content:space-between;gap:6px;margin-bottom:4px">
                <span class="muted">${escapeHtml(h.source)}</span>
                <span class="badge ${bCls}">${bTxt}</span>
              </div>
              <a href="${escapeHtml(h.link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(h.title)}</a>
            </div>`;
        })
        .join('')
    : '<p class="muted">ยังไม่มีพาดหัวข่าวล่าสุด</p>';

  // ICT Session Schedule
  $('schedule-list').innerHTML = (schedule.checkpoints || [])
    .map((cp) => {
      const isCurr = cp.id === checkpoint.id;
      return `
        <div class="sched-item ${isCurr ? 'current' : ''}">
          <div class="sched-top">
            <span>${escapeHtml(cp.label)}</span>
            <span class="mono text-gold">${escapeHtml(cp.thTimeStr)}</span>
          </div>
          <div class="muted">${escapeHtml(cp.nyTimeStr)} — ${escapeHtml(cp.focusTh)}</div>
        </div>`;
    })
    .join('');

  // History & Accuracy Tracker
  const stats = history?.accuracyStats || data.accuracyStats;
  const pills = [];
  if (stats) {
    pills.push(`<span class="badge neutral">Logged: ${stats.totalLogged} Sessions</span>`);
    if (stats.gradedCount > 0) {
      const wrCls = stats.winRatePct >= 55 ? 'bull' : stats.winRatePct < 45 ? 'bear' : 'warn';
      pills.push(`<span class="badge ${wrCls}">Win Rate: ${stats.winRatePct}% (${stats.wins}W / ${stats.losses}L)</span>`);
    } else {
      pills.push(`<span class="badge warn">Accuracy: รอเก็บสถิติ ≥ 4 ชม. หลังรัน</span>`);
    }
  }
  $('accuracy-pills').innerHTML = pills.join('');

  const recs = history?.records || [];
  $('history-tbody').innerHTML = recs.slice(0, 30)
    .map((r) => {
      const bCls = r.bias.includes('BULL') ? 'bull' : r.bias.includes('BEAR') ? 'bear' : 'warn';
      const oCls = r.outcome === 'WIN' ? 'bull' : r.outcome === 'LOSS' ? 'bear' : 'neutral';
      return `
        <tr>
          <td class="mono">${escapeHtml(r.timeTH)}</td>
          <td><strong>${escapeHtml(r.checkpointId)}</strong></td>
          <td class="mono right">${fmt(r.spotPrice, 2)}</td>
          <td class="mono right">${fmt(r.totalScore, 1, true)}</td>
          <td><span class="badge ${bCls}">${escapeHtml(r.bias)}</span></td>
          <td class="mono" style="font-size:0.72rem">${escapeHtml(r.smtSilver)} / ${escapeHtml(r.smtDxy)}</td>
          <td class="mono right">${fmt(r.dxy, 2)} / ${fmt(r.us10y, 2)}%</td>
          <td class="mono right ${r.deltaPts > 0 ? 'text-green' : r.deltaPts < 0 ? 'text-red' : 'muted'}">${r.deltaPts != null ? fmt(r.deltaPts, 2, true) : '-'}</td>
          <td><span class="badge ${oCls}">${escapeHtml(r.outcome)}</span></td>
        </tr>`;
    })
    .join('') || '<tr><td colspan="9" class="muted">ยังไม่มีประวัติย้อนหลัง</td></tr>';
}

async function refreshLiveSpotPrice() {
  const btn = $('refresh-spot-btn');
  btn.textContent = '⏳ Fetching...';
  try {
    const res = await fetch('https://api.gold-api.com/price/XAU');
    if (res.ok) {
      const d = await res.json();
      if (d?.price) {
        $('spot-price').textContent = fmt(d.price, 2);
        btn.textContent = '✓ Live Updated';
        setTimeout(() => (btn.textContent = '↻ Live Spot'), 2500);
        return;
      }
    }
  } catch {
    // ignore CORS/network fallback
  }
  btn.textContent = '↻ Live Spot';
}

async function init() {
  try {
    const [latestRes, historyRes] = await Promise.all([
      fetch(`./data/latest.json?t=${Date.now()}`),
      fetch(`./data/history.json?t=${Date.now()}`).catch(() => null)
    ]);
    if (!latestRes.ok) throw new Error(`Cannot load latest.json (${latestRes.status})`);
    const latest = await latestRes.json();
    const history = historyRes && historyRes.ok ? await historyRes.json() : { records: [] };

    renderDashboard(latest, history);
    updateClocksAndCountdown(latest.schedule);
    setInterval(() => updateClocksAndCountdown(latest.schedule), 1000);
  } catch (err) {
    $('dashboard-root').innerHTML = `
      <div class="card">
        <h2>ยังไม่มีไฟล์ข้อมูล Snapshot</h2>
        <p class="muted">รันคำสั่ง <code>npm run update</code> เพื่อดึงข้อมูลจริงชุดแรกก่อนเปิด Dashboard (${escapeHtml(err.message)})</p>
      </div>`;
  }

  $('refresh-spot-btn')?.addEventListener('click', refreshLiveSpotPrice);
}

init();
