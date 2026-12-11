import { GOLD_SEASONALITY, PILLAR_WEIGHTS } from '../config.mjs';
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

/**
 * 5-Pillar Statistically-Grounded Quantitative + ICT Bias Scoring Model (-100 to +100)
 *
 * Weights grounded in empirical gold factor elasticities (WGC GRAM / TIPS regression)
 * fused with ICT Institutional Time, Liquidity, SMT Divergence, and Event Risk gating:
 *   1. Macro & Opportunity Cost (30%)  — 10Y TIPS Real Yield, US10Y, DXY, Breakeven/Curve
 *   2. ICT Structure & Liquidity (30%) — Daily Order Flow, NY Midnight Open AMD, IPDA PD Array, Sweeps/FVG
 *   3. Intermarket & ICT SMT (15%)     — Gold/Silver SMT, Gold/DXY Inverse SMT, GDX/GLD, USDJPY, USDCNY
 *   4. Positioning & Flows (15%)       — CFTC COT (Commercials + Managed Money Crowdedness), GLD Flow, EFP
 *   5. Risk Regime & Seasonality (10%) — Non-linear VIX (Dash-for-Cash protection), Copper/Gold, WTI, Month
 */
export function computeBiasModel({ market, fred, cot, calendar, news, ict, now = new Date() }) {
  const q = market.quotes;
  const factors = [];

  // =========================================================================
  // PILLAR 1: MACRO & OPPORTUNITY COST (Max ±30)
  // =========================================================================
  // 1A. US 10Y TIPS Real Yield (FRED DFII10) — Highest empirical beta (-2.5 to -4.0) [±10]
  const real5d = fred.realYield10y?.change5dBps;
  const real20d = fred.realYield10y?.change20dBps;
  let sRealYield = 0;
  if (real5d != null || real20d != null) {
    const combinedBps = (real5d ?? 0) * 0.65 + (real20d ?? 0) * 0.35;
    // Negative bps (falling real yield) => Bullish gold
    sRealYield = clamp((-combinedBps / 15) * 10, -10, 10);
  }
  factors.push({
    pillar: 'macro',
    name: 'US 10Y Real Yield (TIPS)',
    valueText: fred.realYield10y?.value != null
      ? `${fred.realYield10y.value}% (5D: ${real5d > 0 ? '+' : ''}${real5d ?? 0} bps)`
      : 'N/A',
    score: round(sRealYield, 1),
    maxScore: 10,
    signal: signalFromScore(sRealYield, 1.5),
    reasonTh: sRealYield >= 1.5
      ? 'Real Yield ลดลง → ต้นทุนค่าเสียโอกาสถือทองต่ำลง หนุน XAUUSD'
      : sRealYield <= -1.5
        ? 'Real Yield พุ่งขึ้น → กดดันทองคำในระยะสั้น–กลาง'
        : 'Real Yield ทรงตัว ไม่มีแรงกดดันชัดเจน'
  });

  // 1B. US 10Y Nominal Yield Intraday + 5D (^TNX) [±8]
  const tnx1dBps = q.us10y?.intradayChangeBps ?? (q.us10y?.change1d != null ? q.us10y.change1d * 100 : 0);
  const tnx5dPct = q.us10y?.change5dPct ?? 0;
  const sUs10y = clamp((-tnx1dBps / 10) * 5 + (-tnx5dPct / 4) * 3, -8, 8);
  factors.push({
    pillar: 'macro',
    name: 'US 10Y Treasury Yield',
    valueText: q.us10y?.price != null
      ? `${q.us10y.price}% (Intraday: ${tnx1dBps > 0 ? '+' : ''}${tnx1dBps} bps)`
      : 'N/A',
    score: round(sUs10y, 1),
    maxScore: 8,
    signal: signalFromScore(sUs10y, 1.2),
    reasonTh: sUs10y >= 1.2
      ? 'บอนด์ยีลด์ 10 ปีอ่อนตัว → บวกต่อทองคำ'
      : sUs10y <= -1.2
        ? 'บอนด์ยีลด์ 10 ปีดีดขึ้น → กดดันทองคำ'
        : 'บอนด์ยีลด์ 10 ปีแกว่งในกรอบ'
  });

  // 1C. DXY US Dollar Index (DX-Y.NYB) — Empirical beta (-1.2 to -2.0) [±8]
  const dxy1d = q.dxy?.change1dPct ?? 0;
  const dxy5d = q.dxy?.change5dPct ?? 0;
  let sDxy = clamp((-dxy1d / 0.65) * 4.5 + (-dxy5d / 1.5) * 2.5, -7, 7);
  if (q.dxy?.aboveEma20 === false) sDxy += 1;
  else if (q.dxy?.aboveEma20 === true) sDxy -= 1;
  sDxy = clamp(sDxy, -8, 8);
  factors.push({
    pillar: 'macro',
    name: 'US Dollar Index (DXY)',
    valueText: q.dxy?.price != null
      ? `${q.dxy.price} (1D: ${dxy1d > 0 ? '+' : ''}${dxy1d}%, 5D: ${dxy5d > 0 ? '+' : ''}${dxy5d}%)`
      : 'N/A',
    score: round(sDxy, 1),
    maxScore: 8,
    signal: signalFromScore(sDxy, 1.2),
    reasonTh: sDxy >= 1.2
      ? 'ดอลลาร์อ่อนค่า/อยู่ใต้ EMA20 → หนุนฝั่ง Buy ทองคำ'
      : sDxy <= -1.2
        ? 'ดอลลาร์แข็งค่า/ยืนเหนือ EMA20 → กดดันทองคำ'
        : 'DXY แกว่งออกข้าง รอตัวเร่งข่าว'
  });

  // 1D. Inflation Breakeven (T10YIE) & 2Y Yield / Yield Curve [±4]
  const be5d = fred.breakeven10y?.change5dBps ?? 0;
  const dgs2_5d = fred.nominal2y?.change5dBps ?? 0;
  const sCurve = clamp((be5d / 8) * 2 + (-dgs2_5d / 12) * 2, -4, 4);
  factors.push({
    pillar: 'macro',
    name: 'Breakeven Inflation & US2Y',
    valueText: `BE10Y: ${fred.breakeven10y?.value ?? '-'}% | US2Y: ${fred.nominal2y?.value ?? '-'}% | 10Y-2Y: ${fred.yieldCurve10y2y?.value ?? '-'}%`,
    score: round(sCurve, 1),
    maxScore: 4,
    signal: signalFromScore(sCurve, 0.8),
    reasonTh: sCurve >= 0.8
      ? 'คาดการณ์เงินเฟ้อเพิ่ม / US2Y ลดลง (ตลาดมอง Fed ผ่อนคลาย) → หนุนทอง'
      : sCurve <= -0.8
        ? 'US2Y สูงขึ้น (ตลาดรับราคา Fed ตึงตัว) → กดดันทอง'
        : 'ส่วนต่างดอกเบี้ยระยะสั้นและเงินเฟ้อคาดการณ์ทรงตัว'
  });

  // =========================================================================
  // PILLAR 2: ICT TIME, PRICE & LIQUIDITY STRUCTURE (Max ±30)
  // =========================================================================
  // 2A. HTF Daily Order Flow [±8]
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
    valueText: `${ict.htfOrderFlow} (EMA20: ${ict.ema20}, EMA50: ${ict.ema50})`,
    score: round(sHtf, 1),
    maxScore: 8,
    signal: signalFromScore(sHtf, 1.5),
    reasonTh: ict.htfOrderFlowTh
  });

  // 2B. ICT Power of 3 (NY Midnight Open AMD) [±6]
  let sMidnight = 0;
  if (ict.midnightRelation === 'ABOVE_MIDNIGHT') {
    sMidnight = sHtf >= 0 ? 3.5 : -2.5; // Above midnight in bull trend = expansion, in bear trend = premium sell setup
  } else if (ict.midnightRelation === 'BELOW_MIDNIGHT') {
    sMidnight = sHtf <= 0 ? -3.5 : 2.5; // Below midnight in bull trend = discount manipulation zone
  }
  // If current price reclaimed PDH/PDL equilibrium
  if (ict.keyLevels.pdeq != null && ict.spotPrice != null) {
    sMidnight += ict.spotPrice > ict.keyLevels.pdeq ? 1.5 : -1.5;
  }
  sMidnight = clamp(sMidnight, -6, 6);
  factors.push({
    pillar: 'ict',
    name: 'Power of 3 (NY Midnight Open)',
    valueText: ict.keyLevels.midnightOpen != null
      ? `Midnight: ${ict.keyLevels.midnightOpen} | PDEQ: ${ict.keyLevels.pdeq}`
      : `PDEQ: ${ict.keyLevels.pdeq ?? 'N/A'}`,
    score: round(sMidnight, 1),
    maxScore: 6,
    signal: signalFromScore(sMidnight, 1),
    reasonTh: ict.midnightRelationTh
  });

  // 2C. IPDA 20/40/60-Day Dealing Range (Premium / Discount) [±6]
  let sIpda = 0;
  const pos20 = ict.ipda?.d20?.positionPct;
  const pos60 = ict.ipda?.d60?.positionPct;
  if (pos20 != null) {
    // Mean-reversion value + trend alignment: Discount in bull trend = high score; Deep Premium = overbought caution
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
    valueText: `20D: ${pos20 ?? '-'}% | 40D: ${ict.ipda?.d40?.positionPct ?? '-'}% | 60D: ${pos60 ?? '-'}%`,
    score: round(sIpda, 1),
    maxScore: 6,
    signal: signalFromScore(sIpda, 1),
    reasonTh: ict.ipda?.d20?.zoneTh || 'กำลังประเมินกรอบ IPDA'
  });

  // 2D. Liquidity Sweeps (Judas Swing) + Active Unmitigated FVGs [±10]
  let sLiqFvg = 0;
  for (const sw of ict.sessions.sweeps || []) {
    if (sw.direction === 'BULLISH') sLiqFvg += 4.5;
    else if (sw.direction === 'BEARISH') sLiqFvg -= 4.5;
  }
  const bullFvgCount = (ict.fvgs.daily.bullish.length * 1.5) + ict.fvgs.h4.bullish.length;
  const bearFvgCount = (ict.fvgs.daily.bearish.length * 1.5) + ict.fvgs.h4.bearish.length;
  sLiqFvg += clamp((bullFvgCount - bearFvgCount) * 1.4, -4.5, 4.5);
  sLiqFvg = clamp(sLiqFvg, -10, 10);

  const sweepSummary = ict.sessions.sweeps?.length
    ? ict.sessions.sweeps.map((s) => s.labelTh).join(' | ')
    : `Active FVG (1D/4H): ฝั่ง Bull ${ict.fvgs.daily.bullish.length + ict.fvgs.h4.bullish.length} โซน vs ฝั่ง Bear ${ict.fvgs.daily.bearish.length + ict.fvgs.h4.bearish.length} โซน`;
  factors.push({
    pillar: 'ict',
    name: 'Liquidity Sweeps & Active FVGs',
    valueText: `Sweeps: ${ict.sessions.sweeps?.length || 0} | Bull FVG: ${ict.fvgs.daily.bullish.length + ict.fvgs.h4.bullish.length} | Bear FVG: ${ict.fvgs.daily.bearish.length + ict.fvgs.h4.bearish.length}`,
    score: round(sLiqFvg, 1),
    maxScore: 10,
    signal: signalFromScore(sLiqFvg, 1.5),
    reasonTh: sweepSummary
  });

  // =========================================================================
  // PILLAR 3: INTERMARKET & ICT SMT DIVERGENCE (Max ±15)
  // =========================================================================
  // 3A. Gold vs Silver SMT [±6]
  let sSmtSilver = 0;
  if (ict.smt.goldSilver.signal === 'BULLISH_SMT') sSmtSilver = 5.5;
  else if (ict.smt.goldSilver.signal === 'BEARISH_SMT') sSmtSilver = -5.5;
  else if (q.silver?.change1dPct != null) {
    sSmtSilver = clamp((q.silver.change1dPct / 2.5) * 2.5, -2.5, 2.5);
  }
  factors.push({
    pillar: 'intermarket',
    name: 'ICT SMT: XAU vs XAG (Silver)',
    valueText: `${ict.smt.goldSilver.signal} (GSR: ${q.goldSilverRatio ?? '-'})`,
    score: round(sSmtSilver, 1),
    maxScore: 6,
    signal: signalFromScore(sSmtSilver, 1.2),
    reasonTh: ict.smt.goldSilver.detailTh
  });

  // 3B. Gold vs DXY Inverse SMT [±5]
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

  // 3C. Cross-Asset Confirmation (GDX Miners, USDJPY, USDCNY) [±4]
  let sCross = 0;
  if (q.gdxGldSpread5d != null) sCross += clamp((q.gdxGldSpread5d / 4) * 2, -2, 2);
  if (q.usdjpy?.change1dPct != null) sCross += clamp((-q.usdjpy.change1dPct / 1.2) * 1.2, -1.2, 1.2);
  if (q.usdcny?.change5dPct != null) sCross += clamp((q.usdcny.change5dPct / 1.0) * 0.8, -0.8, 0.8);
  sCross = clamp(sCross, -4, 4);
  factors.push({
    pillar: 'intermarket',
    name: 'Miners (GDX/GLD), USDJPY & CNY',
    valueText: `GDX-GLD 5D: ${q.gdxGldSpread5d > 0 ? '+' : ''}${q.gdxGldSpread5d ?? '-'}% | USDJPY: ${q.usdjpy?.price ?? '-'}`,
    score: round(sCross, 1),
    maxScore: 4,
    signal: signalFromScore(sCross, 0.8),
    reasonTh: sCross >= 0.8
      ? 'หุ้นเหมืองทองแข็งกว่าทอง / เยนแข็ง (Risk-off) ช่วยยืนยันแรงซื้อสถาบัน'
      : sCross <= -0.8
        ? 'หุ้นเหมืองทองอ่อนกว่าทอง / USDJPY พุ่ง สะท้อนแรงหนุนฝั่งขึ้นยังไม่เต็มที่'
        : 'สินทรัพย์ข้างเคียง (Miners/JPY/CNY) อยู่ในภาวะกลาง'
  });

  // =========================================================================
  // PILLAR 4: INSTITUTIONAL POSITIONING & FLOWS (Max ±15)
  // =========================================================================
  // 4A. CFTC COT — Commercials & Managed Money [±10]
  let sCot = 0;
  if (cot?.managedMoney?.cotIndex52w != null) {
    const mmIdx = cot.managedMoney.cotIndex52w;
    const mmChg = cot.managedMoney.wowChange || 0;
    const commIdx = cot.commercials?.cotIndex26w ?? 50;
    const commChg = cot.commercials?.wowChange || 0;

    // Momentum of Managed Money WoW (positive = institutional tailwind)
    sCot += clamp((mmChg / 20000) * 4, -4, 4);
    // ICT Commercial Hedging Smart Money bias
    sCot += clamp(((commIdx - 50) / 50) * 3.5, -3.5, 3.5);
    if (commChg > 5000) sCot += 1.5;
    else if (commChg < -5000) sCot -= 1.5;

    // Extreme Crowded Long Squeeze Penalty (mean-reversion protection)
    if (mmIdx >= 90) sCot -= 3.5;
    else if (mmIdx <= 12) sCot += 3.5;
  }
  sCot = clamp(sCot, -10, 10);
  factors.push({
    pillar: 'positioning',
    name: 'CFTC COT (Smart Money & Funds)',
    valueText: cot?.reportDate
      ? `MM 52W: ${cot.managedMoney.cotIndex52w}% | Comm 26W: ${cot.commercials.cotIndex26w}% (${cot.reportDate})`
      : 'N/A',
    score: round(sCot, 1),
    maxScore: 10,
    signal: signalFromScore(sCot, 1.5),
    reasonTh: cot?.regimeTh || 'รอข้อมูลรายงาน COT ล่าสุดจาก CFTC'
  });

  // 4B. GLD ETF Flow Proxy & COMEX EFP Spread [±5]
  let sFlow = 0;
  if (q.gld?.flowProxy) {
    const fp = q.gld.flowProxy;
    sFlow += fp.netFlowBias === 'INFLOW' ? 2.5 : -2.5;
    if (fp.volRatio5v20 > 1.15) sFlow *= 1.3;
  }
  if (q.efpSpread != null) {
    // Elevated EFP spread reflects physical demand / COMEX premium
    if (q.efpSpread > 25) sFlow += 1.2;
    else if (q.efpSpread < -5) sFlow -= 1.2;
  }
  sFlow = clamp(sFlow, -5, 5);
  factors.push({
    pillar: 'positioning',
    name: 'GLD ETF Flow & COMEX EFP Spread',
    valueText: `GLD: ${q.gld?.flowProxy?.netFlowBias ?? '-'} (${q.gld?.change5dPct ?? '-'}% 5D) | EFP: ${q.efpSpread != null ? `${q.efpSpread > 0 ? '+' : ''}${q.efpSpread}` : 'N/A'}`,
    score: round(sFlow, 1),
    maxScore: 5,
    signal: signalFromScore(sFlow, 1),
    reasonTh: sFlow >= 1
      ? 'กระแสเงินกองทุน GLD ไหลเข้า + โครงสร้าง Futures Premium แข็งแกร่ง'
      : sFlow <= -1
        ? 'กระแสเงินกองทุน GLD ไหลออก/ชะลอตัว กดดันแรงส่งระยะสั้น'
        : 'ฟันด์โฟลว์ ETF ทรงตัว'
  });

  // =========================================================================
  // PILLAR 5: RISK REGIME, VOLATILITY & SEASONALITY (Max ±10)
  // =========================================================================
  // 5A. Non-Linear VIX Regime (Handles Dash-for-Cash Crash!) [±5]
  let sVix = 0;
  let dashForCashWarning = false;
  const vix = q.vix?.price;
  const vix1d = q.vix?.change1dPct ?? 0;
  const spx1d = q.spx?.change1dPct ?? 0;

  if (vix != null) {
    if (vix >= 35 && spx1d <= -2.5) {
      // Systemic margin-call crash: gold often sells off temporarily with equities
      dashForCashWarning = true;
      sVix = -3.0;
    } else if (vix >= 20 && vix < 35) {
      sVix = vix1d > 0 ? 4.0 : 2.0; // Healthy safe-haven bid
    } else if (vix >= 15 && vix1d > 5) {
      sVix = 2.5;
    } else if (vix < 14 && spx1d > 0.6) {
      sVix = -2.0; // Extreme Risk-on complacency
    }
  }
  // News headline tone micro-adjustment (±1)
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
    reasonTh: dashForCashWarning
      ? '⚠️ DASH FOR CASH ALERT: VIX > 35 + หุ้นร่วงแรง ระวังกองทุนขายทองเติม Margin ระยะสั้น!'
      : sVix >= 1
        ? 'ความผันผวน/พาดหัวข่าวหนุนความต้องการสินทรัพย์ปลอดภัย (Safe-Haven Bid)'
        : sVix <= -1
          ? 'ตลาดอยู่ในโหมด Risk-On สูง (VIX ต่ำ) ลดแรงซื้อ Safe-Haven'
          : 'บรรยากาศความเสี่ยงตลาดโลกอยู่ในระดับปกติ'
  });

  // 5B. WTI Oil & Copper/Gold Macro Pulse [±3]
  let sCommod = 0;
  const wti5d = q.wti?.change5dPct ?? 0;
  const cu5d = q.copper?.change5dPct ?? 0;
  // Rising oil (inflation/geopolitical shock) + falling copper (slowdown) = Stagflation gold tailwind
  sCommod += clamp((wti5d / 6) * 1.8 + (-cu5d / 6) * 1.2, -3, 3);
  factors.push({
    pillar: 'riskRegime',
    name: 'WTI Crude & Copper/Gold Pulse',
    valueText: `WTI 5D: ${wti5d > 0 ? '+' : ''}${wti5d}% | Cu 5D: ${cu5d > 0 ? '+' : ''}${cu5d}%`,
    score: round(sCommod, 1),
    maxScore: 3,
    signal: signalFromScore(sCommod, 0.7),
    reasonTh: sCommod >= 0.7
      ? 'น้ำมันดีด/ทองแดงชะลอ สะท้อนแรงกดดันเงินเฟ้อหรือความเสี่ยงภูมิรัฐศาสตร์ (บวกกับทอง)'
      : sCommod <= -0.7
        ? 'น้ำมันลง/ทองแดงขึ้น สะท้อนโหมด Reflation Risk-On ลดความน่าสนใจทองคำ'
        : 'กลุ่มพลังงานและโลหะอุตสาหกรรมเคลื่อนไหวสมดุล'
  });

  // 5C. Historical Monthly Seasonality [±2]
  const monthNum = getZonedParts(now, 'America/New_York').month;
  const season = GOLD_SEASONALITY[monthNum] || { score: 0, label: 'Neutral' };
  factors.push({
    pillar: 'riskRegime',
    name: '20-Year Gold Seasonality',
    valueText: `Month ${monthNum}: ${season.score > 0 ? '+' : ''}${season.score}`,
    score: season.score,
    maxScore: 2,
    signal: signalFromScore(season.score, 0.7),
    reasonTh: `สถิติฤดูกาลเดือนนี้: ${season.label}`
  });

  // =========================================================================
  // AGGREGATION & CLASSIFICATION
  // =========================================================================
  const pillarTotals = {
    macro: 0,
    ict: 0,
    intermarket: 0,
    positioning: 0,
    riskRegime: 0
  };
  for (const f of factors) {
    pillarTotals[f.pillar] = round(pillarTotals[f.pillar] + f.score, 1);
  }

  const rawTotalScore = round(
    pillarTotals.macro +
    pillarTotals.ict +
    pillarTotals.intermarket +
    pillarTotals.positioning +
    pillarTotals.riskRegime,
    1
  );

  // Separate HTF Macro Bias vs Session Intraday Bias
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

  let bias = 'NEUTRAL';
  let biasTh = 'NEUTRAL (ออกข้าง / รอการกวาดสภาพคล่อง)';
  let conviction = 'LOW';
  let colorHex = '#F59E0B'; // Amber
  let discordColor = 0xf59e0b;

  if (rawTotalScore >= 28) {
    bias = 'STRONG_BULLISH';
    biasTh = 'STRONG BULLISH (เน้นหน้า Buy ในโซน Discount)';
    conviction = 'HIGH';
    colorHex = '#10B981';
    discordColor = 0x10b981;
  } else if (rawTotalScore >= 10) {
    bias = 'BULLISH';
    biasTh = 'LEAN BULLISH (เอียงขึ้น — รอ Sweep / ย่อรับ)';
    conviction = 'MODERATE';
    colorHex = '#34D399';
    discordColor = 0x34d399;
  } else if (rawTotalScore <= -28) {
    bias = 'STRONG_BEARISH';
    biasTh = 'STRONG BEARISH (เน้นหน้า Sell ในโซน Premium)';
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

  // Event Risk / Seek & Destroy Gate adjusts Conviction (not hiding raw math)
  const seekAndDestroyActive = Boolean(
    calendar?.seekAndDestroyWarning ||
    dashForCashWarning ||
    ict.sessions.sweeps?.some((s) => s.type === 'SEEK_AND_DESTROY_SWEEP')
  );
  if (seekAndDestroyActive && conviction === 'HIGH') {
    conviction = 'GATED (WAIT FOR NEWS/SWEEP)';
  } else if (seekAndDestroyActive) {
    conviction = 'LOW — SEEK & DESTROY RISK';
  }

  // Determine Primary Draw on Liquidity (DOL) & Bias Invalidation Level
  const isBull = rawTotalScore >= 0;
  const primaryDOL = isBull
    ? ict.liquidityLadder.bsl[0] || { label: 'New Swing High', price: round(ict.spotPrice + (ict.atr14 || 30) * 0.5, 2) }
    : ict.liquidityLadder.ssl[0] || { label: 'New Swing Low', price: round(ict.spotPrice - (ict.atr14 || 30) * 0.5, 2) };

  const secondaryDOL = isBull
    ? ict.liquidityLadder.bsl[1] || null
    : ict.liquidityLadder.ssl[1] || null;

  const invalidationLevel = isBull
    ? ict.liquidityLadder.ssl[0] || { label: 'Key Sell-Side Support', price: round(ict.spotPrice - (ict.atr14 || 30) * 0.6, 2) }
    : ict.liquidityLadder.bsl[0] || { label: 'Key Buy-Side Resistance', price: round(ict.spotPrice + (ict.atr14 || 30) * 0.6, 2) };

  // Alignment label between HTF and Session
  const alignedHtfSession = (htfScore >= 8 && sessionScore >= 8) || (htfScore <= -8 && sessionScore <= -8);

  return {
    totalScore: rawTotalScore,
    htfScore,
    sessionScore,
    alignedHtfSession,
    bias,
    biasTh,
    conviction,
    colorHex,
    discordColor,
    seekAndDestroyActive,
    dashForCashWarning,
    pillarTotals,
    pillarWeights: PILLAR_WEIGHTS,
    primaryDOL,
    secondaryDOL,
    invalidationLevel,
    factors
  };
}
