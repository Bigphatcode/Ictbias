import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildTodayScheduleTH,
  getActiveKillzone,
  inferCurrentCheckpoint,
  matchScheduledCheckpoint
} from './timezone.mjs';
import { fetchAllMarketData, round } from './fetchers/market.mjs';
import { fetchAllFredData } from './fetchers/fred.mjs';
import { fetchGoldCot } from './fetchers/cot.mjs';
import { fetchEconomicCalendar } from './fetchers/calendar.mjs';
import { fetchGoldNews } from './fetchers/news.mjs';
import { analyzeIctStructure } from './engine/ict.mjs';
import { computeBiasModel } from './engine/biasModel.mjs';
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

/**
 * Grade past ungraded directional bias entries once >= 3.5 hours have passed.
 * Tracks real rolling accuracy overall and per ICT session!
 */
function updateAndGradeHistory(history, currentSnapshot) {
  const nowMs = Date.parse(currentSnapshot.generatedAt);
  const currentSpot = currentSnapshot.ict.spotPrice;
  const records = Array.isArray(history?.records) ? [...history.records] : [];

  for (const rec of records) {
    if (rec.outcome !== 'PENDING') continue;
    const ageHours = (nowMs - Date.parse(rec.generatedAt)) / 3600000;
    if (ageHours < 3.5 || rec.spotPrice == null || currentSpot == null) continue;

    const delta = round(currentSpot - rec.spotPrice, 2);
    rec.exitSpotPrice = currentSpot;
    rec.deltaPts = delta;
    rec.gradedAt = currentSnapshot.generatedAt;

    if (rec.bias === 'NEUTRAL') {
      // Neutral is considered accurate if price stayed within ±0.45% chop band
      const movePct = Math.abs(delta / rec.spotPrice) * 100;
      rec.outcome = movePct <= 0.45 ? 'WIN' : 'SKIP_NEUTRAL';
    } else {
      const predictedUp = rec.totalScore > 0;
      if (Math.abs(delta) < 1.5) {
        rec.outcome = 'FLAT';
      } else if ((predictedUp && delta > 0) || (!predictedUp && delta < 0)) {
        rec.outcome = 'WIN';
      } else {
        rec.outcome = 'LOSS';
      }
    }
  }

  // Upsert current checkpoint entry (keyed by NY date + checkpoint ID)
  const entryKey = `${currentSnapshot.schedule.dateKeyNY}_${currentSnapshot.checkpoint.id}`;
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
    seekAndDestroy: currentSnapshot.bias.seekAndDestroyActive,
    primaryDOL: currentSnapshot.bias.primaryDOL,
    invalidation: currentSnapshot.bias.invalidationLevel,
    dxy: currentSnapshot.market.dxy?.price ?? null,
    us10y: currentSnapshot.market.us10y?.price ?? null,
    realYield10y: currentSnapshot.fred.realYield10y?.value ?? null,
    smtSilver: currentSnapshot.ict.smt.goldSilver.signal,
    smtDxy: currentSnapshot.ict.smt.goldDxy.signal,
    outcome: 'PENDING',
    exitSpotPrice: null,
    deltaPts: null,
    gradedAt: null
  };

  const existingIdx = records.findIndex((r) => r.key === entryKey);
  if (existingIdx >= 0) {
    records[existingIdx] = { ...records[existingIdx], ...newEntry, outcome: records[existingIdx].outcome };
  } else {
    records.unshift(newEntry);
  }

  const trimmed = records.slice(0, 120);

  // Compute accuracy summary across graded directional calls (WIN/LOSS)
  const graded = trimmed.filter((r) => r.outcome === 'WIN' || r.outcome === 'LOSS');
  const wins = graded.filter((r) => r.outcome === 'WIN').length;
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
    bySession
  };

  return {
    updatedAt: currentSnapshot.generatedAt,
    accuracyStats,
    records: trimmed
  };
}

