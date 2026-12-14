import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildTodayScheduleTH,
  findDueUnsentCheckpoint,
  getActiveKillzone,
  inferCurrentCheckpoint,
  isMarketOpen
} from './timezone.mjs';
import { fetchAllMarketData, round } from './fetchers/market.mjs';
import { fetchAllFredData } from './fetchers/fred.mjs';
import { fetchGoldCot } from './fetchers/cot.mjs';
import { fetchEconomicCalendar } from './fetchers/calendar.mjs';
import { fetchGoldNews } from './fetchers/news.mjs';
import { analyzeIctStructure, analyzeNasdaqIctStructure } from './engine/ict.mjs';
import {
  buildCrossAssetImpactMatrix,
  computeBiasModel,
  computeNasdaqBiasModel
} from './engine/biasModel.mjs';
import { buildDeterministicNarrative, enhanceNarrativeWithGemini } from './engine/narrative.mjs';
import { sendDiscordNotification } from './notify/discord.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'docs', 'data');
const LATEST_PATH = path.join(DATA_DIR, 'latest.json');
const HISTORY_PATH = path.join(DATA_DIR, 'history.json');

function loadLocalEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function parseArgs(argv) {
  const opts = {
    force: false,
    notify: false,
    dryRun: false,
    session: null
  };
  for (const arg of argv) {
    if (arg === '--force') opts.force = true;
    else if (arg === '--notify') opts.notify = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg.startsWith('--session=')) opts.session = arg.split('=')[1];
  }
  return opts;
}

function gradeOutcome(bias, score, entryPrice, exitPrice, flatThreshold) {
  if (entryPrice == null || exitPrice == null) return { outcome: 'PENDING', delta: null };
  const delta = round(exitPrice - entryPrice, 2);
  if (bias === 'NEUTRAL') {
    const movePct = Math.abs(delta / entryPrice) * 100;
    return { outcome: movePct <= 0.45 ? 'WIN' : 'SKIP_NEUTRAL', delta };
  }
  const predictedUp = score > 0;
  if (Math.abs(delta) < flatThreshold) return { outcome: 'FLAT', delta };
  if ((predictedUp && delta > 0) || (!predictedUp && delta < 0)) return { outcome: 'WIN', delta };
  return { outcome: 'LOSS', delta };
}

