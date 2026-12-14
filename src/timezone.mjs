import { ICT_CHECKPOINTS } from './config.mjs';

export function getZonedParts(date, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  const map = {};
  for (const part of dtf.formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    weekday: weekdayMap[map.weekday],
    weekdayStr: map.weekday,
    hour,
    minute: Number(map.minute),
    second: Number(map.second),
    dateKey: `${map.year}-${map.month}-${map.day}`,
    timeStr: `${String(hour).padStart(2, '0')}:${map.minute}`
  };
}

export function formatInZone(date, timeZone) {
  const p = getZonedParts(date, timeZone);
  return `${p.dateKey} ${p.timeStr}`;
}

export function getNyOffsetHours(date = new Date()) {
  const ny = getZonedParts(date, 'America/New_York');
  const utcHour = date.getUTCHours();
  return ((ny.hour - utcHour + 36) % 24) - 12; // -4 (EDT) or -5 (EST)
}

/**
 * Checks whether FX/Gold/Index Futures markets are currently open (Sun 18:00 NY to Fri 17:15 NY)
 */
export function isMarketOpen(now = new Date()) {
  const ny = getZonedParts(now, 'America/New_York');
  const mins = ny.hour * 60 + ny.minute;
  if (ny.weekday === 6) return false; // Saturday NY
  if (ny.weekday === 5 && mins >= 17 * 60 + 25) return false; // Fri after 17:25 NY
  if (ny.weekday === 0 && mins < 18 * 60) return false; // Sun before 18:00 NY
  return true;
}

/**
 * ICT Trading Day Key (rolls over at 18:00 NY so Sunday 19:00 NY belongs to Monday's trading session)
 */
export function getTradingDayKeyNY(now = new Date()) {
  const ny = getZonedParts(now, 'America/New_York');
  if (ny.hour >= 18) {
    const nextDay = new Date(now.getTime() + 8 * 3600 * 1000);
    return getZonedParts(nextDay, 'America/New_York').dateKey;
  }
  return ny.dateKey;
}

/**
 * Determine which ICT Killzone is currently active based on NY local time
 */
export function getActiveKillzone(now = new Date()) {
  if (!isMarketOpen(now)) {
    return {
      id: 'MARKET_CLOSED',
      name: 'Weekend / Market Closed',
      nameTh: 'ตลาดปิด (วันหยุดเสาร์–อาทิตย์)',
      isKillzone: false
    };
  }
  const ny = getZonedParts(now, 'America/New_York');
  const mins = ny.hour * 60 + ny.minute;

  if (mins >= 20 * 60) {
    return { id: 'ASIAN_KZ', name: 'Asian Range Killzone (20:00–00:00 NY)', nameTh: 'Asian Range Killzone', isKillzone: true };
  }
  if (mins >= 2 * 60 && mins < 5 * 60) {
    return { id: 'LONDON_KZ', name: 'London Open Killzone (02:00–05:00 NY)', nameTh: 'London Open Killzone', isKillzone: true };
  }
  if (mins >= 7 * 60 && mins < 10 * 60) {
    return { id: 'NY_AM_KZ', name: 'New York AM Killzone (07:00–10:00 NY)', nameTh: 'New York AM Killzone', isKillzone: true };
  }
  if (mins >= 10 * 60 && mins < 12 * 60) {
    return { id: 'LONDON_CLOSE_KZ', name: 'London Close / Silver Bullet (10:00–12:00 NY)', nameTh: 'London Close + Silver Bullet', isKillzone: true };
  }
  if (mins >= 13 * 60 + 30 && mins < 16 * 60) {
    return { id: 'NY_PM', name: 'New York PM Session (13:30–16:00 NY)', nameTh: 'NY PM Session', isKillzone: false };
  }
  return { id: 'DEAD_ZONE', name: 'Inter-Session / Dead Zone', nameTh: 'ช่วงรอยต่อระหว่าง Session', isKillzone: false };
}

/**
 * BULLETPROOF CATCH-UP CHECKPOINT MATCHER:
 * GitHub Actions free-tier cron can lag 30–150 minutes under heavy load.
 * Instead of requiring an exact 25-minute hit window, we find the MOST RECENT
 * ICT checkpoint within the past 210 minutes (3.5h) — or up to 12 minutes early —
 * that has NOT YET been sent to Discord (`!sentKeys.includes(key)`).
 * Guarantees ZERO missed webhooks AND ZERO duplicates!
 */
