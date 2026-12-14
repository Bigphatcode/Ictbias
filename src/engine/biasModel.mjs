import { GOLD_SEASONALITY, NASDAQ_SEASONALITY, NQ_PILLAR_WEIGHTS, PILLAR_WEIGHTS } from '../config.mjs';
import { round } from '../fetchers/market.mjs';
import { getZonedParts } from '../timezone.mjs';

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function signalFromScore(score, threshold = 0.75) {
  if (score >= threshold) return 'BULLISH';
  if (score <= -threshold) return 'BEARISH';
  return 'NEUTRAL';
}

function classifyBiasVerdict(rawTotalScore, seekAndDestroyActive) {
  let bias = 'NEUTRAL';
  let biasTh = 'NEUTRAL (ออกข้าง / รอการกวาดสภาพคล่อง)';
  let conviction = 'LOW';
  let colorHex = '#F59E0B';
  let discordColor = 0xf59e0b;

  if (rawTotalScore >= 26) {
    bias = 'STRONG_BULLISH';
    biasTh = 'STRONG BULLISH (เน้นหน้า Buy โซน Discount)';
    conviction = 'HIGH';
    colorHex = '#10B981';
    discordColor = 0x10b981;
  } else if (rawTotalScore >= 10) {
    bias = 'BULLISH';
    biasTh = 'LEAN BULLISH (เอียงขึ้น — รอ Sweep / ย่อรับ)';
    conviction = 'MODERATE';
    colorHex = '#34D399';
    discordColor = 0x34d399;
  } else if (rawTotalScore <= -26) {
    bias = 'STRONG_BEARISH';
    biasTh = 'STRONG BEARISH (เน้นหน้า Sell โซน Premium)';
    conviction = 'HIGH';
    colorHex = '#EF4444';
    discordColor = 0xef4444;
  } else if (rawTotalScore <= -10) {
    bias = 'BEARISH';
    biasTh = 'LEAN BEARISH (เอียงลง — รอ Sweep / เด้งขาย)';
    conviction = 'MODERATE';
    colorHex = '#F87171';
    discordColor = 0xf87171;
  }

  if (seekAndDestroyActive && conviction === 'HIGH') {
    conviction = 'GATED (WAIT NEWS/SWEEP)';
  } else if (seekAndDestroyActive) {
    conviction = 'LOW — SEEK & DESTROY';
  }

  return { bias, biasTh, conviction, colorHex, discordColor };
}

function pickDolAndInvalidation(rawTotalScore, ictObj) {
  const isBull = rawTotalScore >= 0;
  const fallbackMove = (ictObj.atr14 || ictObj.spotPrice * 0.01) * 0.5;
  const primaryDOL = isBull
    ? ictObj.liquidityLadder.bsl[0] || { label: 'New Swing High', price: round(ictObj.spotPrice + fallbackMove, 2) }
    : ictObj.liquidityLadder.ssl[0] || { label: 'New Swing Low', price: round(ictObj.spotPrice - fallbackMove, 2) };
  const secondaryDOL = isBull
    ? ictObj.liquidityLadder.bsl[1] || null
    : ictObj.liquidityLadder.ssl[1] || null;
  const invalidationLevel = isBull
    ? ictObj.liquidityLadder.ssl[0] || { label: 'Key Sell-Side Support', price: round(ictObj.spotPrice - fallbackMove * 1.1, 2) }
    : ictObj.liquidityLadder.bsl[0] || { label: 'Key Buy-Side Resistance', price: round(ictObj.spotPrice + fallbackMove * 1.1, 2) };
  return { primaryDOL, secondaryDOL, invalidationLevel };
}

/**
 * XAUUSD 5-Pillar Statistical + ICT Bias Model (-100 to +100)
 */
