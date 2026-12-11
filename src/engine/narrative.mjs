/**
 * Generates a sharp Thai ICT Trader Playbook from the computed quantitative + ICT snapshot.
 * - Always produces a zero-hallucination deterministic playbook first.
 * - Optionally enhances with Google Gemini Free Tier if GEMINI_API_KEY is configured.
 */
export function buildDeterministicNarrative({ checkpoint, biasModel, ict, calendar, market, fred }) {
  const isBull = biasModel.totalScore >= 10;
  const isBear = biasModel.totalScore <= -10;
  const spot = ict.spotPrice;
  const midnight = ict.keyLevels.midnightOpen;

  // 1. Headline Verdict
  let stanceLine = '';
  if (biasModel.seekAndDestroyActive) {
    stanceLine = `⚠️ โหมดระมัดระวังพิเศษ (${biasModel.conviction}): คะแนนรวม ${biasModel.totalScore > 0 ? '+' : ''}${biasModel.totalScore}/100 แต่มีเงื่อนไข Seek & Destroy / ข่าวแดงใกล้ตัว ควรลดไซส์หรือรอข่าว/การกวาด Stop ฝั่งแรกให้จบก่อน`;
  } else if (isBull) {
    stanceLine = `🟢 เน้นหน้า BUY (${biasModel.biasTh}) ด้วยคะแนน ${biasModel.totalScore > 0 ? '+' : ''}${biasModel.totalScore}/100 — ${biasModel.alignedHtfSession ? 'HTF และ Session สอดคล้องกันดีมาก' : 'ระวังจังหวะย่อพักตัวระหว่าง Session'}`;
  } else if (isBear) {
    stanceLine = `🔴 เน้นหน้า SELL (${biasModel.biasTh}) ด้วยคะแนน ${biasModel.totalScore}/100 — ${biasModel.alignedHtfSession ? 'HTF และ Session กดดันลงสอดคล้องกัน' : 'ระวังแรงเด้งสวนจากเทรนด์ใหญ่'}`;
  } else {
    stanceLine = `🟡 โหมด NEUTRAL (${biasModel.totalScore > 0 ? '+' : ''}${biasModel.totalScore}/100) — แรงซื้อและแรงขายถ่วงดุลกัน แนะนำรอราคากวาด Liquidity ขอบกรอบ (Asian/PDH/PDL) พร้อมยืนยัน SMT ก่อนค่อยเข้าเทรด`;
  }

  // 2. ICT Power of 3 / Execution Hint
  let executionHint = '';
  if (isBull) {
    const discountAnchor = midnight ? `ใต้ NY Midnight Open (${midnight})` : `โซน Discount ใกล้ ${ict.keyLevels.pdeq ?? 'Equilibrium'}`;
    const bullFvg = ict.fvgs.h4.bullish[0] || ict.fvgs.daily.bullish[0];
    const fvgText = bullFvg ? ` หรือแถว ${bullFvg.tf} Bullish FVG (${bullFvg.bottom}–${bullFvg.top})` : '';
    executionHint = `แผน ICT (AMD): รอการย่อ/กวาดสภาพคล่องลงมา ${discountAnchor}${fvgText} แล้วหา Market Structure Shift (MSS) + Displacement ขึ้น เพื่อลุ้นเป้าหมาย Draw on Liquidity ที่ ${biasModel.primaryDOL.label} (${biasModel.primaryDOL.price})`;
  } else if (isBear) {
    const premiumAnchor = midnight ? `เหนือ NY Midnight Open (${midnight})` : `โซน Premium ใกล้ ${ict.keyLevels.pdeq ?? 'Equilibrium'}`;
    const bearFvg = ict.fvgs.h4.bearish[0] || ict.fvgs.daily.bearish[0];
    const fvgText = bearFvg ? ` หรือแถว ${bearFvg.tf} Bearish FVG (${bearFvg.bottom}–${bearFvg.top})` : '';
    executionHint = `แผน ICT (AMD): รอการดีด/กวาดสภาพคล่องขึ้นไป ${premiumAnchor}${fvgText} แล้วหา MSS + Displacement ลง เพื่อลุ้นเป้าหมาย Draw on Liquidity ที่ ${biasModel.primaryDOL.label} (${biasModel.primaryDOL.price})`;
  } else {
    executionHint = `แผน ICT: หลีกเลี่ยงการเทรดกลางกรอบ (Current: ${spot}) รอให้ราคาวิ่งไปแตะขอบ Asian/London High-Low หรือ PDH (${ict.keyLevels.pdh}) / PDL (${ict.keyLevels.pdl}) แล้วค่อยดู SMT Divergence เพื่อจับจังหวะ Turtle Soup / Judas Swing`;
  }

  // 3. Macro & Intermarket Driver Summary
  const smtFlags = [];
  if (ict.smt.goldSilver.signal.includes('SMT')) smtFlags.push(`XAU/XAG: ${ict.smt.goldSilver.signal}`);
  if (ict.smt.goldDxy.signal.includes('SMT')) smtFlags.push(`XAU/DXY: ${ict.smt.goldDxy.signal}`);
  const smtLine = smtFlags.length
    ? `พบสัญญาณ SMT สำคัญ (${smtFlags.join(', ')})`
    : `ยังไม่พบ SMT Divergence ชัดเจนบน H1 (DXY ${market.quotes.dxy?.price ?? '-'}, US10Y ${market.quotes.us10y?.price ?? '-'}%, Real Yield 10Y ${fred.realYield10y?.value ?? '-'}%)`;

  // 4. Invalidation & Risk Guard
  const invalidationLine = `จุดเสียทรง (Invalidation): หากแท่ง H1/H4 ปิดทะลุ ${biasModel.invalidationLevel.label} (${biasModel.invalidationLevel.price}) ให้ยกเลิก Bias นี้ทันที`;

  return {
    source: 'Deterministic ICT Quant Engine',
    headlineTh: stanceLine,
    sessionFocusTh: checkpoint.focusTh,
    executionPlanTh: executionHint,
    macroSmtLineTh: smtLine,
    riskNoteTh: calendar.eventRiskReasonTh,
    invalidationTh: invalidationLine
  };
}

