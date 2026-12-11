function fmtNum(v, dp = 2, prefix = '') {
  if (v == null || Number.isNaN(v)) return '-';
  const sign = prefix === '+' && v > 0 ? '+' : '';
  return `${sign}${Number(v).toFixed(dp)}`;
}

function makeScoreBar(score, maxScore) {
  const ratio = Math.max(-1, Math.min(1, score / maxScore));
  const filled = Math.round(Math.abs(ratio) * 5);
  const block = ratio >= 0 ? '🟩' : '🟥';
  const empty = '⬜';
  return `${block.repeat(filled)}${empty.repeat(5 - filled)}`;
}

function biasEmoji(bias, seekAndDestroy) {
  if (seekAndDestroy) return '⚠️';
  if (bias === 'STRONG_BULLISH') return '🟢';
  if (bias === 'BULLISH') return '🟩';
  if (bias === 'STRONG_BEARISH') return '🔴';
  if (bias === 'BEARISH') return '🟥';
  return '🟡';
}

export function buildDiscordPayload(snapshot, dashboardUrl = '') {
  const { checkpoint, schedule, ict, bias, market, fred, cot, calendar, narrative, accuracyStats } = snapshot;
  const emoji = biasEmoji(bias.bias, bias.seekAndDestroyActive);
  const p = bias.pillarTotals;

  const smtText = [
    `• **XAU/XAG:** \`${ict.smt.goldSilver.signal}\``,
    `• **XAU/DXY:** \`${ict.smt.goldDxy.signal}\``,
    `• **GSR:** \`${market.goldSilverRatio ?? '-'}\` | **GDX-GLD 5D:** \`${fmtNum(market.gdxGldSpread5d, 2, '+')}%\``
  ].join('\n');

  const macroText = [
    `• **DXY:** \`${fmtNum(market.dxy?.price, 2)}\` (${fmtNum(market.dxy?.change1dPct, 2, '+')}%)`,
    `• **US10Y:** \`${fmtNum(market.us10y?.price, 2)}%\` (${fmtNum(market.us10y?.intradayChangeBps, 1, '+')} bps)`,
    `• **10Y Real Yield (TIPS):** \`${fmtNum(fred.realYield10y?.value, 2)}%\` (5D: ${fmtNum(fred.realYield10y?.change5dBps, 1, '+')} bps)`,
    `• **VIX:** \`${fmtNum(market.vix?.price, 2)}\` | **COT MM 52W:** \`${cot?.managedMoney?.cotIndex52w ?? '-'}%\``
  ].join('\n');

  const keyLevelsText = [
    `• **Spot XAUUSD:** \`${fmtNum(ict.spotPrice, 2)}\` (GC=F: \`${fmtNum(market.goldFutures, 2)}\` | EFP: \`${fmtNum(market.efpSpread, 2, '+')}\`)`,
    `• **NY Midnight Open:** \`${fmtNum(ict.keyLevels.midnightOpen, 2)}\` | **8:30 Open:** \`${fmtNum(ict.keyLevels.ny830Open, 2)}\``,
    `• **PDH / PDL:** \`${fmtNum(ict.keyLevels.pdh, 2)}\` / \`${fmtNum(ict.keyLevels.pdl, 2)}\` (EQ: \`${fmtNum(ict.keyLevels.pdeq, 2)}\`)`,
    `• **Asian Range:** \`${fmtNum(ict.sessions.asian?.low, 2)}\` – \`${fmtNum(ict.sessions.asian?.high, 2)}\`${ict.sessions.asian ? ` (${ict.sessions.asian.range} pts)` : ''}`,
    `• **London Range:** \`${fmtNum(ict.sessions.london?.low, 2)}\` – \`${fmtNum(ict.sessions.london?.high, 2)}\``,
    `• **IPDA 20D:** \`${ict.ipda?.d20?.positionPct ?? '-'}%\` (${ict.ipda?.d20?.zone ?? '-'})`
  ].join('\n');

  const fvgTopBull = ict.fvgs.h4.bullish[0] || ict.fvgs.daily.bullish[0];
  const fvgTopBear = ict.fvgs.h4.bearish[0] || ict.fvgs.daily.bearish[0];

  const dolText = [
    `• **Primary DOL:** \`${bias.primaryDOL?.price}\` (${bias.primaryDOL?.label})`,
    bias.secondaryDOL ? `• **Secondary DOL:** \`${bias.secondaryDOL.price}\` (${bias.secondaryDOL.label})` : null,
    `• **Invalidation:** \`${bias.invalidationLevel?.price}\` (${bias.invalidationLevel?.label})`,
    fvgTopBull ? `• **Nearest Bull FVG (${fvgTopBull.tf}):** \`${fvgTopBull.bottom} – ${fvgTopBull.top}\`` : null,
    fvgTopBear ? `• **Nearest Bear FVG (${fvgTopBear.tf}):** \`${fvgTopBear.bottom} – ${fvgTopBear.top}\`` : null
  ].filter(Boolean).join('\n');

  const pillarLines = [
    `${makeScoreBar(p.macro, 30)} **Macro/Yields:** \`${fmtNum(p.macro, 1, '+')}/30\``,
    `${makeScoreBar(p.ict, 30)} **ICT Structure:** \`${fmtNum(p.ict, 1, '+')}/30\``,
    `${makeScoreBar(p.intermarket, 15)} **SMT/Intermkt:** \`${fmtNum(p.intermarket, 1, '+')}/15\``,
    `${makeScoreBar(p.positioning, 15)} **COT/ETF Flow:** \`${fmtNum(p.positioning, 1, '+')}/15\``,
    `${makeScoreBar(p.riskRegime, 10)} **Risk/Season:** \`${fmtNum(p.riskRegime, 1, '+')}/10\``
  ].join('\n');

  const upcomingNewsLines = (calendar.upcomingUsdRed24h || []).slice(0, 4).map(
    (e) => `🔴 \`${e.timeTH.slice(11)} น.\` **${e.title}** (Fcst: ${e.forecast} / Prev: ${e.previous})`
  );
  const calendarField = [
    `**Status:** \`${calendar.eventRiskLevel}\``,
    calendar.eventRiskReasonTh,
    ...upcomingNewsLines
  ].join('\n').slice(0, 1020);

  const playbookField = (narrative.aiBriefTh || [
    narrative.headlineTh,
    narrative.executionPlanTh,
    narrative.invalidationTh
  ].join('\n\n')).slice(0, 1020);

  const accuracyText = accuracyStats?.gradedCount > 0
    ? ` | Accuracy: ${accuracyStats.winRatePct}% (${accuracyStats.wins}/${accuracyStats.gradedCount})`
    : '';

  const embed = {
    title: `${emoji} XAUUSD ICT BIAS — ${checkpoint.label}`,
    url: dashboardUrl || undefined,
    description: `**${bias.biasTh}**\nComposite Score: **\`${fmtNum(bias.totalScore, 1, '+')}/100\`** | HTF: \`${fmtNum(bias.htfScore, 1, '+')}\` | Session: \`${fmtNum(bias.sessionScore, 1, '+')}\` | Conviction: **\`${bias.conviction}\`**`,
    color: bias.seekAndDestroyActive ? 0xf59e0b : bias.discordColor,
    fields: [
      { name: '📊 5-Pillar Quant + ICT Breakdown', value: pillarLines, inline: false },
      { name: '🎯 ICT Key Levels (Spot Calibrated)', value: keyLevelsText, inline: false },
      { name: '🧲 Draw on Liquidity & FVGs', value: dolText, inline: true },
      { name: '⚡ Macro & SMT Pulse', value: `${macroText}\n${smtText}`, inline: true },
      { name: '🚨 Economic Calendar & Seek-and-Destroy Gate', value: calendarField, inline: false },
      { name: '🧭 แผนเทรด ICT ประจำ Session', value: playbookField, inline: false }
    ],
    footer: {
      text: `TH: ${schedule.nowTH} | NY: ${schedule.nowNY} (${schedule.nyOffsetLabel})${accuracyText}`
    },
    timestamp: snapshot.generatedAt
  };

  if (dashboardUrl) {
    embed.fields.push({
      name: '🌐 Full Interactive Dashboard',
      value: `[เปิดดูกราฟ ตัวเลขครบทุกมิติ และประวัติย้อนหลัง](${dashboardUrl})`,
      inline: false
    });
  }

  return {
    username: 'XAUUSD ICT Quant Desk',
    embeds: [embed]
  };
}

export async function sendDiscordNotification(snapshot, { webhookUrl, dashboardUrl = '', dryRun = false } = {}) {
  const payload = buildDiscordPayload(snapshot, dashboardUrl);

  if (dryRun) {
    console.log('\n--- [DRY RUN] DISCORD WEBHOOK PAYLOAD ---');
    console.log(JSON.stringify(payload, null, 2));
    console.log('--- END DRY RUN ---\n');
    return { sent: false, dryRun: true };
  }

  if (!webhookUrl) {
    console.log('[discord] DISCORD_WEBHOOK_URL not set — skipping Discord push.');
    return { sent: false, reason: 'missing_webhook' };
  }

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12000)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Discord Webhook failed (${res.status}): ${errText}`);
  }

  console.log('[discord] Notification sent successfully.');
  return { sent: true };
}
