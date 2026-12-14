function fmtNum(v, dp = 2, prefix = '') {
  if (v == null || Number.isNaN(Number(v))) return '-';
  const sign = prefix === '+' && Number(v) > 0 ? '+' : '';
  return `${sign}${Number(v).toFixed(dp)}`;
}

function biasTag(bias, seekAndDestroy) {
  if (seekAndDestroy) return '⚠️';
  if (bias === 'STRONG_BULLISH') return '🟢';
  if (bias === 'BULLISH') return '🟩';
  if (bias === 'STRONG_BEARISH') return '🔴';
  if (bias === 'BEARISH') return '🟥';
  return '🟡';
}

function impactIcon(impact) {
  if (impact === 'POSITIVE') return '🟢 ผลดี';
  if (impact === 'NEGATIVE') return '🔴 ผลเสีย';
  return '⚪ กลาง';
}

export function buildDiscordPayload(snapshot, dashboardUrl = '') {
  const { checkpoint, schedule, ict, nqIct, bias, nqBias, crossAsset, market, fred, calendar, narrative, accuracyStats } = snapshot;

  const baseUrl = (dashboardUrl || '').replace(/\/+$/, '');
  const summaryUrl = baseUrl ? `${baseUrl}/#summary` : '';
  const newsUrl = baseUrl ? `${baseUrl}/#news` : '';
  const ictUrl = baseUrl ? `${baseUrl}/#ict` : '';

  const xauText = [
    `• **Spot:** \`${fmtNum(ict.spotPrice, 2)}\` (GC: \`${fmtNum(market.goldFutures, 2)}\` | EFP: \`${fmtNum(market.efpSpread, 2, '+')}\`)`,
    `• **Bias:** ${biasTag(bias.bias, bias.seekAndDestroyActive)} **\`${bias.bias}\`** (\`${fmtNum(bias.totalScore, 1, '+')}/100\`)`,
    `• **HTF / Session:** \`${fmtNum(bias.htfScore, 1, '+')}\` / \`${fmtNum(bias.sessionScore, 1, '+')}\``,
    `• **Midnight / PDH–PDL:** \`${fmtNum(ict.keyLevels.midnightOpen, 2)}\` | \`${fmtNum(ict.keyLevels.pdh, 2)}\` / \`${fmtNum(ict.keyLevels.pdl, 2)}\``,
    `• **Asian H–L:** \`${fmtNum(ict.sessions.asian?.high, 2)}\` – \`${fmtNum(ict.sessions.asian?.low, 2)}\``,
    `• **DOL:** \`${fmtNum(bias.primaryDOL?.price, 2)}\` (${bias.primaryDOL?.label})`,
    `• **Invalidation:** \`${fmtNum(bias.invalidationLevel?.price, 2)}\``,
    `• **SMT:** XAU/XAG \`${ict.smt.goldSilver.signal}\` | XAU/DXY \`${ict.smt.goldDxy.signal}\``
  ].join('\n');

  const nqText = [
    `• **NQ Futures:** \`${fmtNum(nqIct.spotPrice, 2)}\` (NDX: \`${fmtNum(market.ndxCash, 2)}\`)`,
    `• **Bias:** ${biasTag(nqBias.bias, nqBias.seekAndDestroyActive)} **\`${nqBias.bias}\`** (\`${fmtNum(nqBias.totalScore, 1, '+')}/100\`)`,
    `• **HTF / Session:** \`${fmtNum(nqBias.htfScore, 1, '+')}\` / \`${fmtNum(nqBias.sessionScore, 1, '+')}\``,
    `• **Midnight / 9:30:** \`${fmtNum(nqIct.keyLevels.midnightOpen, 2)}\` | \`${fmtNum(nqIct.keyLevels.ny930Open, 2)}\``,
    `• **PDH / PDL:** \`${fmtNum(nqIct.keyLevels.pdh, 2)}\` / \`${fmtNum(nqIct.keyLevels.pdl, 2)}\``,
    `• **DOL:** \`${fmtNum(nqBias.primaryDOL?.price, 2)}\` (${nqBias.primaryDOL?.label})`,
    `• **Invalidation:** \`${fmtNum(nqBias.invalidationLevel?.price, 2)}\``,
    `• **SMT:** NQ/ES \`${nqIct.smt.nqEs.signal}\` | NQ/YM \`${nqIct.smt.nqYm.signal}\``
  ].join('\n');

  const impactLines = (crossAsset?.rows || [])
    .slice(0, 5)
    .map((r) => `• **${r.factor}** (\`${r.value}\`)\n  ↳ XAU: ${impactIcon(r.xauImpact)} | NQ: ${impactIcon(r.nqImpact)}`)
    .join('\n');

  const upcomingNewsLines = (calendar.upcomingUsdRed24h || [])
    .slice(0, 4)
    .map((e) => `🔴 \`${e.timeTH.slice(11)} น.\` **${e.title}** (Fcst: ${e.forecast} / Prev: ${e.previous})`);

  const calendarField = [
    `**Event Risk:** \`${calendar.eventRiskLevel}\` — ${calendar.eventRiskReasonTh}`,
    ...upcomingNewsLines
  ].join('\n').slice(0, 1020);

  const planField = (narrative.aiBriefTh || [
    `🟡 **XAUUSD:** ${narrative.executionPlanTh}`,
    `🔵 **NASDAQ:** ${narrative.nqExecutionPlanTh}`
  ].join('\n\n')).slice(0, 1020);

  const embedColor = (bias.seekAndDestroyActive || nqBias.seekAndDestroyActive)
    ? 0xf59e0b
    : bias.totalScore >= 10 && nqBias.totalScore >= 10
      ? 0x10b981
      : bias.totalScore <= -10 && nqBias.totalScore <= -10
        ? 0xef4444
        : 0xe6b84c;

  const accuracyText = accuracyStats?.gradedCount > 0
    ? ` | XAU WinRate: ${accuracyStats.winRatePct}%`
    : '';

  const embed = {
    title: `⚡ ICT QUANT BRIEF — ${checkpoint.label}`,
    url: summaryUrl || undefined,
    description: `**${crossAsset.regimeTitleTh}**\n${crossAsset.regimeDescTh}\n\n📊 **Macro Core:** DXY \`${fmtNum(market.dxy?.price, 2)}\` | US10Y \`${fmtNum(market.us10y?.price, 2)}%\` | 10Y Real \`${fmtNum(fred.realYield10y?.value, 2)}%\` | VIX \`${fmtNum(market.vix?.price, 2)}\``,
    color: embedColor,
    fields: [
      { name: '🟡 XAUUSD (Gold Spot)', value: xauText, inline: true },
      { name: '🔵 NASDAQ (NQ / US100)', value: nqText, inline: true },
      { name: '⚖️ ผลดี–ผลเสียเทียบกัน (XAUUSD vs NASDAQ)', value: impactLines.slice(0, 1020), inline: false },
      { name: '🚨 ปฏิทินข่าวแดง & Seek-and-Destroy', value: calendarField, inline: false },
      { name: '🧭 แผนเทรด ICT ประจำ Session', value: planField, inline: false }
    ],
    footer: {
      text: `TH: ${schedule.nowTH} | NY: ${schedule.nowNY} (${schedule.nyOffsetLabel})${accuracyText}`
    },
    timestamp: snapshot.generatedAt
  };

  if (baseUrl) {
    embed.fields.push({
      name: '🌐 เปิดดูเว็บ Dashboard (แยกหน้าชัดเจน)',
      value: `[📊 หน้าสรุปตัวเลข & Bias](${summaryUrl})  •  [📰 หน้าข่าวละเอียด & ปฏิทิน](${newsUrl})  •  [🎯 แผนที่ ICT & SMT](${ictUrl})`,
      inline: false
    });
  }

  return {
    username: 'ICT Quant Desk (XAU × NQ)',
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
    signal: AbortSignal.timeout(15000)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Discord Webhook failed (${res.status}): ${errText}`);
  }

  console.log('[discord] Dual-Asset Notification sent successfully.');
  return { sent: true };
}