function updateAndGradeHistory(history, currentSnapshot, shouldRecordCheckpoint, markSentKey) {
  const nowMs = Date.parse(currentSnapshot.generatedAt);
  const currentSpot = currentSnapshot.ict.spotPrice;
  const currentNq = currentSnapshot.nqIct.spotPrice;
  const records = Array.isArray(history?.records) ? [...history.records] : [];
  const sentSet = new Set(Array.isArray(history?.sentCheckpointKeys) ? history.sentCheckpointKeys : []);
  if (markSentKey) sentSet.add(markSentKey);

  // Grade past ungraded session calls once >= 3.5 hours have elapsed
  for (const rec of records) {
    if (rec.outcome !== 'PENDING') continue;
    const ageHours = (nowMs - Date.parse(rec.generatedAt)) / 3600000;
    if (ageHours < 3.5) continue;

    const xauGrade = gradeOutcome(rec.bias, rec.totalScore, rec.spotPrice, currentSpot, 1.5);
    rec.exitSpotPrice = currentSpot;
    rec.deltaPts = xauGrade.delta;
    rec.outcome = xauGrade.outcome;
    rec.gradedAt = currentSnapshot.generatedAt;

    if (rec.nqPrice != null && currentNq != null && rec.nqBias) {
      const nqGrade = gradeOutcome(rec.nqBias, rec.nqScore, rec.nqPrice, currentNq, 15);
      rec.exitNqPrice = currentNq;
      rec.nqDeltaPts = nqGrade.delta;
      rec.nqOutcome = nqGrade.outcome;
    }
  }

  if (shouldRecordCheckpoint) {
    const entryKey = currentSnapshot.checkpointKey;
    const newEntry = {
      key: entryKey,
      generatedAt: currentSnapshot.generatedAt,
      timeTH: currentSnapshot.schedule.nowTH,
      timeNY: currentSnapshot.schedule.nowNY,
      checkpointId: currentSnapshot.checkpoint.id,
      checkpointLabel: currentSnapshot.checkpoint.label,
      spotPrice: currentSpot,
      totalScore: currentSnapshot.bias.totalScore,
      htfScore: currentSnapshot.bias.htfScore,
      sessionScore: currentSnapshot.bias.sessionScore,
      bias: currentSnapshot.bias.bias,
      conviction: currentSnapshot.bias.conviction,
      nqPrice: currentNq,
      nqScore: currentSnapshot.nqBias.totalScore,
      nqBias: currentSnapshot.nqBias.bias,
      regime: currentSnapshot.crossAsset.regimeId,
      seekAndDestroy: currentSnapshot.bias.seekAndDestroyActive,
      primaryDOL: currentSnapshot.bias.primaryDOL,
      invalidation: currentSnapshot.bias.invalidationLevel,
      dxy: currentSnapshot.market.dxy?.price ?? null,
      us10y: currentSnapshot.market.us10y?.price ?? null,
      realYield10y: currentSnapshot.fred.realYield10y?.value ?? null,
      smtSilver: currentSnapshot.ict.smt.goldSilver.signal,
      smtDxy: currentSnapshot.ict.smt.goldDxy.signal,
      smtNqEs: currentSnapshot.nqIct.smt.nqEs.signal,
      notifiedDiscord: currentSnapshot.notifiedDiscord,
      outcome: 'PENDING',
      exitSpotPrice: null,
      deltaPts: null,
      nqOutcome: 'PENDING',
      exitNqPrice: null,
      nqDeltaPts: null,
      gradedAt: null
    };

    const existingIdx = records.findIndex((r) => r.key === entryKey);
    if (existingIdx >= 0) {
      records[existingIdx] = {
        ...records[existingIdx],
        ...newEntry,
        outcome: records[existingIdx].outcome,
        nqOutcome: records[existingIdx].nqOutcome || 'PENDING'
      };
    } else {
      records.unshift(newEntry);
    }
  }

  const trimmed = records.slice(0, 140);
  const graded = trimmed.filter((r) => r.outcome === 'WIN' || r.outcome === 'LOSS');
  const wins = graded.filter((r) => r.outcome === 'WIN').length;

  const nqGraded = trimmed.filter((r) => r.nqOutcome === 'WIN' || r.nqOutcome === 'LOSS');
  const nqWins = nqGraded.filter((r) => r.nqOutcome === 'WIN').length;

  const bySession = {};
  for (const r of graded) {
    if (!bySession[r.checkpointId]) bySession[r.checkpointId] = { wins: 0, total: 0 };
    bySession[r.checkpointId].total++;
    if (r.outcome === 'WIN') bySession[r.checkpointId].wins++;
  }
  for (const k of Object.keys(bySession)) {
    bySession[k].winRatePct = round((bySession[k].wins / bySession[k].total) * 100, 1);
  }

  const accuracyStats = {
    totalLogged: trimmed.length,
    gradedCount: graded.length,
    wins,
    losses: graded.length - wins,
    winRatePct: graded.length > 0 ? round((wins / graded.length) * 100, 1) : null,
    nqGradedCount: nqGraded.length,
    nqWins,
    nqWinRatePct: nqGraded.length > 0 ? round((nqWins / nqGraded.length) * 100, 1) : null,
    bySession
  };

  // Keep last 90 sent keys so file stays compact
  const sentCheckpointKeys = Array.from(sentSet).slice(-90);

  return {
    updatedAt: currentSnapshot.generatedAt,
    sentCheckpointKeys,
    accuracyStats,
    records: trimmed
  };
}

