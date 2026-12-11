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

/**
 * Determine which ICT Killzone is currently active based on NY local time
 */
export function getActiveKillzone(now = new Date()) {
  const ny = getZonedParts(now, 'America/New_York');
  const mins = ny.hour * 60 + ny.minute;

  // Weekend check (Fri >= 17:00 NY through Sun < 18:00 NY)
  if (
    ny.weekday === 6 ||
    (ny.weekday === 5 && mins >= 17 * 60) ||
    (ny.weekday === 0 && mins < 18 * 60)
  ) {
    return {
      id: 'MARKET_CLOSED',
      name: 'Weekend / Market Closed',
      nameTh: 'ตลาดปิด (วันหยุดเสาร์–อาทิตย์)',
      isKillzone: false
    };
  }

  if (mins >= 20 * 60 || mins < 0) {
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
  return { id: 'DEAD_ZONE', name: 'Inter-Session / Dead Zone', nameTh: 'ช่วงรอยต่อระหว่าง Session (ระวังความผันผวนต่ำ)', isKillzone: false };
}

/**
 * Checks whether the current UTC time is inside the trigger window for one of the ICT checkpoints.
 * Used by GitHub Actions cron (which runs every 30 min in UTC) to auto-handle DST cleanly.
 */
export function matchScheduledCheckpoint(now = new Date(), toleranceMinutes = 25) {
  const ny = getZonedParts(now, 'America/New_York');
  const nowMins = ny.hour * 60 + ny.minute;

  for (const cp of ICT_CHECKPOINTS) {
    if (!cp.validDaysNY.includes(ny.weekday)) continue;
    const cpMins = cp.nyHour * 60 + cp.nyMinute;
    const diff = nowMins - cpMins;
    if (diff >= -5 && diff <= toleranceMinutes) {
      return cp;
    }
  }
  return null;
}

/**
 * Get the closest / most recent ICT checkpoint for manual or forced runs
 */
export function inferCurrentCheckpoint(now = new Date(), explicitId = null) {
  if (explicitId) {
    const found = ICT_CHECKPOINTS.find((c) => c.id.toUpperCase() === explicitId.toUpperCase());
    if (found) return found;
  }
  const exact = matchScheduledCheckpoint(now, 45);
  if (exact) return exact;

  const ny = getZonedParts(now, 'America/New_York');
  const mins = ny.hour * 60 + ny.minute;

  if (mins >= 19 * 60 || mins < 2 * 60) return ICT_CHECKPOINTS[0]; // ASIAN_OPEN
  if (mins >= 2 * 60 && mins < 7 * 60) return ICT_CHECKPOINTS[1];  // LONDON_OPEN
  if (mins >= 7 * 60 && mins < 9 * 60 + 15) return ICT_CHECKPOINTS[2]; // NY_PRE_OPEN
  if (mins >= 9 * 60 + 15 && mins < 11 * 60 + 30) return ICT_CHECKPOINTS[3]; // NY_POST_NEWS
  if (mins >= 11 * 60 + 30 && mins < 17 * 60) return ICT_CHECKPOINTS[4]; // LONDON_CLOSE
  return ICT_CHECKPOINTS[5]; // NY_CLOSE
}

/**
 * Convert an ICT checkpoint NY hour/minute today into Thai time string (UTC+7)
 * accounting for current US DST state automatically!
 */
export function buildTodayScheduleTH(now = new Date()) {
  const ny = getZonedParts(now, 'America/New_York');
  const th = getZonedParts(now, 'Asia/Bangkok');
  // Compute current NY-to-Bangkok hour offset dynamically (either +11 in EDT or +12 in EST)
  const utcHour = now.getUTCHours();
  const nyOffsetHours = ((ny.hour - utcHour + 36) % 24) - 12; // -4 (EDT) or -5 (EST)
  const thOffsetHours = 7;
  const diffHours = thOffsetHours - nyOffsetHours; // 11 (summer) or 12 (winter)

  return {
    isUSDST: nyOffsetHours === -4,
    nyOffsetLabel: nyOffsetHours === -4 ? 'EDT (UTC-4 / Summer)' : 'EST (UTC-5 / Winter)',
    hoursAheadTH: diffHours,
    nowNY: formatInZone(now, 'America/New_York'),
    nowLondon: formatInZone(now, 'Europe/London'),
    nowTH: formatInZone(now, 'Asia/Bangkok'),
    dateKeyTH: th.dateKey,
    dateKeyNY: ny.dateKey,
    checkpoints: ICT_CHECKPOINTS.map((cp) => {
      const thHour = (cp.nyHour + diffHours) % 24;
      return {
        ...cp,
        nyTimeStr: `${String(cp.nyHour).padStart(2, '0')}:${String(cp.nyMinute).padStart(2, '0')} NY`,
        thTimeStr: `${String(thHour).padStart(2, '0')}:${String(cp.nyMinute).padStart(2, '0')} น.`
      };
    })
  };
}