export function computeBiasModel({ market, fred, cot, calendar, news, ict, now = new Date() }) {
  const q = market.quotes;
  const factors = [];

  // PILLAR 1: MACRO & OPPORTUNITY COST (±30)
  const real5d = fred.realYield10y?.change5dBps;
  const real20d = fred.realYield10y?.change20dBps;
  let sRealYield = 0;
  if (real5d != null || real20d != null) {
    const combinedBps = (real5d ?? 0) * 0.65 + (real20d ?? 0) * 0.35;
    sRealYield = clamp((-combinedBps / 15) * 10, -10, 10);
  }
  factors.push({
    pillar: 'macro',
    name: 'US 10Y Real Yield (TIPS)',
    valueText: fred.realYield10y?.value != null ? `${fred.realYield10y.value}% (5D: ${real5d > 0 ? '+' : ''}${real5d ?? 0} bps)` : 'N/A',
    score: round(sRealYield, 1),
    maxScore: 10,
    signal: signalFromScore(sRealYield, 1.5),
    reasonTh: sRealYield >= 1.5 ? 'Real Yield ลดลง → ต้นทุนถือทองลด หนุน XAUUSD' : sRealYield <= -1.5 ? 'Real Yield พุ่งขึ้น → กดดันทองคำ' : 'Real Yield ทรงตัว'
  });

  const tnx1dBps = q.us10y?.intradayChangeBps ?? (q.us10y?.change1d != null ? q.us10y.change1d * 100 : 0);
  const tnx5dPct = q.us10y?.change5dPct ?? 0;
  const sUs10y = clamp((-tnx1dBps / 10) * 5 + (-tnx5dPct / 4) * 3, -8, 8);
  factors.push({
    pillar: 'macro',
    name: 'US 10Y Treasury Yield',
    valueText: q.us10y?.price != null ? `${q.us10y.price}% (Intraday: ${tnx1dBps > 0 ? '+' : ''}${tnx1dBps} bps)` : 'N/A',
    score: round(sUs10y, 1),
    maxScore: 8,
    signal: signalFromScore(sUs10y, 1.2),
    reasonTh: sUs10y >= 1.2 ? 'บอนด์ยีลด์ 10 ปีอ่อนตัว → บวกต่อทองคำ' : sUs10y <= -1.2 ? 'บอนด์ยีลด์ 10 ปีดีดขึ้น → กดดันทองคำ' : 'บอนด์ยีลด์แกว่งในกรอบ'
  });

  const dxy1d = q.dxy?.change1dPct ?? 0;
  const dxy5d = q.dxy?.change5dPct ?? 0;
  let sDxy = clamp((-dxy1d / 0.65) * 4.5 + (-dxy5d / 1.5) * 2.5, -7, 7);
  if (q.dxy?.aboveEma20 === false) sDxy += 1;
  else if (q.dxy?.aboveEma20 === true) sDxy -= 1;
  sDxy = clamp(sDxy, -8, 8);
  factors.push({
    pillar: 'macro',
    name: 'US Dollar Index (DXY)',
    valueText: q.dxy?.price != null ? `${q.dxy.price} (1D: ${dxy1d > 0 ? '+' : ''}${dxy1d}%, 5D: ${dxy5d > 0 ? '+' : ''}${dxy5d}%)` : 'N/A',
    score: round(sDxy, 1),
    maxScore: 8,
    signal: signalFromScore(sDxy, 1.2),
    reasonTh: sDxy >= 1.2 ? 'ดอลลาร์อ่อนค่า → หนุนฝั่ง Buy ทองคำ' : sDxy <= -1.2 ? 'ดอลลาร์แข็งค่า → กดดันทองคำ' : 'DXY แกว่งออกข้าง'
  });

  const be5d = fred.breakeven10y?.change5dBps ?? 0;
  const dgs2_5d = fred.nominal2y?.change5dBps ?? 0;
  const sCurve = clamp((be5d / 8) * 2 + (-dgs2_5d / 12) * 2, -4, 4);
  factors.push({
    pillar: 'macro',
    name: 'Breakeven Inflation & US2Y',
    valueText: `BE10Y: ${fred.breakeven10y?.value ?? '-'}% | US2Y: ${fred.nominal2y?.value ?? '-'}%`,
    score: round(sCurve, 1),
    maxScore: 4,
    signal: signalFromScore(sCurve, 0.8),
    reasonTh: sCurve >= 0.8 ? 'คาดการณ์เงินเฟ้อเพิ่ม / US2Y ลดลง → หนุนทอง' : sCurve <= -0.8 ? 'US2Y พุ่งขึ้น → กดดันทอง' : 'ส่วนต่างดอกเบี้ยระยะสั้นทรงตัว'
  });

  // PILLAR 2: ICT STRUCTURE (±30)
  let sHtf = 0;
  if (ict.htfOrderFlow === 'BULLISH') sHtf = 7;
  else if (ict.htfOrderFlow === 'MILD_BULLISH') sHtf = 3.5;
  else if (ict.htfOrderFlow === 'BEARISH') sHtf = -7;
  else if (ict.htfOrderFlow === 'MILD_BEARISH') sHtf = -3.5;
  if (ict.bullDaysLast5 >= 4) sHtf += 1;
  else if (ict.bullDaysLast5 <= 1) sHtf -= 1;
  sHtf = clamp(sHtf, -8, 8);
  factors.push({
    pillar: 'ict',
    name: 'HTF Daily Order Flow',
    valueText: `${ict.htfOrderFlow} (EMA20: ${ict.ema20})`,
    score: round(sHtf, 1),
    maxScore: 8,
    signal: signalFromScore(sHtf, 1.5),
    reasonTh: ict.htfOrderFlowTh
  });

  let sMidnight = 0;
  if (ict.midnightRelation === 'ABOVE_MIDNIGHT') sMidnight = sHtf >= 0 ? 3.5 : -2.5;
  else if (ict.midnightRelation === 'BELOW_MIDNIGHT') sMidnight = sHtf <= 0 ? -3.5 : 2.5;
  if (ict.keyLevels.pdeq != null && ict.spotPrice != null) sMidnight += ict.spotPrice > ict.keyLevels.pdeq ? 1.5 : -1.5;
  sMidnight = clamp(sMidnight, -6, 6);
  factors.push({
    pillar: 'ict',
    name: 'Power of 3 (NY Midnight Open)',
    valueText: `Midnight: ${ict.keyLevels.midnightOpen ?? '-'} | PDEQ: ${ict.keyLevels.pdeq ?? '-'}`,
    score: round(sMidnight, 1),
    maxScore: 6,
    signal: signalFromScore(sMidnight, 1),
    reasonTh: ict.midnightRelationTh
  });

  let sIpda = 0;
  const pos20 = ict.ipda?.d20?.positionPct;
  const pos60 = ict.ipda?.d60?.positionPct;
  if (pos20 != null) {
    if (pos20 < 35) sIpda += 4;
    else if (pos20 < 50) sIpda += 2;
    else if (pos20 > 85) sIpda -= 3.5;
    else if (pos20 > 65) sIpda -= 1.5;
  }
  if (pos60 != null) {
    if (pos60 < 40) sIpda += 2;
    else if (pos60 > 85) sIpda -= 1.5;
  }
  sIpda = clamp(sIpda, -6, 6);
  factors.push({
    pillar: 'ict',
    name: 'IPDA 20/40/60D Matrix',
    valueText: `20D: ${pos20 ?? '-'}% | 60D: ${pos60 ?? '-'}%`,
    score: round(sIpda, 1),
    maxScore: 6,
    signal: signalFromScore(sIpda, 1),
    reasonTh: ict.ipda?.d20?.zoneTh || 'ประเมินกรอบ IPDA'
  });

  let sLiqFvg = 0;
  for (const sw of ict.sessions.sweeps || []) {
    if (sw.direction === 'BULLISH') sLiqFvg += 4.5;
    else if (sw.direction === 'BEARISH') sLiqFvg -= 4.5;
  }
  const bullFvgCount = ict.fvgs.daily.bullish.length * 1.5 + ict.fvgs.h4.bullish.length;
  const bearFvgCount = ict.fvgs.daily.bearish.length * 1.5 + ict.fvgs.h4.bearish.length;
  sLiqFvg += clamp((bullFvgCount - bearFvgCount) * 1.4, -4.5, 4.5);
  sLiqFvg = clamp(sLiqFvg, -10, 10);
  factors.push({
    pillar: 'ict',
    name: 'Liquidity Sweeps & FVGs',
    valueText: `Sweeps: ${ict.sessions.sweeps?.length || 0} | Bull FVG: ${ict.fvgs.daily.bullish.length + ict.fvgs.h4.bullish.length} | Bear FVG: ${ict.fvgs.daily.bearish.length + ict.fvgs.h4.bearish.length}`,
    score: round(sLiqFvg, 1),
    maxScore: 10,
    signal: signalFromScore(sLiqFvg, 1.5),
    reasonTh: ict.sessions.sweeps?.length ? ict.sessions.sweeps.map((s) => s.labelTh).join(' | ') : 'ประเมินจากโซน FVG ค้างบน 1D/4H'
  });

  // PILLAR 3: INTERMARKET & SMT (±15)
  let sSmtSilver = 0;
  if (ict.smt.goldSilver.signal === 'BULLISH_SMT') sSmtSilver = 5.5;
  else if (ict.smt.goldSilver.signal === 'BEARISH_SMT') sSmtSilver = -5.5;
  else if (q.silver?.change1dPct != null) sSmtSilver = clamp((q.silver.change1dPct / 2.5) * 2.5, -2.5, 2.5);
  factors.push({
    pillar: 'intermarket',
    name: 'ICT SMT: XAU vs XAG',
    valueText: `${ict.smt.goldSilver.signal} (GSR: ${q.goldSilverRatio ?? '-'})`,
    score: round(sSmtSilver, 1),
    maxScore: 6,
    signal: signalFromScore(sSmtSilver, 1.2),
    reasonTh: ict.smt.goldSilver.detailTh
  });

  let sSmtDxy = 0;
  if (ict.smt.goldDxy.signal === 'BULLISH_SMT') sSmtDxy = 5;
  else if (ict.smt.goldDxy.signal === 'BEARISH_SMT') sSmtDxy = -5;
  factors.push({
    pillar: 'intermarket',
    name: 'ICT Inverse SMT: XAU vs DXY',
    valueText: ict.smt.goldDxy.signal,
    score: round(sSmtDxy, 1),
    maxScore: 5,
    signal: signalFromScore(sSmtDxy, 1),
    reasonTh: ict.smt.goldDxy.detailTh
  });

  let sCross = 0;
  if (q.gdxGldSpread5d != null) sCross += clamp((q.gdxGldSpread5d / 4) * 2, -2, 2);
  if (q.usdjpy?.change1dPct != null) sCross += clamp((-q.usdjpy.change1dPct / 1.2) * 1.2, -1.2, 1.2);
  if (q.usdcny?.change5dPct != null) sCross += clamp((q.usdcny.change5dPct / 1.0) * 0.8, -0.8, 0.8);
  sCross = clamp(sCross, -4, 4);
  factors.push({
    pillar: 'intermarket',
    name: 'Miners (GDX/GLD) & FX',
    valueText: `GDX-GLD 5D: ${q.gdxGldSpread5d > 0 ? '+' : ''}${q.gdxGldSpread5d ?? '-'}% | USDJPY: ${q.usdjpy?.price ?? '-'}`,
    score: round(sCross, 1),
    maxScore: 4,
    signal: signalFromScore(sCross, 0.8),
    reasonTh: sCross >= 0.8 ? 'เหมืองทองแข็งกว่าทอง / เยนแข็งช่วยหนุนทอง' : sCross <= -0.8 ? 'เหมืองทองอ่อนกว่าทอง / USDJPY พุ่ง' : 'สินทรัพย์ข้างเคียงเป็นกลาง'
  });

  // PILLAR 4: POSITIONING & FLOWS (±15)
  let sCot = 0;
  if (cot?.managedMoney?.cotIndex52w != null) {
    const mmIdx = cot.managedMoney.cotIndex52w;
    const mmChg = cot.managedMoney.wowChange || 0;
    const commIdx = cot.commercials?.cotIndex26w ?? 50;
    const commChg = cot.commercials?.wowChange || 0;
    sCot += clamp((mmChg / 20000) * 4, -4, 4);
    sCot += clamp(((commIdx - 50) / 50) * 3.5, -3.5, 3.5);
    if (commChg > 5000) sCot += 1.5;
    else if (commChg < -5000) sCot -= 1.5;
    if (mmIdx >= 90) sCot -= 3.5;
    else if (mmIdx <= 12) sCot += 3.5;
  }
  sCot = clamp(sCot, -10, 10);
  factors.push({
    pillar: 'positioning',
    name: 'CFTC COT (Smart Money)',
    valueText: cot?.reportDate ? `MM 52W: ${cot.managedMoney.cotIndex52w}% | Comm 26W: ${cot.commercials.cotIndex26w}%` : 'N/A',
    score: round(sCot, 1),
    maxScore: 10,
    signal: signalFromScore(sCot, 1.5),
    reasonTh: cot?.regimeTh || 'รอข้อมูลรายงาน COT'
  });

  let sFlow = 0;
  if (q.gld?.flowProxy) {
    sFlow += q.gld.flowProxy.netFlowBias === 'INFLOW' ? 2.5 : -2.5;
    if (q.gld.flowProxy.volRatio5v20 > 1.15) sFlow *= 1.3;
  }
  if (q.efpSpread != null) {
    if (q.efpSpread > 25) sFlow += 1.2;
    else if (q.efpSpread < -5) sFlow -= 1.2;
  }
  sFlow = clamp(sFlow, -5, 5);
  factors.push({
    pillar: 'positioning',
    name: 'GLD ETF Flow & EFP',
    valueText: `GLD: ${q.gld?.flowProxy?.netFlowBias ?? '-'} | EFP: ${q.efpSpread != null ? `${q.efpSpread > 0 ? '+' : ''}${q.efpSpread}` : '-'}`,
    score: round(sFlow, 1),
    maxScore: 5,
    signal: signalFromScore(sFlow, 1),
    reasonTh: sFlow >= 1 ? 'ฟันด์โฟลว์ GLD ไหลเข้า + EFP แข็งแกร่ง' : sFlow <= -1 ? 'ฟันด์โฟลว์ GLD ชะลอ/ไหลออก' : 'ฟันด์โฟลว์ ETF ทรงตัว'
  });

  // PILLAR 5: RISK REGIME & SEASONALITY (±10)
  let sVix = 0;
  let dashForCashWarning = false;
  const vix = q.vix?.price;
  const vix1d = q.vix?.change1dPct ?? 0;
  const spx1d = q.spx?.change1dPct ?? 0;
  if (vix != null) {
    if (vix >= 35 && spx1d <= -2.5) {
      dashForCashWarning = true;
      sVix = -3.0;
    } else if (vix >= 20 && vix < 35) {
      sVix = vix1d > 0 ? 4.0 : 2.0;
    } else if (vix >= 15 && vix1d > 5) {
      sVix = 2.5;
    } else if (vix < 14 && spx1d > 0.6) {
      sVix = -2.0;
    }
  }
  if (news?.netTone === 'BULLISH') sVix += 1.0;
  else if (news?.netTone === 'BEARISH') sVix -= 1.0;
  sVix = clamp(sVix, -5, 5);
  factors.push({
    pillar: 'riskRegime',
    name: 'VIX Regime & News Catalyst',
    valueText: `VIX: ${vix ?? '-'} (${vix1d > 0 ? '+' : ''}${vix1d}%) | News: ${news?.netTone ?? 'MIXED'}`,
    score: round(sVix, 1),
    maxScore: 5,
    signal: signalFromScore(sVix, 1),
    reasonTh: dashForCashWarning ? '⚠️ DASH FOR CASH: VIX > 35 ระวังขายทองเติม Margin!' : sVix >= 1 ? 'Safe-Haven Bid หนุนทองคำ' : sVix <= -1 ? 'ตลาด Risk-On สูง ลดแรงซื้อทอง' : 'ความเสี่ยงตลาดปกติ'
  });

  const wti5d = q.wti?.change5dPct ?? 0;
  const cu5d = q.copper?.change5dPct ?? 0;
  const sCommod = clamp((wti5d / 6) * 1.8 + (-cu5d / 6) * 1.2, -3, 3);
  factors.push({
    pillar: 'riskRegime',
    name: 'WTI Crude & Copper Pulse',
    valueText: `WTI 5D: ${wti5d > 0 ? '+' : ''}${wti5d}% | Cu 5D: ${cu5d > 0 ? '+' : ''}${cu5d}%`,
    score: round(sCommod, 1),
    maxScore: 3,
    signal: signalFromScore(sCommod, 0.7),
    reasonTh: sCommod >= 0.7 ? 'น้ำมันดีด/ทองแดงชะลอ → แรงกดดันเงินเฟ้อหนุนทอง' : sCommod <= -0.7 ? 'Reflation Risk-On ลดความน่าสนใจทอง' : 'สินค้าโภคภัณฑ์สมดุล'
  });

  const monthNum = getZonedParts(now, 'America/New_York').month;
  const season = GOLD_SEASONALITY[monthNum] || { score: 0, label: 'Neutral' };
  factors.push({
    pillar: 'riskRegime',
    name: '20-Year Gold Seasonality',
    valueText: `Month ${monthNum}: ${season.score > 0 ? '+' : ''}${season.score}`,
    score: season.score,
    maxScore: 2,
    signal: signalFromScore(season.score, 0.7),
    reasonTh: `สถิติฤดูกาล: ${season.label}`
  });

  const pillarTotals = { macro: 0, ict: 0, intermarket: 0, positioning: 0, riskRegime: 0 };
  for (const f of factors) pillarTotals[f.pillar] = round(pillarTotals[f.pillar] + f.score, 1);

  const rawTotalScore = round(Object.values(pillarTotals).reduce((a, b) => a + b, 0), 1);
  const htfScore = round(
    (pillarTotals.macro / PILLAR_WEIGHTS.macro) * 45 +
    (sHtf / 8) * 25 +
    (pillarTotals.positioning / PILLAR_WEIGHTS.positioning) * 20 +
    (pillarTotals.riskRegime / PILLAR_WEIGHTS.riskRegime) * 10,
    1
  );
  const sessionScore = round(
    (pillarTotals.ict / PILLAR_WEIGHTS.ict) * 50 +
    (pillarTotals.intermarket / PILLAR_WEIGHTS.intermarket) * 25 +
    ((sUs10y + sDxy) / 16) * 25,
    1
  );

  const seekAndDestroyActive = Boolean(
    calendar?.seekAndDestroyWarning ||
    dashForCashWarning ||
    ict.sessions.sweeps?.some((s) => s.type === 'SEEK_AND_DESTROY_SWEEP')
  );
  const verdict = classifyBiasVerdict(rawTotalScore, seekAndDestroyActive);
  const targets = pickDolAndInvalidation(rawTotalScore, ict);

  return {
    totalScore: rawTotalScore,
    htfScore,
    sessionScore,
    alignedHtfSession: (htfScore >= 8 && sessionScore >= 8) || (htfScore <= -8 && sessionScore <= -8),
    ...verdict,
    seekAndDestroyActive,
    dashForCashWarning,
    pillarTotals,
    pillarWeights: PILLAR_WEIGHTS,
    ...targets,
    factors
  };
}