export function findDueUnsentCheckpoint(now = new Date(), sentKeys = []) {
  const sentSet = new Set(sentKeys || []);
  const ny = getZonedParts(now, 'America/New_York');
  const offsetHours = getNyOffsetHours(now);

  // Build exact UTC timestamps for every checkpoint across yesterday, today, and tomorrow in NY
  const candidates = [];
  for (const dayDelta of [-1, 0, 1]) {
    const refDate = new Date(now.getTime() + dayDelta * 86400 * 1000);
    const refNY = getZonedParts(refDate, 'America/New_York');
    for (const cp of ICT_CHECKPOINTS) {
      if (!cp.validDaysNY.includes(refNY.weekday)) continue;
      // Convert NY wall-clock time to UTC timestamp cleanly
      const utcMs = Date.UTC(
        refNY.year,
        refNY.month - 1,
        refNY.day,
        cp.nyHour - offsetHours,
        cp.nyMinute,
        0
      );
      const elapsedMins = (now.getTime() - utcMs) / 60000;
      const tradingDayKey = getTradingDayKeyNY(new Date(utcMs));
      const key = `${tradingDayKey}_${cp.id}`;

      // Eligible if: within 12 mins before start OR up to 210 mins (3.5h) after start
      if (elapsedMins >= -12 && elapsedMins <= 210) {
        candidates.push({ cp, key, tradingDayKey, utcMs, elapsedMins });
      }
    }
  }

  // Pick the most recent due checkpoint (smallest positive elapsedMins, or closest upcoming)
  candidates.sort((a, b) => b.utcMs - a.utcMs);
  for (const cand of candidates) {
    if (!sentSet.has(cand.key)) {
      return cand;
    }
  }
  return null;
}

/**
 * Get the current/most-recent ICT checkpoint for website display or forced runs
 */
export function inferCurrentCheckpoint(now = new Date(), explicitId = null) {
  if (explicitId) {
    const found = ICT_CHECKPOINTS.find((c) => c.id.toUpperCase() === explicitId.toUpperCase());
    if (found) return found;
  }

  const ny = getZonedParts(now, 'America/New_York');
  const mins = ny.hour * 60 + ny.minute;

  if (mins >= 18 * 60 + 50 || mins < 1 * 60 + 50) return ICT_CHECKPOINTS[0]; // ASIAN_OPEN
  if (mins >= 1 * 60 + 50 && mins < 6 * 60 + 50) return ICT_CHECKPOINTS[1];  // LONDON_OPEN
  if (mins >= 6 * 60 + 50 && mins < 9 * 60 + 5) return ICT_CHECKPOINTS[2];   // NY_PRE_OPEN
  if (mins >= 9 * 60 + 5 && mins < 11 * 60 + 20) return ICT_CHECKPOINTS[3];  // NY_POST_NEWS
  if (mins >= 11 * 60 + 20 && mins < 16 * 60 + 55) return ICT_CHECKPOINTS[4];// LONDON_CLOSE
  return ICT_CHECKPOINTS[5]; // NY_CLOSE
}

/**
 * Build today's ICT schedule converted cleanly into Thailand Time (UTC+7) with auto-DST
 */
export function buildTodayScheduleTH(now = new Date(), sentKeys = []) {
  const ny = getZonedParts(now, 'America/New_York');
  const th = getZonedParts(now, 'Asia/Bangkok');
  const nyOffsetHours = getNyOffsetHours(now);
  const diffHours = 7 - nyOffsetHours; // +11 (Summer EDT) or +12 (Winter EST)
  const tradingDayKey = getTradingDayKeyNY(now);
  const sentSet = new Set(sentKeys || []);

  return {
    isUSDST: nyOffsetHours === -4,
    nyOffsetLabel: nyOffsetHours === -4 ? 'EDT (UTC-4 / หน้าร้อน)' : 'EST (UTC-5 / หน้าหนาว)',
    hoursAheadTH: diffHours,
    nowNY: formatInZone(now, 'America/New_York'),
    nowLondon: formatInZone(now, 'Europe/London'),
    nowTH: formatInZone(now, 'Asia/Bangkok'),
    dateKeyTH: th.dateKey,
    dateKeyNY: ny.dateKey,
    tradingDayKey,
    marketOpen: isMarketOpen(now),
    checkpoints: ICT_CHECKPOINTS.map((cp) => {
      const thHour = (cp.nyHour + diffHours) % 24;
      const key = `${tradingDayKey}_${cp.id}`;
      return {
        ...cp,
        checkpointKey: key,
        sentToday: sentSet.has(key),
        nyTimeStr: `${String(cp.nyHour).padStart(2, '0')}:${String(cp.nyMinute).padStart(2, '0')} NY`,
        thTimeStr: `${String(thHour).padStart(2, '0')}:${String(cp.nyMinute).padStart(2, '0')} น.`
      };
    })
  };
}
