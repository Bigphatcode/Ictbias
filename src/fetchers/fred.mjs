import { FRED_SERIES } from '../config.mjs';
import { round } from './market.mjs';

async function fetchFredSeries(seriesId) {
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(seriesId)}`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const lines = text.trim().split(/\r?\n/);
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const [date, rawVal] = lines[i].split(',');
      if (!rawVal || rawVal === '.' || Number.isNaN(Number(rawVal))) continue;
      rows.push({ date, value: Number(rawVal) });
    }
    if (rows.length < 2) throw new Error('Insufficient FRED observations');
    const latest = rows[rows.length - 1];
    const prev1 = rows[rows.length - 2];
    const prev5 = rows[Math.max(0, rows.length - 6)];
    const prev20 = rows[Math.max(0, rows.length - 21)];

    return {
      seriesId,
      date: latest.date,
      value: round(latest.value, 2),
      change1dBps: round((latest.value - prev1.value) * 100, 1),
      change5dBps: round((latest.value - prev5.value) * 100, 1),
      change20dBps: round((latest.value - prev20.value) * 100, 1),
      history30: rows.slice(-30)
    };
  } catch (err) {
    console.warn(`[fred] Failed ${seriesId}: ${err.message}`);
    return { seriesId, value: null, change1dBps: null, change5dBps: null, change20dBps: null, error: err.message };
  }
}

export async function fetchAllFredData(cachedFred = null) {
  const entries = Object.entries(FRED_SERIES);
  const results = await Promise.all(entries.map(([, id]) => fetchFredSeries(id)));
  const out = {};
  entries.forEach(([key], idx) => {
    const res = results[idx];
    if (res.value == null && cachedFred?.[key]?.value != null) {
      out[key] = { ...cachedFred[key], staleFallback: true };
    } else {
      out[key] = res;
    }
  });
  return out;
}