/**
 * NASDAQ (US100 / NQ=F) 5-Pillar Statistical + ICT Bias Model (-100 to +100)
 */
export function computeNasdaqBiasModel({ market, fred, calendar, news, nqIct, now = new Date() }) {
  const q = market.quotes;
  const factors = [];

  // PILLAR 1: RATES & VALUATION (±30) — Long-duration Tech equities are highly sensitive to US10Y & Real Yields!
  const real5d = fred.realYield10y?.change5dBps ?? 0;
  const sReal = clamp((-real5d / 14) * 10, -10, 10);
  factors.push({
    pillar: 'ratesMacro',
    name: 'US 10Y Real Yield (Tech Valuation)',
    valueText: `${fred.realYield10y?.value ?? '-'}% (5D: ${real5d > 0 ? '+' : ''}${real5d} bps)`,
    score: round(sReal, 1),
    maxScore: 10,
    signal: signalFromScore(sReal, 1.5),
    reasonTh: sReal >= 1.5 ? 'Real Yield ลง → ลด Discount Rate หนุน Valuation หุ้น Tech/NASDAQ' : sReal <= -1.5 ? 'Real Yield พุ่ง → กดดัน P/E หุ้น Tech หนัก' : 'Real Yield ทรงตัว'
  });

  const tnx1dBps = q.us10y?.intradayChangeBps ?? 0;
  const tnx5dPct = q.us10y?.change5dPct ?? 0;
  const sUs10y = clamp((-tnx1dBps / 9) * 6 + (-tnx5dPct / 4) * 4, -10, 10);
  factors.push({
    pillar: 'ratesMacro',
    name: 'US 10Y Nominal Yield',
    valueText: `${q.us10y?.price ?? '-'}% (Intraday: ${tnx1dBps > 0 ? '+' : ''}${tnx1dBps} bps)`,
    score: round(sUs10y, 1),
    maxScore: 10,
    signal: signalFromScore(sUs10y, 1.5),
    reasonTh: sUs10y >= 1.5 ? 'ยีลด์ 10 ปีปรับลด → ผลดีโดยตรงต่อ NASDAQ' : sUs10y <= -1.5 ? 'ยีลด์ 10 ปีดีดแรง → กดดันหุ้น Growth/NASDAQ' : 'ยีลด์ทรงตัว'
  });

  const dxy1d = q.dxy?.change1dPct ?? 0;
  const dgs2_5d = fred.nominal2y?.change5dBps ?? 0;
  const sUsd2y = clamp((-dxy1d / 0.8) * 5 + (-dgs2_5d / 12) * 5, -10, 10);
  factors.push({
    pillar: 'ratesMacro',
    name: 'DXY & US2Y Policy Rate',
    valueText: `DXY: ${q.dxy?.price ?? '-'} (${dxy1d > 0 ? '+' : ''}${dxy1d}%) | US2Y: ${fred.nominal2y?.value ?? '-'}%`,
    score: round(sUsd2y, 1),
    maxScore: 10,
    signal: signalFromScore(sUsd2y, 1.5),
    reasonTh: sUsd2y >= 1.5 ? 'ดอลลาร์/US2Y อ่อน → สภาพคล่องผ่อนคลาย หนุน NASDAQ' : sUsd2y <= -1.5 ? 'ดอลลาร์/US2Y ตึงตัว → กดดันรายได้ต่างประเทศของ Big Tech' : 'ดอลลาร์และดอกเบี้ยสั้นทรงตัว'
  });

  // PILLAR 2: ICT NQ STRUCTURE (±30)
  let sHtf = 0;
  if (nqIct.htfOrderFlow === 'BULLISH') sHtf = 7;
  else if (nqIct.htfOrderFlow === 'MILD_BULLISH') sHtf = 3.5;
  else if (nqIct.htfOrderFlow === 'BEARISH') sHtf = -7;
  else if (nqIct.htfOrderFlow === 'MILD_BEARISH') sHtf = -3.5;
  if (nqIct.bullDaysLast5 >= 4) sHtf += 1;
  else if (nqIct.bullDaysLast5 <= 1) sHtf -= 1;
  sHtf = clamp(sHtf, -8, 8);
  factors.push({
    pillar: 'ict',
    name: 'NQ HTF Daily Order Flow',
    valueText: `${nqIct.htfOrderFlow} (EMA20: ${nqIct.ema20})`,
    score: round(sHtf, 1),
    maxScore: 8,
    signal: signalFromScore(sHtf, 1.5),
    reasonTh: nqIct.htfOrderFlowTh
  });

  let sMidnight = 0;
  if (nqIct.midnightRelation === 'ABOVE_MIDNIGHT') sMidnight = sHtf >= 0 ? 3.5 : -2.5;
  else if (nqIct.midnightRelation === 'BELOW_MIDNIGHT') sMidnight = sHtf <= 0 ? -3.5 : 2.5;
  if (nqIct.keyLevels.pdeq != null && nqIct.spotPrice != null) sMidnight += nqIct.spotPrice > nqIct.keyLevels.pdeq ? 1.5 : -1.5;
  sMidnight = clamp(sMidnight, -6, 6);
  factors.push({
    pillar: 'ict',
    name: 'NQ Power of 3 (Midnight & 9:30 Open)',
    valueText: `Midnight: ${nqIct.keyLevels.midnightOpen ?? '-'} | 9:30: ${nqIct.keyLevels.ny930Open ?? '-'}`,
    score: round(sMidnight, 1),
    maxScore: 6,
    signal: signalFromScore(sMidnight, 1),
    reasonTh: nqIct.midnightRelationTh
  });

  let sIpda = 0;
  const pos20 = nqIct.ipda?.d20?.positionPct;
  if (pos20 != null) {
    if (pos20 < 35) sIpda = 4.5;
    else if (pos20 < 50) sIpda = 2.0;
    else if (pos20 > 88) sIpda = -3.5;
    else if (pos20 > 70) sIpda = -1.5;
  }
  factors.push({
    pillar: 'ict',
    name: 'NQ IPDA 20/40/60D Matrix',
    valueText: `20D: ${pos20 ?? '-'}% | 60D: ${nqIct.ipda?.d60?.positionPct ?? '-'}%`,
    score: round(sIpda, 1),
    maxScore: 6,
    signal: signalFromScore(sIpda, 1),
    reasonTh: nqIct.ipda?.d20?.zoneTh || 'ประเมินกรอบ IPDA ของ NQ'
  });

  let sLiq = 0;
  for (const sw of nqIct.sessions.sweeps || []) {
    if (sw.direction === 'BULLISH') sLiq += 4.5;
    else if (sw.direction === 'BEARISH') sLiq -= 4.5;
  }
  const bullFvgs = nqIct.fvgs.daily.bullish.length * 1.5 + nqIct.fvgs.h4.bullish.length;
  const bearFvgs = nqIct.fvgs.daily.bearish.length * 1.5 + nqIct.fvgs.h4.bearish.length;
  sLiq = clamp(sLiq + clamp((bullFvgs - bearFvgs) * 1.5, -4.5, 4.5), -10, 10);
  factors.push({
    pillar: 'ict',
    name: 'NQ Liquidity Sweeps & FVGs',
    valueText: `Sweeps: ${nqIct.sessions.sweeps?.length || 0} | Bull FVG: ${nqIct.fvgs.daily.bullish.length + nqIct.fvgs.h4.bullish.length} | Bear FVG: ${nqIct.fvgs.daily.bearish.length + nqIct.fvgs.h4.bearish.length}`,
    score: round(sLiq, 1),
    maxScore: 10,
    signal: signalFromScore(sLiq, 1.5),
    reasonTh: nqIct.sessions.sweeps?.length ? nqIct.sessions.sweeps.map((s) => s.labelTh).join(' | ') : 'ประเมินจาก FVG ค้างบน 1D/4H ของ NQ'
  });

  // PILLAR 3: ICT INDEX TRIAD SMT (NQ vs ES & NQ vs YM) (±20)
  const smtEs = nqIct.smt.nqEs;
  const smtYm = nqIct.smt.nqYm;
  const sSmtEs = smtEs.signal === 'BULLISH_SMT' ? 10 : smtEs.signal === 'BEARISH_SMT' ? -10 : 0;
  const sSmtYm = smtYm.signal === 'BULLISH_SMT' ? 8 : smtYm.signal === 'BEARISH_SMT' ? -8 : 0;
  factors.push({
    pillar: 'triadSmt',
    name: 'ICT Index SMT: NQ vs ES (S&P 500)',
    valueText: smtEs.signal,
    score: round(sSmtEs, 1),
    maxScore: 12,
    signal: signalFromScore(sSmtEs, 1),
    reasonTh: smtEs.detailTh
  });
  factors.push({
    pillar: 'triadSmt',
    name: 'ICT Index SMT: NQ vs YM (Dow)',
    valueText: smtYm.signal,
    score: round(sSmtYm, 1),
    maxScore: 8,
    signal: signalFromScore(sSmtYm, 1),
    reasonTh: smtYm.detailTh
  });

  // PILLAR 4: INSTITUTIONAL FLOW & BREADTH (±10)
  let sQqq = 0;
  if (q.qqq?.flowProxy) {
    sQqq += q.qqq.flowProxy.netFlowBias === 'INFLOW' ? 3.5 : -3.5;
    if (q.qqq.flowProxy.volRatio5v20 > 1.15) sQqq *= 1.3;
  }
  sQqq = clamp(sQqq, -6, 6);
  const sRel = clamp((q.nqEsSpread5d ?? 0) * 2.5, -4, 4);
  factors.push({
    pillar: 'flowBreadth',
    name: 'QQQ Institutional Flow & NQ/ES Leadership',
    valueText: `QQQ: ${q.qqq?.flowProxy?.netFlowBias ?? '-'} | NQ-ES 5D: ${q.nqEsSpread5d > 0 ? '+' : ''}${q.nqEsSpread5d ?? '-'}%`,
    score: round(sQqq + sRel, 1),
    maxScore: 10,
    signal: signalFromScore(sQqq + sRel, 1.2),
    reasonTh: sQqq + sRel >= 1.2 ? 'เม็ดเงิน QQQ ไหลเข้าและ Tech นำตลาด (NQ แข็งกว่า ES)' : sQqq + sRel <= -1.2 ? 'QQQ มีแรงขายและหุ้น Tech อ่อนกว่าตลาดรวม' : 'กระแสเงินหุ้นเทคทรงตัว'
  });

  // PILLAR 5: RISK APPETITE, VIX & SEASONALITY (±10)
  const vix = q.vix?.price;
  const vix1d = q.vix?.change1dPct ?? 0;
  let sVixNq = 0;
  if (vix != null) {
    if (vix < 16) sVixNq += 4.5;
    else if (vix < 20) sVixNq += 1.5;
    else if (vix >= 28) sVixNq -= 6;
    else sVixNq -= 3;
    if (vix1d > 6) sVixNq -= 2;
    else if (vix1d < -5) sVixNq += 2;
  }
  if (news?.nqNetTone === 'BULLISH') sVixNq += 1.5;
  else if (news?.nqNetTone === 'BEARISH') sVixNq -= 1.5;
  sVixNq = clamp(sVixNq, -8, 8);
  factors.push({
    pillar: 'riskRegime',
    name: 'VIX Fear Gauge & Equity News',
    valueText: `VIX: ${vix ?? '-'} (${vix1d > 0 ? '+' : ''}${vix1d}%) | NQ News: ${news?.nqNetTone ?? 'MIXED'}`,
    score: round(sVixNq, 1),
    maxScore: 8,
    signal: signalFromScore(sVixNq, 1.2),
    reasonTh: sVixNq >= 1.2 ? 'VIX ต่ำ/ลดลง → บรรยากาศ Risk-On หนุน NASDAQ' : sVixNq <= -1.2 ? 'VIX สูง/ข่าวลบกดดัน → ระวังแรงขาย Risk-Off ใน NASDAQ' : 'บรรยากาศความเสี่ยงปานกลาง'
  });

  const monthNum = getZonedParts(now, 'America/New_York').month;
  const nqSeason = NASDAQ_SEASONALITY[monthNum] || { score: 0, label: 'Neutral' };
  factors.push({
    pillar: 'riskRegime',
    name: 'Nasdaq Monthly Seasonality',
    valueText: `Month ${monthNum}: ${nqSeason.score > 0 ? '+' : ''}${nqSeason.score}`,
    score: nqSeason.score,
    maxScore: 2,
    signal: signalFromScore(nqSeason.score, 0.7),
    reasonTh: `สถิติฤดูกาล NASDAQ: ${nqSeason.label}`
  });

  const pillarTotals = { ratesMacro: 0, ict: 0, triadSmt: 0, flowBreadth: 0, riskRegime: 0 };
  for (const f of factors) pillarTotals[f.pillar] = round(pillarTotals[f.pillar] + f.score, 1);

  const rawTotalScore = round(Object.values(pillarTotals).reduce((a, b) => a + b, 0), 1);
  const htfScore = round(
    (pillarTotals.ratesMacro / NQ_PILLAR_WEIGHTS.ratesMacro) * 45 +
    (sHtf / 8) * 30 +
    (pillarTotals.flowBreadth / NQ_PILLAR_WEIGHTS.flowBreadth) * 15 +
    (pillarTotals.riskRegime / NQ_PILLAR_WEIGHTS.riskRegime) * 10,
    1
  );
  const sessionScore = round(
    (pillarTotals.ict / NQ_PILLAR_WEIGHTS.ict) * 50 +
    (pillarTotals.triadSmt / NQ_PILLAR_WEIGHTS.triadSmt) * 30 +
    ((sUs10y + sUsd2y) / 20) * 20,
    1
  );

  const seekAndDestroyActive = Boolean(
    calendar?.seekAndDestroyWarning ||
    (vix != null && vix >= 35) ||
    nqIct.sessions.sweeps?.some((s) => s.type === 'SEEK_AND_DESTROY_SWEEP')
  );
  const verdict = classifyBiasVerdict(rawTotalScore, seekAndDestroyActive);
  const targets = pickDolAndInvalidation(rawTotalScore, nqIct);

  return {
    totalScore: rawTotalScore,
    htfScore,
    sessionScore,
    alignedHtfSession: (htfScore >= 8 && sessionScore >= 8) || (htfScore <= -8 && sessionScore <= -8),
    ...verdict,
    seekAndDestroyActive,
    pillarTotals,
    pillarWeights: NQ_PILLAR_WEIGHTS,
    ...targets,
    factors
  };
}

