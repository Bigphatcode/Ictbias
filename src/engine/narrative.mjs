function buildSingleAssetPlan(assetLabel, biasModel, ictObj) {
  const isBull = biasModel.totalScore >= 10;
  const isBear = biasModel.totalScore <= -10;
  const midnight = ictObj.keyLevels.midnightOpen;

  if (isBull) {
    const anchor = midnight ? `ใต้ NY Midnight Open (${midnight})` : `โซน Discount ใกล้ ${ictObj.keyLevels.pdeq ?? 'EQ'}`;
    const fvg = ictObj.fvgs.h4.bullish[0] || ictObj.fvgs.daily.bullish[0];
    const fvgTxt = fvg ? ` หรือ ${fvg.tf} Bullish FVG (${fvg.bottom}–${fvg.top})` : '';
    return `เน้นหน้า BUY (${biasModel.totalScore > 0 ? '+' : ''}${biasModel.totalScore}): รอย่อ/Sweep ${anchor}${fvgTxt} แล้วหา MSS ขึ้นเป้า DOL ที่ ${biasModel.primaryDOL.label} (${biasModel.primaryDOL.price}) | เสียทรงถ้าปิดหลุด ${biasModel.invalidationLevel.price}`;
  }
  if (isBear) {
    const anchor = midnight ? `เหนือ NY Midnight Open (${midnight})` : `โซน Premium ใกล้ ${ictObj.keyLevels.pdeq ?? 'EQ'}`;
    const fvg = ictObj.fvgs.h4.bearish[0] || ictObj.fvgs.daily.bearish[0];
    const fvgTxt = fvg ? ` หรือ ${fvg.tf} Bearish FVG (${fvg.bottom}–${fvg.top})` : '';
    return `เน้นหน้า SELL (${biasModel.totalScore}): รอเด้ง/Sweep ${anchor}${fvgTxt} แล้วหา MSS ลงเป้า DOL ที่ ${biasModel.primaryDOL.label} (${biasModel.primaryDOL.price}) | เสียทรงถ้าปิดเหนือ ${biasModel.invalidationLevel.price}`;
  }
  return `โหมด NEUTRAL (${biasModel.totalScore > 0 ? '+' : ''}${biasModel.totalScore}): หลีกเลี่ยงกลางกรอบ รอ ${assetLabel} กวาด Asian/London High-Low หรือ PDH (${ictObj.keyLevels.pdh}) / PDL (${ictObj.keyLevels.pdl}) พร้อมเช็ก SMT ค่อยเข้าเทรด`;
}

export function buildDeterministicNarrative({ checkpoint, biasModel, nqBiasModel, ict, nqIct, crossAsset, calendar }) {
  const xauPlan = buildSingleAssetPlan('XAUUSD', biasModel, ict);
  const nqPlan = buildSingleAssetPlan('NASDAQ (NQ)', nqBiasModel, nqIct);

  return {
    source: 'Dual-Asset ICT Quant Engine',
    headlineTh: `${crossAsset.regimeTitleTh} — XAUUSD (${biasModel.totalScore > 0 ? '+' : ''}${biasModel.totalScore}) vs NASDAQ (${nqBiasModel.totalScore > 0 ? '+' : ''}${nqBiasModel.totalScore})`,
    regimeSummaryTh: crossAsset.regimeDescTh,
    sessionFocusTh: checkpoint.focusTh,
    executionPlanTh: xauPlan,
    nqExecutionPlanTh: nqPlan,
    riskNoteTh: calendar.eventRiskReasonTh,
    invalidationTh: `XAU Invalidation: ${biasModel.invalidationLevel.price} (${biasModel.invalidationLevel.label}) | NQ Invalidation: ${nqBiasModel.invalidationLevel.price} (${nqBiasModel.invalidationLevel.label})`
  };
}

export async function enhanceNarrativeWithGemini(deterministic, snapshot) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return deterministic;

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = `คุณคือนักวิเคราะห์สาย ICT + Macro Quant สรุปแผนเทรด XAUUSD เทียบกับ NASDAQ (NQ) เป็นภาษาไทยกระชับ 4 ข้อ จากตัวเลขจริงนี้เท่านั้น:
- Session: ${snapshot.checkpoint.labelTh}
- Regime: ${snapshot.crossAsset.regimeTitleTh}
- XAUUSD Spot: ${snapshot.ict.spotPrice} | Score: ${snapshot.bias.totalScore}/100 (${snapshot.bias.bias}) | DOL: ${snapshot.bias.primaryDOL.price} | Inval: ${snapshot.bias.invalidationLevel.price}
- NASDAQ NQ: ${snapshot.nqIct.spotPrice} | Score: ${snapshot.nqBias.totalScore}/100 (${snapshot.nqBias.bias}) | DOL: ${snapshot.nqBias.primaryDOL.price} | Inval: ${snapshot.nqBias.invalidationLevel.price}
- Macro: DXY=${snapshot.market.dxy?.price}, US10Y=${snapshot.market.us10y?.price}%, TIPS Real Yield=${snapshot.fred.realYield10y?.value}%, VIX=${snapshot.market.vix?.price}
- SMT: XAU/XAG=${snapshot.ict.smt.goldSilver.signal}, XAU/DXY=${snapshot.ict.smt.goldDxy.signal}, NQ/ES=${snapshot.nqIct.smt.nqEs.signal}, NQ/YM=${snapshot.nqIct.smt.nqYm.signal}
- Event Risk: ${snapshot.calendar.eventRiskLevel} — ${snapshot.calendar.eventRiskReasonTh}

ตอบ 4 ข้อสั้น ๆ: (1) ผลดี-ผลเสียเทียบกันระหว่าง XAUUSD กับ NASDAQ วันนี้ (2) แผน ICT ของ XAUUSD (3) แผน ICT ของ NASDAQ (4) จุดระวังข่าวแดง/Seek & Destroy`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.25, maxOutputTokens: 480 }
      }),
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    const aiText = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!aiText) return deterministic;
    return {
      ...deterministic,
      source: `Dual-Asset ICT Quant + ${model}`,
      aiBriefTh: aiText
    };
  } catch (err) {
    console.warn(`[narrative] Gemini fallback: ${err.message}`);
    return deterministic;
  }
}
