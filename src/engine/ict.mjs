import { getZonedParts } from '../timezone.mjs';
import { computeEMA, round } from '../fetchers/market.mjs';

function resampleTo4H(candles1h) {
  if (!candles1h || candles1h.length < 4) return [];
  const buckets = new Map();
  for (const c of candles1h) {
    const bucketKey = Math.floor(c.time / (4 * 3600 * 1000)) * (4 * 3600 * 1000);
    const existing = buckets.get(bucketKey);
    if (!existing) {
      buckets.set(bucketKey, { ...c, time: bucketKey });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += c.volume;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

function computeATR(candles, period = 14) {
  if (!candles || candles.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    trs.push(tr);
  }
  const recent = trs.slice(-period);
  return recent.reduce((a, b) => a + b, 0) / recent.length;
}

function detectActiveFVGs(candles, timeframeLabel, spotOffset = 0, minGapPct = 0.0012) {
  if (!candles || candles.length < 5) return { bullish: [], bearish: [] };
  const bullish = [];
  const bearish = [];
  const lookbackStart = Math.max(1, candles.length - 45);

  for (let i = lookbackStart; i < candles.length - 1; i++) {
    const prev = candles[i - 1];
    const curr = candles[i];
    const next = candles[i + 1];

    if (next.low > prev.high) {
      const gapSize = next.low - prev.high;
      if (gapSize / curr.close >= minGapPct) {
        const ce = (next.low + prev.high) / 2;
        let invalidated = false;
        let mitigatedCE = false;
        for (let j = i + 2; j < candles.length; j++) {
          if (candles[j].close < prev.high) {
            invalidated = true;
            break;
          }
          if (candles[j].low <= ce) mitigatedCE = true;
        }
        if (!invalidated) {
          bullish.push({
            tf: timeframeLabel,
            type: 'BISI (Bullish FVG)',
            top: round(next.low - spotOffset, 2),
            ce: round(ce - spotOffset, 2),
            bottom: round(prev.high - spotOffset, 2),
            size: round(gapSize, 2),
            mitigatedCE,
            time: curr.time
          });
        }
      }
    }

    if (prev.low > next.high) {
      const gapSize = prev.low - next.high;
      if (gapSize / curr.close >= minGapPct) {
        const ce = (prev.low + next.high) / 2;
        let invalidated = false;
        let mitigatedCE = false;
        for (let j = i + 2; j < candles.length; j++) {
          if (candles[j].close > prev.low) {
            invalidated = true;
            break;
          }
          if (candles[j].high >= ce) mitigatedCE = true;
        }
        if (!invalidated) {
          bearish.push({
            tf: timeframeLabel,
            type: 'SIBI (Bearish FVG)',
            top: round(prev.low - spotOffset, 2),
            ce: round(ce - spotOffset, 2),
            bottom: round(next.high - spotOffset, 2),
            size: round(gapSize, 2),
            mitigatedCE,
            time: curr.time
          });
        }
      }
    }
  }

  return {
    bullish: bullish.slice(-3).reverse(),
    bearish: bearish.slice(-3).reverse()
  };
}

function getIctTradingDayKey(ms) {
  const d = new Date(ms);
  const ny = getZonedParts(d, 'America/New_York');
  if (ny.hour >= 18) {
    const next = new Date(ms + 8 * 3600 * 1000);
    return getZonedParts(next, 'America/New_York').dateKey;
  }
  return ny.dateKey;
}

function extractSessionMetrics(candles15m, spotOffset = 0) {
  if (!candles15m || candles15m.length < 10) {
    return {
      tradingDayKey: null,
      midnightOpen: null,
      ny830Open: null,
      ny930Open: null,
      asian: null,
      london: null,
      nyAm: null,
      sweeps: []
    };
  }

  const dayBuckets = new Map();
  for (const c of candles15m) {
    const key = getIctTradingDayKey(c.time);
    if (!dayBuckets.has(key)) dayBuckets.set(key, []);
    dayBuckets.get(key).push(c);
  }
  const dayKeys = Array.from(dayBuckets.keys()).sort();
  const currentDayKey = dayKeys[dayKeys.length - 1];
  const prevDayKey = dayKeys.length >= 2 ? dayKeys[dayKeys.length - 2] : null;
  const todayCandles = dayBuckets.get(currentDayKey) || [];
  const prevDayCandles = prevDayKey ? dayBuckets.get(prevDayKey) || [] : [];

  const activeCandles = todayCandles.length >= 4 ? todayCandles : prevDayCandles;
  const activeKey = todayCandles.length >= 4 ? currentDayKey : prevDayKey;

  let midnightOpen = null;
  let ny830Open = null;
  let ny930Open = null;
  const asianBars = [];
  const londonBars = [];
  const nyAmBars = [];
  const londonCloseBars = [];

  for (const c of activeCandles) {
    const ny = getZonedParts(new Date(c.time), 'America/New_York');
    const mins = ny.hour * 60 + ny.minute;

    if (midnightOpen == null && ny.hour === 0 && ny.minute <= 15) midnightOpen = c.open;
    if (ny830Open == null && ny.hour === 8 && ny.minute >= 30 && ny.minute <= 45) ny830Open = c.open;
    if (ny930Open == null && ny.hour === 9 && ny.minute >= 30 && ny.minute <= 45) ny930Open = c.open;

    if (ny.hour >= 20 && ny.hour <= 23) asianBars.push(c);
    if (mins >= 2 * 60 && mins < 7 * 60) londonBars.push(c);
    if (mins >= 7 * 60 && mins < 11 * 60) nyAmBars.push(c);
    if (mins >= 10 * 60 && mins < 12 * 60) londonCloseBars.push(c);
  }

  const summarizeRange = (bars) => {
    if (!bars.length) return null;
    const high = Math.max(...bars.map((b) => b.high));
    const low = Math.min(...bars.map((b) => b.low));
    return {
      high: round(high - spotOffset, 2),
      low: round(low - spotOffset, 2),
      eq: round((high + low) / 2 - spotOffset, 2),
      range: round(high - low, 2),
      open: round(bars[0].open - spotOffset, 2),
      close: round(bars[bars.length - 1].close - spotOffset, 2),
      barsCount: bars.length
    };
  };

  const asian = summarizeRange(asianBars);
  const london = summarizeRange(londonBars);
  const nyAm = summarizeRange(nyAmBars);
  const londonClose = summarizeRange(londonCloseBars);
  const currentDay = summarizeRange(activeCandles);

  const sweeps = [];
  if (asian && london) {
    const sweptAsianHigh = london.high > asian.high;
    const sweptAsianLow = london.low < asian.low;
    if (sweptAsianHigh && sweptAsianLow) {
      sweeps.push({
        type: 'SEEK_AND_DESTROY_SWEEP',
        direction: 'NEUTRAL',
        label: 'London swept BOTH Asian High & Low (Seek & Destroy)',
        labelTh: 'London กวาดทั้ง Asian High และ Asian Low แล้ว (ระวัง Seek & Destroy)'
      });
    } else if (sweptAsianLow && london.close > asian.low) {
      sweeps.push({
        type: 'BULLISH_JUDAS_SWING',
        direction: 'BULLISH',
        label: 'London swept Asian Low & reclaimed (Bullish Judas Swing)',
        labelTh: 'London กวาด Asian Low แล้วดึงกลับ (Bullish Judas Swing — สัญญาณสะสมขึ้น)'
      });
    } else if (sweptAsianHigh && london.close < asian.high) {
      sweeps.push({
        type: 'BEARISH_JUDAS_SWING',
        direction: 'BEARISH',
        label: 'London swept Asian High & rejected (Bearish Judas Swing)',
        labelTh: 'London กวาด Asian High แล้วกดกลับ (Bearish Judas Swing — สัญญาณกระจายลง)'
      });
    } else if (sweptAsianHigh) {
      sweeps.push({
        type: 'ASIAN_HIGH_BREAK',
        direction: 'BULLISH',
        label: 'London expanded above Asian High',
        labelTh: 'London ทะลุยืนเหนือ Asian High (Expansion ขาขึ้น)'
      });
    } else if (sweptAsianLow) {
      sweeps.push({
        type: 'ASIAN_LOW_BREAK',
        direction: 'BEARISH',
        label: 'London expanded below Asian Low',
        labelTh: 'London หลุดลงใต้ Asian Low (Expansion ขาลง)'
      });
    }
  }

  if (london && nyAm) {
    if (nyAm.low < london.low && nyAm.close > london.low) {
      sweeps.push({
        type: 'NY_BULLISH_SWEEP_LONDON_LOW',
        direction: 'BULLISH',
        label: 'NY AM swept London Low & reclaimed',
        labelTh: 'NY AM กวาด London Low แล้วดึงกลับ (Bullish Liquidity Sweep)'
      });
    } else if (nyAm.high > london.high && nyAm.close < london.high) {
      sweeps.push({
        type: 'NY_BEARISH_SWEEP_LONDON_HIGH',
        direction: 'BEARISH',
        label: 'NY AM swept London High & rejected',
        labelTh: 'NY AM กวาด London High แล้วกดกลับ (Bearish Liquidity Sweep)'
      });
    }
  }

  return {
    tradingDayKey: activeKey,
    midnightOpen: midnightOpen != null ? round(midnightOpen - spotOffset, 2) : null,
    ny830Open: ny830Open != null ? round(ny830Open - spotOffset, 2) : null,
    ny930Open: ny930Open != null ? round(ny930Open - spotOffset, 2) : null,
    currentDay,
    asian,
    london,
    nyAm,
    londonClose,
    sweeps
  };
}

function findSwings(bars, window = 2) {
  const highs = [];
  const lows = [];
  for (let i = window; i < bars.length - window; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - window; j <= i + window; j++) {
      if (j === i) continue;
      if (bars[j].high >= bars[i].high) isHigh = false;
      if (bars[j].low <= bars[i].low) isLow = false;
    }
    if (isHigh) highs.push({ idx: i, time: bars[i].time, price: bars[i].high });
    if (isLow) lows.push({ idx: i, time: bars[i].time, price: bars[i].low });
  }
  return { highs, lows };
}

function alignCandlesByTime(primary, secondary) {
  if (!primary?.length || !secondary?.length) return [];
  const secMap = new Map(secondary.map((c) => [c.time, c]));
  const aligned = [];
  for (const p of primary) {
    const s = secMap.get(p.time);
    if (s) aligned.push({ time: p.time, p, s });
  }
  return aligned;
}

export function detectSmtDivergence(primaryBars, otherBars, primaryName, otherName, mode = 'POSITIVE') {
  const aligned = alignCandlesByTime(primaryBars, otherBars).slice(-54);
  if (aligned.length < 18) {
    return {
      pair: `${primaryName} vs ${otherName}`,
      signal: 'NONE',
      detailTh: `ข้อมูลแท่ง H1 ของ ${otherName} ไม่เพียงพอสำหรับตรวจ SMT`
    };
  }

  const splitIdx = aligned.length - 14;
  const prevSlice = aligned.slice(0, splitIdx);
  const recentSlice = aligned.slice(splitIdx);

  const prevPHigh = Math.max(...prevSlice.map((x) => x.p.high));
  const prevPLow = Math.min(...prevSlice.map((x) => x.p.low));
  const recentPHigh = Math.max(...recentSlice.map((x) => x.p.high));
  const recentPLow = Math.min(...recentSlice.map((x) => x.p.low));

  const prevOHigh = Math.max(...prevSlice.map((x) => x.s.high));
  const prevOLow = Math.min(...prevSlice.map((x) => x.s.low));
  const recentOHigh = Math.max(...recentSlice.map((x) => x.s.high));
  const recentOLow = Math.min(...recentSlice.map((x) => x.s.low));

  const tol = 0.0004;
  const pHH = recentPHigh > prevPHigh * (1 + tol);
  const pLL = recentPLow < prevPLow * (1 - tol);
  const oHH = recentOHigh > prevOHigh * (1 + tol);
  const oLL = recentOLow < prevOLow * (1 - tol);

  if (mode === 'POSITIVE') {
    if (pLL && !oLL) {
      return {
        pair: `${primaryName} vs ${otherName}`,
        signal: 'BULLISH_SMT',
        detailTh: `Bullish SMT: ${primaryName} กวาด Lower Low แต่ ${otherName} ยก Low ไม่หลุดตาม (สัญญาณสะสมขึ้น)`
      };
    }
    if (!pLL && oLL) {
      return {
        pair: `${primaryName} vs ${otherName}`,
        signal: 'BULLISH_SMT',
        detailTh: `Bullish SMT: ${otherName} ทำ Lower Low แต่ ${primaryName} แข็งกว่าไม่หลุด Low ตาม (Relative Strength ขาขึ้น)`
      };
    }
    if (pHH && !oHH) {
      return {
        pair: `${primaryName} vs ${otherName}`,
        signal: 'BEARISH_SMT',
        detailTh: `Bearish SMT: ${primaryName} ขึ้นทำ Higher High แต่ ${otherName} ไม่ทำ High ตาม (ระวังกลับตัวลง)`
      };
    }
    if (!pHH && oHH) {
      return {
        pair: `${primaryName} vs ${otherName}`,
        signal: 'BEARISH_SMT',
        detailTh: `Bearish SMT: ${otherName} ทำ Higher High แต่ ${primaryName} อ่อนกว่าไม่สามารถทะลุ High เดิมได้`
      };
    }
    return {
      pair: `${primaryName} vs ${otherName}`,
      signal: 'ALIGNED',
      detailTh: `${primaryName} และ ${otherName} วิ่งสอดคล้องกัน (ยังไม่พบ SMT Divergence ชัดเจนบน H1)`
    };
  }

  // INVERSE correlation (e.g. XAU vs DXY)
  if (!pLL && oHH) {
    return {
      pair: `${primaryName} vs ${otherName}`,
      signal: 'BULLISH_SMT',
      detailTh: `Bullish Inverse SMT: ${otherName} พุ่งทำ Higher High แต่ ${primaryName} แข็งมากไม่หลุด Low ตาม (Institutional Accumulation)`
    };
  }
  if (pHH && !oLL) {
    return {
      pair: `${primaryName} vs ${otherName}`,
      signal: 'BULLISH_SMT',
      detailTh: `Bullish Strength SMT: ${primaryName} ทะลุ Higher High ได้แม้ ${otherName} ยังไม่หลุด Low`
    };
  }
  if (!pHH && oLL) {
    return {
      pair: `${primaryName} vs ${otherName}`,
      signal: 'BEARISH_SMT',
      detailTh: `Bearish Inverse SMT: ${otherName} ร่วงทำ Lower Low แต่ ${primaryName} ไม่สามารถทำ Higher High ตามได้ (Distribution ฝั่งบน)`
    };
  }
  if (pLL && !oHH) {
    return {
      pair: `${primaryName} vs ${otherName}`,
      signal: 'BEARISH_SMT',
      detailTh: `Bearish Weakness SMT: ${primaryName} หลุด Lower Low แม้ ${otherName} ยังไม่ทะลุ High เดิม`
    };
  }

  const pSwings = findSwings(aligned.map((x) => x.p), 2);
  const oSwings = findSwings(aligned.map((x) => x.s), 2);
  if (pSwings.lows.length >= 2 && oSwings.highs.length >= 2) {
    const pL1 = pSwings.lows[pSwings.lows.length - 2];
    const pL2 = pSwings.lows[pSwings.lows.length - 1];
    const oH1 = oSwings.highs[oSwings.highs.length - 2];
    const oH2 = oSwings.highs[oSwings.highs.length - 1];
    if (pL2.price > pL1.price && oH2.price > oH1.price) {
      return {
        pair: `${primaryName} vs ${otherName}`,
        signal: 'BULLISH_SMT',
        detailTh: `Bullish Swing SMT: ${otherName} ทำ Swing High สูงขึ้น แต่ ${primaryName} ยก Swing Low`
      };
    }
  }

  return {
    pair: `${primaryName} vs ${otherName}`,
    signal: 'ALIGNED',
    detailTh: `${primaryName} และ ${otherName} วิ่งสวนทางกันตามปกติ (ยังไม่เกิด Inverse SMT Divergence)`
  };
}

function computeIpdaRange(dailyCandles, days, currentPrice, spotOffset = 0) {
  const slice = dailyCandles.slice(-days);
  if (slice.length < 5) return null;
  const high = Math.max(...slice.map((c) => c.high)) - spotOffset;
  const low = Math.min(...slice.map((c) => c.low)) - spotOffset;
  const eq = (high + low) / 2;
  const range = high - low;
  const positionPct = range > 0 ? ((currentPrice - low) / range) * 100 : 50;

  let zone = 'EQUILIBRIUM';
  let zoneTh = 'Equilibrium (กลางกรอบ)';
  if (positionPct >= 79) {
    zone = 'DEEP_PREMIUM';
    zoneTh = 'Deep Premium (โซนแพงจัด — ใกล้ Buy-Side Liquidity)';
  } else if (positionPct > 55) {
    zone = 'PREMIUM';
    zoneTh = 'Premium Zone (ครึ่งบนของกรอบ)';
  } else if (positionPct <= 21) {
    zone = 'DEEP_DISCOUNT';
    zoneTh = 'Deep Discount (โซนถูกจัด — ใกล้ Sell-Side Liquidity)';
  } else if (positionPct < 45) {
    zone = 'DISCOUNT';
    zoneTh = 'Discount Zone (ครึ่งล่างของกรอบ)';
  }

  return {
    days,
    high: round(high, 2),
    low: round(low, 2),
    eq: round(eq, 2),
    positionPct: round(positionPct, 1),
    zone,
    zoneTh,
    bullOteZone: [round(high - range * 0.79, 2), round(high - range * 0.618, 2)],
    bearOteZone: [round(low + range * 0.618, 2), round(low + range * 0.79, 2)]
  };
}

function buildGenericIctStructure({ assetName, price, spotOffset, candles15m, candles1h, candles1d, minGap1d, minGap4h, smtObj }) {
  const candles4h = resampleTo4H(candles1h);
  const atr14 = computeATR(candles1d, 14);

  const prevDay = candles1d.length >= 2 ? candles1d[candles1d.length - 2] : null;
  const pdh = prevDay ? round(prevDay.high - spotOffset, 2) : null;
  const pdl = prevDay ? round(prevDay.low - spotOffset, 2) : null;
  const pdeq = pdh != null && pdl != null ? round((pdh + pdl) / 2, 2) : null;

  const prevWeekSlice = candles1d.slice(-7, -1);
  const pwh = prevWeekSlice.length ? round(Math.max(...prevWeekSlice.map((c) => c.high)) - spotOffset, 2) : null;
  const pwl = prevWeekSlice.length ? round(Math.min(...prevWeekSlice.map((c) => c.low)) - spotOffset, 2) : null;

  const ipda20 = computeIpdaRange(candles1d, 20, price, spotOffset);
  const ipda40 = computeIpdaRange(candles1d, 40, price, spotOffset);
  const ipda60 = computeIpdaRange(candles1d, 60, price, spotOffset);

  const closes1d = candles1d.map((c) => c.close - spotOffset);
  const ema20 = computeEMA(closes1d, 20);
  const ema50 = computeEMA(closes1d, 50);
  const last5 = candles1d.slice(-5);
  const bullDays5 = last5.filter((c) => c.close > c.open).length;

  let htfOrderFlow = 'NEUTRAL';
  let htfOrderFlowTh = `${assetName} Daily แกว่งตัวในกรอบ (Consolidation)`;
  if (price > ema20 && ema20 > ema50) {
    htfOrderFlow = 'BULLISH';
    htfOrderFlowTh = `${assetName} Daily Order Flow ขาขึ้นชัด (ยืนเหนือ EMA20 > EMA50)`;
  } else if (price < ema20 && ema20 < ema50) {
    htfOrderFlow = 'BEARISH';
    htfOrderFlowTh = `${assetName} Daily Order Flow ขาลงชัด (อยู่ใต้ EMA20 < EMA50)`;
  } else if (price > ema20) {
    htfOrderFlow = 'MILD_BULLISH';
    htfOrderFlowTh = `${assetName} Daily ฟื้นตัวเหนือ EMA20`;
  } else if (price < ema20) {
    htfOrderFlow = 'MILD_BEARISH';
    htfOrderFlowTh = `${assetName} Daily พักตัวใต้ EMA20`;
  }

  const sessions = extractSessionMetrics(candles15m, spotOffset);

  let asianVolatilityNote = null;
  if (sessions.asian && atr14) {
    const ratio = sessions.asian.range / atr14;
    if (ratio < 0.22) {
      asianVolatilityNote = {
        ratio: round(ratio, 2),
        status: 'COMPRESSED',
        noteTh: `Asian Range แคบมาก (${sessions.asian.range} จุด ≈ ${Math.round(ratio * 100)}% ของ ATR) — โอกาส Expansion แรงช่วง London/NY สูง!`
      };
    } else if (ratio > 0.65) {
      asianVolatilityNote = {
        ratio: round(ratio, 2),
        status: 'EXTENDED',
        noteTh: `Asian Range กว้างมาก (${sessions.asian.range} จุด ≈ ${Math.round(ratio * 100)}% ของ ATR) — ระวัง London/NY ออกข้างหรือกลับตัว`
      };
    } else {
      asianVolatilityNote = {
        ratio: round(ratio, 2),
        status: 'NORMAL',
        noteTh: `Asian Range ปกติ (${sessions.asian.range} จุด ≈ ${Math.round(ratio * 100)}% ของ ATR)`
      };
    }
  }

  let midnightRelation = 'UNKNOWN';
  let midnightRelationTh = 'ยังไม่เปิดช่วง NY Midnight Open';
  if (sessions.midnightOpen != null) {
    const diff = round(price - sessions.midnightOpen, 2);
    const thresh = price * 0.0005;
    if (diff > thresh) {
      midnightRelation = 'ABOVE_MIDNIGHT';
      midnightRelationTh = `ราคาอยู่เหนือ NY Midnight Open (+${diff}) — โซน Premium ของวัน`;
    } else if (diff < -thresh) {
      midnightRelation = 'BELOW_MIDNIGHT';
      midnightRelationTh = `ราคาอยู่ใต้ NY Midnight Open (${diff}) — โซน Discount ของวัน`;
    } else {
      midnightRelation = 'AT_MIDNIGHT';
      midnightRelationTh = `ราคาเกาะบริเวณ NY Midnight Open (${sessions.midnightOpen})`;
    }
  }

  const dailyFvgs = detectActiveFVGs(candles1d, '1D', spotOffset, minGap1d);
  const h4Fvgs = detectActiveFVGs(candles4h, '4H', spotOffset, minGap4h);

  const minDist = price * 0.0004;
  const bslCandidates = [
    sessions.asian?.high ? { label: 'Asian High', price: sessions.asian.high } : null,
    sessions.london?.high ? { label: 'London High', price: sessions.london.high } : null,
    pdh ? { label: 'PDH (Prev Day High)', price: pdh } : null,
    pwh ? { label: 'PWH (Prev Week High)', price: pwh } : null,
    ipda20?.high ? { label: 'IPDA 20D High', price: ipda20.high } : null,
    ...h4Fvgs.bearish.map((f) => ({ label: '4H Bearish FVG (CE)', price: f.ce })),
    ...dailyFvgs.bearish.map((f) => ({ label: '1D Bearish FVG (CE)', price: f.ce }))
  ]
    .filter((x) => x && x.price > price + minDist)
    .sort((a, b) => a.price - b.price);

  const sslCandidates = [
    sessions.asian?.low ? { label: 'Asian Low', price: sessions.asian.low } : null,
    sessions.london?.low ? { label: 'London Low', price: sessions.london.low } : null,
    pdl ? { label: 'PDL (Prev Day Low)', price: pdl } : null,
    pwl ? { label: 'PWL (Prev Week Low)', price: pwl } : null,
    ipda20?.low ? { label: 'IPDA 20D Low', price: ipda20.low } : null,
    ...h4Fvgs.bullish.map((f) => ({ label: '4H Bullish FVG (CE)', price: f.ce })),
    ...dailyFvgs.bullish.map((f) => ({ label: '1D Bullish FVG (CE)', price: f.ce }))
  ]
    .filter((x) => x && x.price < price - minDist)
    .sort((a, b) => b.price - a.price);

  return {
    assetName,
    spotCalibrated: true,
    efpOffsetUsed: spotOffset,
    spotPrice: round(price, 2),
    atr14: round(atr14, 2),
    htfOrderFlow,
    htfOrderFlowTh,
    ema20: round(ema20, 2),
    ema50: round(ema50, 2),
    bullDaysLast5: bullDays5,
    keyLevels: {
      midnightOpen: sessions.midnightOpen,
      ny830Open: sessions.ny830Open,
      ny930Open: sessions.ny930Open,
      pdh,
      pdl,
      pdeq,
      pwh,
      pwl
    },
    midnightRelation,
    midnightRelationTh,
    sessions,
    asianVolatilityNote,
    ipda: { d20: ipda20, d40: ipda40, d60: ipda60 },
    fvgs: { daily: dailyFvgs, h4: h4Fvgs },
    smt: smtObj,
    liquidityLadder: {
      bsl: bslCandidates.slice(0, 5),
      ssl: sslCandidates.slice(0, 5)
    }
  };
}

export function analyzeIctStructure(marketData) {
  const { quotes, series } = marketData;
  const spotPrice = quotes.xauSpot ?? quotes.goldFutures;
  const spotOffset = quotes.efpSpread ?? 0;

  return buildGenericIctStructure({
    assetName: 'XAUUSD',
    price: spotPrice,
    spotOffset,
    candles15m: series.gold15m || [],
    candles1h: series.gold1h || [],
    candles1d: series.gold1d || [],
    minGap1d: 0.002,
    minGap4h: 0.0012,
    smtObj: {
      goldSilver: detectSmtDivergence(series.gold1h, series.silver1h, 'XAU', 'XAG (Silver)', 'POSITIVE'),
      goldDxy: detectSmtDivergence(series.gold1h, series.dxy1h, 'XAU', 'DXY', 'INVERSE')
    }
  });
}

export function analyzeNasdaqIctStructure(marketData) {
  const { quotes, series } = marketData;
  const nqPrice = quotes.nqFutures ?? quotes.ndxCash;
  return buildGenericIctStructure({
    assetName: 'NASDAQ (NQ)',
    price: nqPrice,
    spotOffset: 0,
    candles15m: series.nq15m || [],
    candles1h: series.nq1h || [],
    candles1d: series.nq1d || [],
    minGap1d: 0.0025,
    minGap4h: 0.0012,
    smtObj: {
      nqEs: detectSmtDivergence(series.nq1h, series.es1h, 'NQ', 'ES (S&P 500)', 'POSITIVE'),
      nqYm: detectSmtDivergence(series.nq1h, series.ym1h, 'NQ', 'YM (Dow)', 'POSITIVE')
    }
  });
}