export async function enhanceNarrativeWithGemini(deterministic, snapshot) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return deterministic;

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = `คุณคือนักวิเคราะห์ XAUUSD สาย ICT + Macro Quant มืออาชีพ สรุปแผนการเทรดสั้นกระชับเป็นภาษาไทย 4 บรรทัด จากข้อมูลจริงด้านล่างนี้เท่านั้น (ห้ามแต่งตัวเลขเอง):
- Session: ${snapshot.checkpoint.labelTh}
- XAUUSD Spot: ${snapshot.ict.spotPrice} | Composite Bias: ${snapshot.bias.bias} (${snapshot.bias.totalScore}/100) | HTF: ${snapshot.bias.htfScore} | Session: ${snapshot.bias.sessionScore}
- Pillars: Macro ${snapshot.bias.pillarTotals.macro}/30, ICT ${snapshot.bias.pillarTotals.ict}/30, SMT/Intermarket ${snapshot.bias.pillarTotals.intermarket}/15, Positioning ${snapshot.bias.pillarTotals.positioning}/15, Risk ${snapshot.bias.pillarTotals.riskRegime}/10
- Key Levels: Midnight Open=${snapshot.ict.keyLevels.midnightOpen}, PDH=${snapshot.ict.keyLevels.pdh}, PDL=${snapshot.ict.keyLevels.pdl}, Asian=${snapshot.ict.sessions.asian?.low}-${snapshot.ict.sessions.asian?.high}, London=${snapshot.ict.sessions.london?.low}-${snapshot.ict.sessions.london?.high}
- SMT: Gold/Silver=${snapshot.ict.smt.goldSilver.signal}, Gold/DXY=${snapshot.ict.smt.goldDxy.signal}
- Macro: DXY=${snapshot.market.dxy?.price}, US10Y=${snapshot.market.us10y?.price}%, TIPS Real Yield=${snapshot.fred.realYield10y?.value}%, VIX=${snapshot.market.vix?.price}
- Event Risk: ${snapshot.calendar.eventRiskLevel} — ${snapshot.calendar.eventRiskReasonTh}
- Primary DOL: ${snapshot.bias.primaryDOL.label} (${snapshot.bias.primaryDOL.price}) | Invalidation: ${snapshot.bias.invalidationLevel.label} (${snapshot.bias.invalidationLevel.price})
- Top Headlines: ${(snapshot.news.headlines || []).slice(0, 3).map((h) => h.title).join(' ; ')}

ตอบเป็นภาษาไทยแบบ bullet 4 ข้อสั้น ๆ ชัดเจน: (1) ภาพรวม Bias & เหตุผลหลัก (2) แผนเข้าเทรดตาม ICT Killzone & PD Array (3) สิ่งที่ต้องระวัง/ข่าวแดง (4) เป้าหมาย DOL และจุด Invalidation`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.25, maxOutputTokens: 450 }
      }),
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    const aiText = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!aiText) return deterministic;
    return {
      ...deterministic,
      source: `ICT Quant Engine + ${model}`,
      aiBriefTh: aiText
    };
  } catch (err) {
    console.warn(`[narrative] Gemini fallback to deterministic: ${err.message}`);
    return deterministic;
  }
}