/**
 * Builds the XAUUSD vs NASDAQ Cross-Asset Impact Comparison Matrix
 * Explicitly tells the trader the Pros/Cons (ผลดี/ผลเสีย) of every macro & ICT factor on BOTH assets!
 */
export function buildCrossAssetImpactMatrix({ market, fred, cot, calendar, news, ict, nqIct, xauBias, nqBias }) {
  const q = market.quotes;
  const real5d = fred.realYield10y?.change5dBps ?? 0;
  const tnxBps = q.us10y?.intradayChangeBps ?? 0;
  const dxy1d = q.dxy?.change1dPct ?? 0;
  const vix = q.vix?.price ?? 18;
  const vix1d = q.vix?.change1dPct ?? 0;
  const wti5d = q.wti?.change5dPct ?? 0;
  const cu5d = q.copper?.change5dPct ?? 0;

  const rows = [
    {
      factor: '10Y Real Yield (TIPS)',
      value: `${fred.realYield10y?.value ?? '-'}% (5D: ${real5d > 0 ? '+' : ''}${real5d} bps)`,
      xauImpact: real5d <= -3 ? 'POSITIVE' : real5d >= 3 ? 'NEGATIVE' : 'NEUTRAL',
      xauTextTh: real5d <= -3 ? 'ผลดี: ต้นทุนถือทองลดลง' : real5d >= 3 ? 'ผลเสีย: กดดันราคาทอง' : 'กลาง: ยังไม่เปลี่ยนทิศชัด',
      nqImpact: real5d <= -3 ? 'POSITIVE' : real5d >= 3 ? 'NEGATIVE' : 'NEUTRAL',
      nqTextTh: real5d <= -3 ? 'ผลดี: หนุน Valuation หุ้น Tech' : real5d >= 3 ? 'ผลเสีย: กดดัน P/E หุ้น Growth หนัก' : 'กลาง: ทรงตัว',
      relationTh: 'วิ่งทางเดียวกัน (Real Yield ลง = บวกทั้งคู่ / พุ่ง = ลบทั้งคู่)'
    },
    {
      factor: 'US 10Y Bond Yield',
      value: `${q.us10y?.price ?? '-'}% (${tnxBps > 0 ? '+' : ''}${tnxBps} bps)`,
      xauImpact: tnxBps <= -2 ? 'POSITIVE' : tnxBps >= 2 ? 'NEGATIVE' : 'NEUTRAL',
      xauTextTh: tnxBps <= -2 ? 'ผลดี: บอนด์ยีลด์อ่อนหนุนทอง' : tnxBps >= 2 ? 'ผลเสีย: ยีลด์พุ่งกดทอง' : 'กลาง: แกว่งในกรอบ',
      nqImpact: tnxBps <= -2 ? 'POSITIVE' : tnxBps >= 2 ? 'NEGATIVE' : 'NEUTRAL',
      nqTextTh: tnxBps <= -2 ? 'ผลดี: ต้นทุนกู้ยืมลด หนุน NQ' : tnxBps >= 2 ? 'ผลเสีย: ยีลด์ดีดกดดัน NQ' : 'กลาง: รอทิศทาง',
      relationTh: 'Yield เป็นศัตรูร่วมของทั้งทองและหุ้น Tech'
    },
    {
      factor: 'US Dollar (DXY)',
      value: `${q.dxy?.price ?? '-'} (1D: ${dxy1d > 0 ? '+' : ''}${dxy1d}%)`,
      xauImpact: dxy1d <= -0.15 ? 'POSITIVE' : dxy1d >= 0.15 ? 'NEGATIVE' : 'NEUTRAL',
      xauTextTh: dxy1d <= -0.15 ? 'ผลดีมาก: ดอลลาร์อ่อนหนุน XAU ตรง ๆ' : dxy1d >= 0.15 ? 'ผลเสียมาก: ดอลลาร์แข็งกด XAU' : 'กลาง: DXY ไซด์เวย์',
      nqImpact: dxy1d <= -0.15 ? 'POSITIVE' : dxy1d >= 0.25 ? 'NEGATIVE' : 'NEUTRAL',
      nqTextTh: dxy1d <= -0.15 ? 'ผลดี: ดอลลาร์อ่อนดีต่อรายได้ Big Tech' : dxy1d >= 0.25 ? 'ผลเสีย: สภาพคล่องตึงตัว' : 'กลาง: กระทบน้อยกว่าทอง',
      relationTh: 'DXY กระทบ XAUUSD แรงกว่า NASDAQ โดยตรง'
    },
    {
      factor: 'VIX (ความกลัวตลาด)',
      value: `${vix} (1D: ${vix1d > 0 ? '+' : ''}${vix1d}%)`,
      xauImpact: vix >= 35 ? 'NEGATIVE' : vix >= 20 ? 'POSITIVE' : vix < 15 ? 'NEGATIVE' : 'NEUTRAL',
      xauTextTh: vix >= 35 ? '⚠️ ระวัง Dash for Cash (โดนขายเติม Margin)' : vix >= 20 ? 'ผลดี: เงินหนีความเสี่ยงเข้า Safe-Haven' : vix < 15 ? 'ผลเสีย: ตลาดไม่กลัว ลดแรงซื้อทอง' : 'กลาง: ความผันผวนปกติ',
      nqImpact: vix >= 20 ? 'NEGATIVE' : vix < 16 ? 'POSITIVE' : 'NEUTRAL',
      nqTextTh: vix >= 20 ? 'ผลเสียมาก: โหมด Risk-Off กดดัน NQ' : vix < 16 ? 'ผลดีมาก: โหมด Risk-On หนุน NQ' : 'กลาง: ระวังผันผวน',
      relationTh: 'จุดตัดสำคัญ! VIX 20–34 มักทำ XAU ขึ้นสวน NQ ลง'
    },
    {
      factor: 'น้ำมันดิบ (WTI) & เงินเฟ้อ',
      value: `WTI 5D: ${wti5d > 0 ? '+' : ''}${wti5d}% | Cu 5D: ${cu5d > 0 ? '+' : ''}${cu5d}%`,
      xauImpact: wti5d >= 2 ? 'POSITIVE' : wti5d <= -2 ? 'NEGATIVE' : 'NEUTRAL',
      xauTextTh: wti5d >= 2 ? 'ผลดี: ความเสี่ยงเงินเฟ้อ/ภูมิรัฐศาสตร์หนุนทอง' : wti5d <= -2 ? 'ผลเสีย: แรงกดดันเงินเฟ้อลดลง' : 'กลาง',
      nqImpact: wti5d >= 3 ? 'NEGATIVE' : wti5d <= -2 && cu5d >= 0 ? 'POSITIVE' : 'NEUTRAL',
      nqTextTh: wti5d >= 3 ? 'ผลเสีย: ต้นทุนพลังงานพุ่ง กลัว Fed ลดดอกเบี้ยไม่ได้' : wti5d <= -2 ? 'ผลดี: เงินเฟ้อผ่อนคลาย' : 'กลาง',
      relationTh: 'น้ำมันพุ่งแรง (Stagflation) = บวก XAU / ลบ NASDAQ'
    },
    {
      factor: 'ICT SMT Divergence',
      value: `XAU: ${ict.smt.goldSilver.signal}/${ict.smt.goldDxy.signal} | NQ: ${nqIct.smt.nqEs.signal}/${nqIct.smt.nqYm.signal}`,
      xauImpact: ict.smt.goldSilver.signal === 'BULLISH_SMT' || ict.smt.goldDxy.signal === 'BULLISH_SMT'
        ? 'POSITIVE'
        : ict.smt.goldSilver.signal === 'BEARISH_SMT' || ict.smt.goldDxy.signal === 'BEARISH_SMT'
          ? 'NEGATIVE'
          : 'NEUTRAL',
      xauTextTh: ict.smt.goldDxy.signal !== 'ALIGNED' ? ict.smt.goldDxy.signal : ict.smt.goldSilver.signal,
      nqImpact: nqIct.smt.nqEs.signal === 'BULLISH_SMT' || nqIct.smt.nqYm.signal === 'BULLISH_SMT'
        ? 'POSITIVE'
        : nqIct.smt.nqEs.signal === 'BEARISH_SMT' || nqIct.smt.nqYm.signal === 'BEARISH_SMT'
          ? 'NEGATIVE'
          : 'NEUTRAL',
      nqTextTh: nqIct.smt.nqEs.signal !== 'ALIGNED' ? `NQ/ES: ${nqIct.smt.nqEs.signal}` : `NQ/YM: ${nqIct.smt.nqYm.signal}`,
      relationTh: 'สัญญาณรายใหญ่ (Smart Money Footprint) เฉพาะของแต่ละตลาด'
    },
    {
      factor: 'โทนข่าว & ข่าวแดง (News)',
      value: `Risk: ${calendar.eventRiskLevel} | XAU News: ${news.netTone} | NQ News: ${news.nqNetTone}`,
      xauImpact: news.netTone === 'BULLISH' ? 'POSITIVE' : news.netTone === 'BEARISH' ? 'NEGATIVE' : 'NEUTRAL',
      xauTextTh: news.netTone === 'BULLISH' ? 'ผลดี: พาดหัวข่าวหนุนฝั่งทองคำ' : news.netTone === 'BEARISH' ? 'ผลเสีย: ข่าวกดดันทอง' : 'กลาง/ผสม',
      nqImpact: news.nqNetTone === 'BULLISH' ? 'POSITIVE' : news.nqNetTone === 'BEARISH' ? 'NEGATIVE' : 'NEUTRAL',
      nqTextTh: news.nqNetTone === 'BULLISH' ? 'ผลดี: ข่าวตลาดหุ้น/เทคเป็นบวก' : news.nqNetTone === 'BEARISH' ? 'ผลเสีย: ข่าวกดดันหุ้นเทค' : 'กลาง/ผสม',
      relationTh: calendar.seekAndDestroyWarning ? '⚠️ มีข่าวแดงใหญ่ใกล้ตัว ระวังสับขาหลอกทั้งคู่' : 'ดูผลกระทบแยกรายข่าวในหน้า ข่าวละเอียด'
    }
  ];

  // Overall Regime Summary
  let regimeId = 'MIXED_ROTATION';
  let regimeTitleTh = 'โหมดสมดุล / เลือกเทรดตาม Liquidity ของแต่ละตัว';
  let regimeDescTh = 'ตัวเลข Macro ผสมผสานระหว่างปัจจัยดอกเบี้ยและความเสี่ยง แนะนำโฟกัสสินทรัพย์ที่มีโครงสร้าง ICT + SMT ชัดกว่า';

  if (xauBias.dashForCashWarning) {
    regimeId = 'DASH_FOR_CASH';
    regimeTitleTh = '⚠️ โหมด DASH FOR CASH (ลบทั้งคู่ระยะสั้น)';
    regimeDescTh = 'VIX พุ่งเกิน 35 และหุ้นตกหนัก กองทุนอาจเทขายทั้ง NASDAQ และทองคำเพื่อถือเงินสดเติม Margin ควรรอตลาดนิ่งก่อนเข้าเทรด';
  } else if (xauBias.totalScore >= 10 && nqBias.totalScore >= 10) {
    regimeId = 'RATE_CUT_TAILWIND';
    regimeTitleTh = '🟢 โหมด RATE-CUT TAILWIND (ผลดีทั้ง XAUUSD และ NASDAQ)';
    regimeDescTh = 'Yield และดอลลาร์ผ่อนคลายพร้อมกัน ส่งผลดีทั้งทองคำและหุ้น Tech เหมาะหาจังหวะ Buy โซน Discount ทั้งคู่';
  } else if (xauBias.totalScore <= -10 && nqBias.totalScore <= -10) {
    regimeId = 'HAWKISH_YIELD_SHOCK';
    regimeTitleTh = '🔴 โหมด HAWKISH / YIELD SHOCK (ผลเสียทั้ง XAUUSD และ NASDAQ)';
    regimeDescTh = 'แรงกดดันจากดอกเบี้ย/Yield กดดันทั้งทองคำและหุ้น Tech เน้นหาจังหวะ Sell โซน Premium หรือรอ Sweep Liquidity ด้านบน';
  } else if (xauBias.totalScore >= 10 && nqBias.totalScore <= -8) {
    regimeId = 'SAFE_HAVEN_ROTATION';
    regimeTitleTh = '🛡️ โหมด SAFE-HAVEN ROTATION (ผลดี XAUUSD / ผลเสีย NASDAQ)';
    regimeDescTh = 'ตลาดอยู่ในภาวะหนีความเสี่ยง (Risk-Off / VIX สูง / กังวลเศรษฐกิจ) เม็ดเงินหมุนออกจากหุ้น Tech เข้าทองคำ — คู่สวยมากสำหรับ Buy XAU / Sell NQ';
  } else if (nqBias.totalScore >= 10 && xauBias.totalScore <= -8) {
    regimeId = 'RISK_ON_GOLDILOCKS';
    regimeTitleTh = '🚀 โหมด RISK-ON GOLDILOCKS (ผลดี NASDAQ / ผลเสีย XAUUSD)';
    regimeDescTh = 'ตลาดเปิดรับความเสี่ยงเต็มที่ เงินไหลเข้าหุ้น Tech/AI และขายพักเงินในทองคำ — เหมาะโฟกัสหน้า Buy NASDAQ มากกว่าทองคำ';
  }

  // Recommend which asset has cleaner conviction today
  const absXau = Math.abs(xauBias.totalScore);
  const absNq = Math.abs(nqBias.totalScore);
  const cleanerAsset = absXau > absNq + 4 ? 'XAUUSD' : absNq > absXau + 4 ? 'NASDAQ' : 'BOTH';

  return {
    regimeId,
    regimeTitleTh,
    regimeDescTh,
    cleanerAsset,
    rows
  };
}
