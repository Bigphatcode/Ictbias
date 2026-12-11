import { getZonedParts } from '../timezone.mjs';
import { computeEMA, round } from '../fetchers/market.mjs';

/**
 * Resample 1h candles into 4h candles for ICT H4 FVG / Structure analysis
 */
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

/**
 * Compute 14-period Wilder/Simple ATR on daily candles
 */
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

/**
 * Detect active unmitigated ICT Fair Value Gaps (FVGs)
 * Bullish FVG: candle[i-1].high < candle[i+1].low
 * Bearish FVG: candle[i-1].low > candle[i+1].high
 */
function detectActiveFVGs(candles, timeframeLabel, spotOffset = 0, minGapPct = 0.0012) {
  if (!candles || candles.length < 5) return { bullish: [], bearish: [] };
  const bullish = [];
  const bearish = [];
  const lookbackStart = Math.max(1, candles.length - 45);

  for (let i = lookbackStart; i < candles.length - 1; i++) {
    const prev = candles[i - 1];
    const curr = candles[i];
    const next = candles[i + 1];

    // Bullish FVG (BISI)
    if (next.low > prev.high) {
      const gapSize = next.low - prev.high;
      if (gapSize / curr.close >= minGapPct) {
        const ce = (next.low + prev.high) / 2;
        // Check if completely invalidated by a subsequent candle closing below bottom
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

    // Bearish FVG (SIBI)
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

/**
 * Determine ICT Trading Day Date Key (a new FX/Gold trading day starts at 18:00 NY)
 */
function getIctTradingDayKey(ms) {
  const d = new Date(ms);
  const ny = getZonedParts(d, 'America/New_York');
  if (ny.hour >= 18) {
    // Advance date key by 1 calendar day in NY
    const next = new Date(ms + 8 * 3600 * 1000);
    return getZonedParts(next, 'America/New_York').dateKey;
  }
  return ny.dateKey;
}

/**
 * Extract Asian, London, NY AM session highs/lows and Midnight / 8:30 NY Open prices
 */
function extractSessionMetrics(candles15m, spotOffset = 0) {
  if (!candles15m || candles15m.length < 10) {
    return {
      tradingDayKey: null,
      midnightOpen: null,
      ny830Open: null,
      asian: null,
      london: null,
      nyAm: null,
      sweeps: []
    };
  }

  // Group 15m candles by ICT trading day (18:00 NY to 17:00 NY next day)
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

  // Fallback if today just opened (< 4 candles): also inspect previous trading day sessions
  const activeCandles = todayCandles.length >= 4 ? todayCandles : prevDayCandles;
  const activeKey = todayCandles.length >= 4 ? currentDayKey : prevDayKey;

  let midnightOpen = null;
  let ny830Open = null;
  const asianBars = [];
  const londonBars = [];
  const nyAmBars = [];
  const londonCloseBars = [];

  for (const c of activeCandles) {
    const ny = getZonedParts(new Date(c.time), 'America/New_York');
    const mins = ny.hour * 60 + ny.minute;

    // NY Midnight Open (00:00 NY)
    if (midnightOpen == null && ny.hour === 0 && ny.minute <= 15) {
      midnightOpen = c.open;
    }
    // 8:30 AM NY Open
    if (ny830Open == null && ny.hour === 8 && ny.minute >= 30 && ny.minute <= 45) {
      ny830Open = c.open;
    }

    // Asian Range: 20:00 - 00:00 NY
    if (ny.hour >= 20 && ny.hour <= 23) asianBars.push(c);
    // London Session: 02:00 - 07:00 NY
    if (mins >= 2 * 60 && mins < 7 * 60) londonBars.push(c);
    // NY AM Killzone: 07:00 - 11:00 NY
    if (mins >= 7 * 60 && mins < 11 * 60) nyAmBars.push(c);
    // London Close Killzone: 10:00 - 12:00 NY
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

  // Detect Judas Swings / Liquidity Sweeps
  const sweeps = [];
  if (asian && london) {
    const sweptAsianHigh = london.high > asian.high;
    const sweptAsianLow = london.low < asian.low;
    if (sweptAsianHigh && sweptAsianLow) {
      sweeps.push({
        type: 'SEEK_AND_DESTROY_SWEEP',
        direction: 'NEUTRAL',
        label: 'London swept BOTH Asian High & Low (Seek & Destroy)',
        labelTh: 'London กวาดทั้ง Asian High และ Asian Low แล้ว (ระวังโครงสร้าง Seek & Destroy)'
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
    currentDay,
    asian,
    london,
    nyAm,
    londonClose,
    sweeps
  };
}

/**
 * Find significant swing highs and swing lows on aligned H1 bars and compare for ICT SMT Divergence
 */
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

/**
 * Algorithmic ICT SMT Divergence Detector (H1 over recent 48 aligned bars)
 * mode = 'POSITIVE' (Gold vs Silver) or 'INVERSE' (Gold vs DXY)
 */
function detectSmtDivergence(goldBars, otherBars, otherName, mode = 'POSITIVE') {
  const aligned = alignCandlesByTime(goldBars, otherBars).slice(-54);
  if (aligned.length < 18) {
    return {
      pair: `XAU vs ${otherName}`,
      signal: 'NONE',
      detailTh: `ข้อมูลแท่ง H1 ของ ${otherName} ไม่เพียงพอสำหรับตรวจ SMT`
    };
  }

  // Split into previous window (bars 0..N-15) and recent window (last 14 bars)
  const splitIdx = aligned.length - 14;
  const prevSlice = aligned.slice(0, splitIdx);
  const recentSlice = aligned.slice(splitIdx);

  const prevGoldHigh = Math.max(...prevSlice.map((x) => x.p.high));
  const prevGoldLow = Math.min(...prevSlice.map((x) => x.p.low));
  const recentGoldHigh = Math.max(...recentSlice.map((x) => x.p.high));
  const recentGoldLow = Math.min(...recentSlice.map((x) => x.p.low));

  const prevOtherHigh = Math.max(...prevSlice.map((x) => x.s.high));
  const prevOtherLow = Math.min(...prevSlice.map((x) => x.s.low));
  const recentOtherHigh = Math.max(...recentSlice.map((x) => x.s.high));
  const recentOtherLow = Math.min(...recentSlice.map((x) => x.s.low));

  // Tolerance (0.04%) to ignore microscopic tick noise
  const tol = 0.0004;
  const goldHH = recentGoldHigh > prevGoldHigh * (1 + tol);
  const goldLL = recentGoldLow < prevGoldLow * (1 - tol);
  const otherHH = recentOtherHigh > prevOtherHigh * (1 + tol);
  const otherLL = recentOtherLow < prevOtherLow * (1 - tol);

  if (mode === 'POSITIVE') {
    // Bullish SMT: one metal sweeps Low while the other refuses to make Lower Low
    if (goldLL && !otherLL) {
      return {
        pair: `XAU vs ${otherName}`,
        signal: 'BULLISH_SMT',
        detailTh: `Bullish SMT: ทองทำ Lower Low กวาด Sell-Side Liquidity แต่ ${otherName} ยก Low ไม่หลุดตาม (สัญญาณสะสมขึ้น)`
      };
    }
    if (!goldLL && otherLL) {
      return {
        pair: `XAU vs ${otherName}`,
        signal: 'BULLISH_SMT',
        detailTh: `Bullish SMT: ${otherName} ทำ Lower Low แต่ทองแข็งกว่าไม่หลุด Low ตาม (Relative Strength ขาขึ้น)`
      };
    }
    // Bearish SMT: one metal sweeps High while the other fails to make Higher High
    if (goldHH && !otherHH) {
      return {
        pair: `XAU vs ${otherName}`,
        signal: 'BEARISH_SMT',
        detailTh: `Bearish SMT: ทองขึ้นทำ Higher High กวาด Buy-Side Liquidity แต่ ${otherName} ไม่ทำ High ตาม (ระวังกลับตัวลง)`
      };
    }
    if (!goldHH && otherHH) {
      return {
        pair: `XAU vs ${otherName}`,
        signal: 'BEARISH_SMT',
        detailTh: `Bearish SMT: ${otherName} ทำ Higher High แต่ทองอ่อนกว่าไม่สามารถขึ้นผ่าน High เดิมได้`
      };
    }
    return {
      pair: `XAU vs ${otherName}`,
      signal: 'ALIGNED',
      detailTh: `ทองและ ${otherName} วิ่งสอดคล้องกัน (ยังไม่พบ SMT Divergence ชัดเจนบน H1)`
    };
  }

  // INVERSE correlation (Gold vs DXY)
  if (!goldLL && otherHH) {
    return {
      pair: `XAU vs ${otherName}`,
      signal: 'BULLISH_SMT',
      detailTh: `Bullish Inverse SMT: DXY พุ่งทำ Higher High แต่ทองแข็งมากไม่หลุด Low ตาม (Institutional Accumulation)`
    };
  }
  if (goldHH && !otherLL) {
    return {
      pair: `XAU vs ${otherName}`,
      signal: 'BULLISH_SMT',
      detailTh: `Bullish Strength SMT: ทองทะลุ Higher High ได้แม้ DXY ยังไม่หลุด Low`
    };
  }
  if (!goldHH && otherLL) {
    return {
      pair: `XAU vs ${otherName}`,
      signal: 'BEARISH_SMT',
      detailTh: `Bearish Inverse SMT: DXY ร่วงทำ Lower Low แต่ทองไม่สามารถทำ Higher High ตามได้ (Distribution ฝั่งบน)`
    };
  }
  if (goldLL && !otherHH) {
    return {
      pair: `XAU vs ${otherName}`,
      signal: 'BEARISH_SMT',
      detailTh: `Bearish Weakness SMT: ทองหลุด Lower Low แม้ DXY ยังไม่ทะลุ High เดิม`
    };
  }

  // Secondary check using internal pivot swings
  const gSwings = findSwings(aligned.map((x) => x.p), 2);
  const oSwings = findSwings(aligned.map((x) => x.s), 2);
  if (gSwings.lows.length >= 2 && oSwings.highs.length >= 2) {
    const gL1 = gSwings.lows[gSwings.lows.length - 2];
    const gL2 = gSwings.lows[gSwings.lows.length - 1];
    const oH1 = oSwings.highs[oSwings.highs.length - 2];
    const oH2 = oSwings.highs[oSwings.highs.length - 1];
    if (gL2.price > gL1.price && oH2.price > oH1.price) {
      return {
        pair: `XAU vs ${otherName}`,
        signal: 'BULLISH_SMT',
        detailTh: `Bullish Swing SMT: DXY ทำ Swing High สูงขึ้น แต่ทองยก Swing Low (สัญญาณรับซื้อแฝง)`
      };
    }
  }

  return {
    pair: `XAU vs ${otherName}`,
    signal: 'ALIGNED',
    detailTh: `ทองและ DXY วิ่งสวนทางกันตามปกติ (ยังไม่เกิด Inverse SMT Divergence)`
  };
}

/**
 * Compute IPDA Lookback Dealing Range (20, 40, 60 trading days) & PD Array position
 */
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

  // OTE (Optimal Trade Entry: 61.8% - 79% retracement)
  const bullOteTop = round(high - range * 0.618, 2);
  const bullOteBottom = round(high - range * 0.79, 2);
  const bearOteBottom = round(low + range * 0.618, 2);
  const bearOteTop = round(low + range * 0.79, 2);

  return {
    days,
    high: round(high, 2),
    low: round(low, 2),
    eq: round(eq, 2),
    positionPct: round(positionPct, 1),
    zone,
    zoneTh,
    bullOteZone: [bullOteBottom, bullOteTop],
    bearOteZone: [bearOteBottom, bearOteTop]
  };
}

export function analyzeIctStructure(marketData) {
  const { quotes, series } = marketData;
  const spotPrice = quotes.xauSpot ?? quotes.goldFutures;
  const spotOffset = quotes.efpSpread ?? 0; // Calibrate GC=F levels cleanly to Spot XAUUSD!

  const gold1d = series.gold1d || [];
  const gold1h = series.gold1h || [];
  const gold15m = series.gold15m || [];
  const gold4h = resampleTo4H(gold1h);

  const atr14 = computeATR(gold1d, 14);

  // Previous Day High / Low (PDH / PDL) & Weekly High / Low (PWH / PWL)
  const prevDay = gold1d.length >= 2 ? gold1d[gold1d.length - 2] : null;
  const pdh = prevDay ? round(prevDay.high - spotOffset, 2) : null;
  const pdl = prevDay ? round(prevDay.low - spotOffset, 2) : null;
  const pdeq = pdh != null && pdl != null ? round((pdh + pdl) / 2, 2) : null;

  // Previous 5 trading days ~ Previous Week Liquidity
  const prevWeekSlice = gold1d.slice(-7, -1);
  const pwh = prevWeekSlice.length ? round(Math.max(...prevWeekSlice.map((c) => c.high)) - spotOffset, 2) : null;
  const pwl = prevWeekSlice.length ? round(Math.min(...prevWeekSlice.map((c) => c.low)) - spotOffset, 2) : null;

  // IPDA 20 / 40 / 60-day Dealing Ranges
  const ipda20 = computeIpdaRange(gold1d, 20, spotPrice, spotOffset);
  const ipda40 = computeIpdaRange(gold1d, 40, spotPrice, spotOffset);
  const ipda60 = computeIpdaRange(gold1d, 60, spotPrice, spotOffset);

  // HTF Daily Order Flow
  const closes1d = gold1d.map((c) => c.close - spotOffset);
  const ema20 = computeEMA(closes1d, 20);
  const ema50 = computeEMA(closes1d, 50);
  const last5 = gold1d.slice(-5);
  const bullDays5 = last5.filter((c) => c.close > c.open).length;

  let htfOrderFlow = 'NEUTRAL';
  let htfOrderFlowTh = 'โครงสร้าง Daily แกว่งตัวในกรอบ (Consolidation)';
  if (spotPrice > ema20 && ema20 > ema50) {
    htfOrderFlow = 'BULLISH';
    htfOrderFlowTh = 'Daily Order Flow ขาขึ้นชัด (ราคาอยู่เหนือ EMA20 > EMA50)';
  } else if (spotPrice < ema20 && ema20 < ema50) {
    htfOrderFlow = 'BEARISH';
    htfOrderFlowTh = 'Daily Order Flow ขาลงชัด (ราคาอยู่ใต้ EMA20 < EMA50)';
  } else if (spotPrice > ema20) {
    htfOrderFlow = 'MILD_BULLISH';
    htfOrderFlowTh = 'Daily ฟื้นตัวเหนือ EMA20 (มีแรงซื้อระยะสั้น)';
  } else if (spotPrice < ema20) {
    htfOrderFlow = 'MILD_BEARISH';
    htfOrderFlowTh = 'Daily พักตัวใต้ EMA20 (ระวังแรงขายระยะสั้น)';
  }

  // Session Ranges, NY Midnight Open, Judas Swings
  const sessions = extractSessionMetrics(gold15m, spotOffset);

  // Asian Range Volatility check vs Daily ATR
  let asianVolatilityNote = null;
  if (sessions.asian && atr14) {
    const ratio = sessions.asian.range / atr14;
    if (ratio < 0.22) {
      asianVolatilityNote = {
        ratio: round(ratio, 2),
        status: 'COMPRESSED',
        noteTh: `Asian Range แคบมาก (${sessions.asian.range} จุด ≈ ${Math.round(ratio * 100)}% ของ ATR) — โอกาสเกิด Expansion แรงช่วง London/NY สูง!`
      };
    } else if (ratio > 0.65) {
      asianVolatilityNote = {
        ratio: round(ratio, 2),
        status: 'EXTENDED',
        noteTh: `Asian Range กว้างผิดปกติ (${sessions.asian.range} จุด ≈ ${Math.round(ratio * 100)}% ของ ATR) — ระวัง London/NY ออกข้างหรือกลับตัว`
      };
    } else {
      asianVolatilityNote = {
        ratio: round(ratio, 2),
        status: 'NORMAL',
        noteTh: `Asian Range ปกติ (${sessions.asian.range} จุด ≈ ${Math.round(ratio * 100)}% ของ ATR)`
      };
    }
  }

  // Power of 3 (AMD) position vs NY Midnight Open
  let midnightRelation = 'UNKNOWN';
  let midnightRelationTh = 'ยังไม่เปิดช่วง NY Midnight Open';
  if (sessions.midnightOpen != null) {
    const diff = round(spotPrice - sessions.midnightOpen, 2);
    if (diff > 2) {
      midnightRelation = 'ABOVE_MIDNIGHT';
      midnightRelationTh = `ราคาอยู่เหนือ NY Midnight Open (+${diff}) — โซน Premium ของวัน (สาย Sell รอ Sweep/MSS, สาย Buy ระวังไล่ราคา)`;
    } else if (diff < -2) {
      midnightRelation = 'BELOW_MIDNIGHT';
      midnightRelationTh = `ราคาอยู่ใต้ NY Midnight Open (${diff}) — โซน Discount ของวัน (เหมาะสำหรับ Buy-side AMD หาก Bias ใหญ่ขึ้น)`;
    } else {
      midnightRelation = 'AT_MIDNIGHT';
      midnightRelationTh = `ราคาเกาะบริเวณ NY Midnight Open (${sessions.midnightOpen}) — จุดชี้ชะตา Power of 3`;
    }
  }

  // Unmitigated FVGs (Daily & H4)
  const dailyFvgs = detectActiveFVGs(gold1d, '1D', spotOffset, 0.002);
  const h4Fvgs = detectActiveFVGs(gold4h, '4H', spotOffset, 0.0012);

  // ICT SMT Divergence (Gold vs Silver & Gold vs DXY)
  const smtSilver = detectSmtDivergence(gold1h, series.silver1h, 'XAG (Silver)', 'POSITIVE');
  const smtDxy = detectSmtDivergence(gold1h, series.dxy1h, 'DXY', 'INVERSE');

  // Build Buy-Side Liquidity (BSL) & Sell-Side Liquidity (SSL) Ladder
  const bslCandidates = [
    sessions.asian?.high ? { label: 'Asian High', price: sessions.asian.high } : null,
    sessions.london?.high ? { label: 'London High', price: sessions.london.high } : null,
    pdh ? { label: 'PDH (Prev Day High)', price: pdh } : null,
    pwh ? { label: 'PWH (Prev Week High)', price: pwh } : null,
    ipda20?.high ? { label: 'IPDA 20D High', price: ipda20.high } : null,
    ...h4Fvgs.bearish.map((f) => ({ label: `4H Bearish FVG (CE)`, price: f.ce })),
    ...dailyFvgs.bearish.map((f) => ({ label: `1D Bearish FVG (CE)`, price: f.ce }))
  ]
    .filter((x) => x && x.price > spotPrice + 1.5)
    .sort((a, b) => a.price - b.price);

  const sslCandidates = [
    sessions.asian?.low ? { label: 'Asian Low', price: sessions.asian.low } : null,
    sessions.london?.low ? { label: 'London Low', price: sessions.london.low } : null,
    pdl ? { label: 'PDL (Prev Day Low)', price: pdl } : null,
    pwl ? { label: 'PWL (Prev Week Low)', price: pwl } : null,
    ipda20?.low ? { label: 'IPDA 20D Low', price: ipda20.low } : null,
    ...h4Fvgs.bullish.map((f) => ({ label: `4H Bullish FVG (CE)`, price: f.ce })),
    ...dailyFvgs.bullish.map((f) => ({ label: `1D Bullish FVG (CE)`, price: f.ce }))
  ]
    .filter((x) => x && x.price < spotPrice - 1.5)
    .sort((a, b) => b.price - a.price);

  return {
    spotCalibrated: true,
    efpOffsetUsed: spotOffset,
    spotPrice: round(spotPrice, 2),
    atr14: round(atr14, 2),
    htfOrderFlow,
    htfOrderFlowTh,
    ema20: round(ema20, 2),
    ema50: round(ema50, 2),
    bullDaysLast5: bullDays5,
    keyLevels: {
      midnightOpen: sessions.midnightOpen,
      ny830Open: sessions.ny830Open,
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
    ipda: {
      d20: ipda20,
      d40: ipda40,
      d60: ipda60
    },
    fvgs: {
      daily: dailyFvgs,
      h4: h4Fvgs
    },
    smt: {
      goldSilver: smtSilver,
      goldDxy: smtDxy
    },
    liquidityLadder: {
      bsl: bslCandidates.slice(0, 5),
      ssl: sslCandidates.slice(0, 5)
    }
  };
}