async function main() {
  loadLocalEnv();
  const opts = parseArgs(process.argv.slice(2));
  const now = new Date();
  const existingLatest = readJsonSafe(LATEST_PATH, null);
  const existingHistory = readJsonSafe(HISTORY_PATH, { records: [], sentCheckpointKeys: [] });

  // Migrate legacy notified checkpoint key if sentCheckpointKeys wasn't populated yet
  const sentKeys = new Set(existingHistory.sentCheckpointKeys || []);
  if (existingLatest?.notifiedDiscord && existingLatest?.checkpointKey) {
    sentKeys.add(existingLatest.checkpointKey);
  }

  const marketOpen = isMarketOpen(now);
  const dueCheckpoint = findDueUnsentCheckpoint(now, Array.from(sentKeys));

  // Only skip completely on weekend market-closed scheduled ticks (never skip weekdays!)
  if (!opts.force && !opts.session && !marketOpen && !dueCheckpoint) {
    console.log(`[run] Market closed (weekend) and no due checkpoint. Skipping cleanly.`);
    return;
  }

  // Decide which checkpoint label & whether Discord webhook should fire this run
  const checkpoint = opts.session
    ? inferCurrentCheckpoint(now, opts.session)
    : dueCheckpoint
      ? dueCheckpoint.cp
      : inferCurrentCheckpoint(now);

  const schedule = buildTodayScheduleTH(now, Array.from(sentKeys));
  const checkpointKey = dueCheckpoint
    ? dueCheckpoint.key
    : `${schedule.tradingDayKey}_${checkpoint.id}`;

  const shouldSendDiscord = Boolean(
    opts.notify && (opts.force || Boolean(opts.session) || Boolean(dueCheckpoint))
  );

  console.log(
    `[run] Updating XAUUSD + NASDAQ ICT Desk | Mode: ${opts.force ? 'FORCED' : dueCheckpoint ? `CHECKPOINT_DUE (${dueCheckpoint.key}, lag ${Math.round(dueCheckpoint.elapsedMins)}m)` : 'LIVE_WEB_REFRESH'} | Discord: ${shouldSendDiscord}`
  );

  const [market, fred, cot, calendar, news] = await Promise.all([
    fetchAllMarketData(),
    fetchAllFredData(existingLatest?.fred || null),
    fetchGoldCot(existingLatest?.cot || null),
    fetchEconomicCalendar(now, existingLatest?.calendar || null),
    fetchGoldNews()
  ]);

  const ict = analyzeIctStructure(market);
  const nqIct = analyzeNasdaqIctStructure(market);
  const bias = computeBiasModel({ market, fred, cot, calendar, news, ict, now });
  const nqBias = computeNasdaqBiasModel({ market, fred, calendar, news, nqIct, now });
  const crossAsset = buildCrossAssetImpactMatrix({
    market,
    fred,
    cot,
    calendar,
    news,
    ict,
    nqIct,
    xauBias: bias,
    nqBias
  });
  const activeKillzone = getActiveKillzone(now);

  const deterministicNarrative = buildDeterministicNarrative({
    checkpoint,
    biasModel: bias,
    nqBiasModel: nqBias,
    ict,
    nqIct,
    crossAsset,
    calendar
  });

  const xauOffset = market.quotes.efpSpread ?? 0;
  const sparkline15m = (market.series.gold15m || []).slice(-64).map((c) => ({
    t: c.time,
    o: round(c.open - xauOffset, 2),
    h: round(c.high - xauOffset, 2),
    l: round(c.low - xauOffset, 2),
    c: round(c.close - xauOffset, 2)
  }));

  const nqSparkline15m = (market.series.nq15m || []).slice(-64).map((c) => ({
    t: c.time,
    o: round(c.open, 2),
    h: round(c.high, 2),
    l: round(c.low, 2),
    c: round(c.close, 2)
  }));

  const snapshot = {
    version: '2.0.0',
    generatedAt: now.toISOString(),
    updateType: shouldSendDiscord ? 'SESSION_CHECKPOINT' : 'LIVE_REFRESH',
    checkpointKey,
    checkpoint,
    activeKillzone,
    schedule,
    market: market.quotes,
    fred,
    cot,
    calendar,
    news,
    ict,
    nqIct,
    bias,
    nqBias,
    crossAsset,
    narrative: deterministicNarrative,
    sparkline15m,
    nqSparkline15m,
    accuracyStats: null,
    notifiedDiscord: false
  };

  snapshot.narrative = await enhanceNarrativeWithGemini(deterministicNarrative, snapshot);

  let sentSuccessfully = false;
  if (shouldSendDiscord) {
    try {
      const notifRes = await sendDiscordNotification(snapshot, {
        webhookUrl: process.env.DISCORD_WEBHOOK_URL,
        dashboardUrl: process.env.DASHBOARD_URL || '',
        dryRun: opts.dryRun
      });
      sentSuccessfully = Boolean(notifRes.sent);
      snapshot.notifiedDiscord = sentSuccessfully;
    } catch (err) {
      console.error(`[discord] Error sending webhook: ${err.message}`);
    }
  }

  const shouldRecordCheckpoint = Boolean(opts.force || Boolean(opts.session) || Boolean(dueCheckpoint) || existingHistory.records.length === 0);
  const updatedHistory = updateAndGradeHistory(
    existingHistory,
    snapshot,
    shouldRecordCheckpoint,
    sentSuccessfully ? checkpointKey : null
  );
  snapshot.accuracyStats = updatedHistory.accuracyStats;
  // Refresh schedule sentToday badges with newly sent key
  snapshot.schedule = buildTodayScheduleTH(now, updatedHistory.sentCheckpointKeys);

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(LATEST_PATH, JSON.stringify(snapshot, null, 2), 'utf8');
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(updatedHistory, null, 2), 'utf8');

  console.log(
    `[run] DONE! XAUUSD: ${ict.spotPrice} (${bias.bias} ${bias.totalScore}) | NASDAQ NQ: ${nqIct.spotPrice} (${nqBias.bias} ${nqBias.totalScore}) | Regime: ${crossAsset.regimeId} | DiscordSent: ${sentSuccessfully}`
  );
}

main().catch((err) => {
  console.error('[run] Fatal error:', err);
  process.exit(1);
});