async function main() {
  loadLocalEnv();
  const opts = parseArgs(process.argv.slice(2));
  const now = new Date();
  const schedule = buildTodayScheduleTH(now);

  // Check if scheduled run matches an ICT checkpoint (auto-DST safe!)
  const scheduledMatch = matchScheduledCheckpoint(now, 25);
  if (!opts.force && !opts.session && !scheduledMatch) {
    console.log(
      `[run] No ICT checkpoint active right now (NY: ${schedule.nowNY}, TH: ${schedule.nowTH}). Use --force to run immediately.`
    );
    return;
  }

  const checkpoint = inferCurrentCheckpoint(now, opts.session || scheduledMatch?.id);
  const existingLatest = readJsonSafe(LATEST_PATH, null);
  const existingHistory = readJsonSafe(HISTORY_PATH, { records: [] });

  // Prevent duplicate cron notification within same NY trading day + checkpoint
  const currentKey = `${schedule.dateKeyNY}_${checkpoint.id}`;
  const alreadySentThisCheckpoint =
    !opts.force &&
    existingLatest?.checkpointKey === currentKey &&
    existingLatest?.notifiedDiscord === true;

  if (alreadySentThisCheckpoint) {
    console.log(`[run] Checkpoint ${currentKey} already updated & notified. Skipping duplicate cron tick.`);
    return;
  }

  console.log(`[run] Starting XAUUSD ICT Bias Pipeline for ${checkpoint.id} (${schedule.nowTH} TH | ${schedule.nowNY} NY)...`);

  const [market, fred, cot, calendar, news] = await Promise.all([
    fetchAllMarketData(),
    fetchAllFredData(existingLatest?.fred || null),
    fetchGoldCot(existingLatest?.cot || null),
    fetchEconomicCalendar(now, existingLatest?.calendar || null),
    fetchGoldNews()
  ]);

  const ict = analyzeIctStructure(market);
  const bias = computeBiasModel({ market, fred, cot, calendar, news, ict, now });
  const activeKillzone = getActiveKillzone(now);

  const deterministicNarrative = buildDeterministicNarrative({
    checkpoint,
    biasModel: bias,
    ict,
    calendar,
    market,
    fred
  });

  // Compact intraday chart series for web dashboard mini-sparkline (last 64 15m candles, spot-calibrated)
  const offset = market.quotes.efpSpread ?? 0;
  const sparkline15m = (market.series.gold15m || []).slice(-64).map((c) => ({
    t: c.time,
    o: round(c.open - offset, 2),
    h: round(c.high - offset, 2),
    l: round(c.low - offset, 2),
    c: round(c.close - offset, 2)
  }));

  const snapshot = {
    version: '1.0.0',
    generatedAt: now.toISOString(),
    checkpointKey: currentKey,
    checkpoint,
    activeKillzone,
    schedule,
    market: market.quotes,
    fred,
    cot,
    calendar,
    news,
    ict,
    bias,
    narrative: deterministicNarrative,
    sparkline15m,
    accuracyStats: null,
    notifiedDiscord: false
  };

  snapshot.narrative = await enhanceNarrativeWithGemini(deterministicNarrative, snapshot);

  const updatedHistory = updateAndGradeHistory(existingHistory, snapshot);
  snapshot.accuracyStats = updatedHistory.accuracyStats;

  if (opts.notify) {
    try {
      const notifRes = await sendDiscordNotification(snapshot, {
        webhookUrl: process.env.DISCORD_WEBHOOK_URL,
        dashboardUrl: process.env.DASHBOARD_URL || '',
        dryRun: opts.dryRun
      });
      snapshot.notifiedDiscord = Boolean(notifRes.sent);
    } catch (err) {
      console.error(`[discord] Error sending webhook: ${err.message}`);
    }
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(LATEST_PATH, JSON.stringify(snapshot, null, 2), 'utf8');
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(updatedHistory, null, 2), 'utf8');

  console.log(
    `[run] DONE! XAUUSD Spot: ${ict.spotPrice} | Bias: ${bias.bias} (${bias.totalScore}/100) | HTF: ${bias.htfScore} | Session: ${bias.sessionScore} | EventRisk: ${calendar.eventRiskLevel}`
  );
}

main().catch((err) => {
  console.error('[run] Fatal error:', err);
  process.exit(1);
});
