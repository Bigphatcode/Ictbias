export const SYMBOLS = {
  goldFutures: 'GC=F',
  silverFutures: 'SI=F',
  nqFutures: 'NQ=F',
  esFutures: 'ES=F',
  ymFutures: 'YM=F',
  ndxCash: '^NDX',
  qqq: 'QQQ',
  dxy: 'DX-Y.NYB',
  us10y: '^TNX',
  us30y: '^TYX',
  us5y: '^FVX',
  vix: '^VIX',
  spx: '^GSPC',
  usdjpy: 'USDJPY=X',
  usdcny: 'CNY=X',
  wti: 'CL=F',
  copper: 'HG=F',
  gld: 'GLD',
  gdx: 'GDX'
};

export const FRED_SERIES = {
  realYield10y: 'DFII10',     // 10-Year TIPS Constant Maturity Real Yield
  breakeven10y: 'T10YIE',     // 10-Year Breakeven Inflation Rate
  nominal10y: 'DGS10',        // 10-Year Treasury Constant Maturity Rate
  nominal2y: 'DGS2',          // 2-Year Treasury Constant Maturity Rate
  yieldCurve10y2y: 'T10Y2Y'   // 10Y-2Y Treasury Yield Spread
};

export const GOLD_SEASONALITY = {
  1:  { score: 2.0,  label: 'Strong Bullish (Jan Effect & Pre-CNY)' },
  2:  { score: 0.4,  label: 'Mild Bullish (CNY Tail)' },
  3:  { score: -1.0, label: 'Historically Soft (Quarter-End Rebalance)' },
  4:  { score: 1.0,  label: 'Constructive (Spring Accumulation)' },
  5:  { score: 0.2,  label: 'Neutral / Mixed' },
  6:  { score: -0.8, label: 'Historically Soft (Mid-Year Lull)' },
  7:  { score: 1.2,  label: 'Constructive (Summer Rebound)' },
  8:  { score: 1.5,  label: 'Strong Bullish (Jackson Hole / Restocking)' },
  9:  { score: -1.5, label: 'Historically Weakest Month (September Effect)' },
  10: { score: 0.2,  label: 'Mixed (Pre-Diwali Base Building)' },
  11: { score: 1.2,  label: 'Bullish (India Wedding & Diwali Demand)' },
  12: { score: 1.5,  label: 'Strong Bullish (Year-End / Pre-Jan Rally)' }
};

export const NASDAQ_SEASONALITY = {
  1:  { score: 1.2,  label: 'Bullish (January New-Year Inflows)' },
  2:  { score: -0.4, label: 'Mixed / Post-Earnings Consolidation' },
  3:  { score: 0.6,  label: 'Constructive (Q1 Window Dressing)' },
  4:  { score: 1.2,  label: 'Strong Bullish (Spring Tech Rally)' },
  5:  { score: 0.5,  label: 'Mild Bullish (Big Tech Earnings)' },
  6:  { score: 0.2,  label: 'Mixed (Mid-Year Rebalance)' },
  7:  { score: 1.8,  label: 'Historically Strongest Month for Nasdaq' },
  8:  { score: -0.6, label: 'Summer Chop / Low Volume' },
  9:  { score: -1.8, label: 'Historically Weakest Month for Equities' },
  10: { score: 0.8,  label: 'Volatile Bottoming / Q4 Kickoff' },
  11: { score: 1.8,  label: 'Strong Bullish (Year-End Institutional Rally)' },
  12: { score: 1.2,  label: 'Bullish (Santa Claus Rally)' }
};

// ICT Session Checkpoints defined strictly in New York Local Time (America/New_York)
// Auto-handles US/UK Daylight Saving Time (DST) year-round!
export const ICT_CHECKPOINTS = [
  {
    id: 'ASIAN_OPEN',
    label: 'Asian Open & Daily Prep',
    labelTh: 'เปิด Asian + เตรียมแผนรายวัน',
    nyHour: 19,
    nyMinute: 0,
    validDaysNY: [0, 1, 2, 3, 4],
    focusTh: 'สรุปปิด NY เมื่อคืน + กำหนด HTF Bias, IPDA Range และปฏิทินข่าวแดงทั้งวัน'
  },
  {
    id: 'LONDON_OPEN',
    label: 'Asian Close → London Open Killzone',
    labelTh: 'ปิด Asian → เปิด London Open Killzone',
    nyHour: 2,
    nyMinute: 0,
    validDaysNY: [1, 2, 3, 4, 5],
    focusTh: 'เช็กกรอบ Asian High/Low เพื่อจับ Judas Swing ช่วง London Open'
  },
  {
    id: 'NY_PRE_OPEN',
    label: 'London Recap → NY AM Killzone Open',
    labelTh: 'สรุป London → เปิด NY AM (ก่อนข่าว 8:30)',
    nyHour: 7,
    nyMinute: 0,
    validDaysNY: [1, 2, 3, 4, 5],
    focusTh: 'เช็กว่า London กวาด Asian H/L ไปแล้วหรือยัง + เตรียมรับข่าวแดง 8:30 NY & COMEX/NQ Open'
  },
  {
    id: 'NY_POST_NEWS',
    label: 'Post-US Data & Silver Bullet Window',
    labelTh: 'หลังข่าวแดง 8:30 → เตรียมรับ NY 9:30 & Silver Bullet',
    nyHour: 9,
    nyMinute: 15,
    validDaysNY: [1, 2, 3, 4, 5],
    focusTh: 'สรุปผลหลังข่าว 8:30 NY + ปฏิกิริยา Yield/DXY + เช็ก SMT ก่อน Equities Open 9:30 & Silver Bullet (10:00–11:00 NY)'
  },
  {
    id: 'LONDON_CLOSE',
    label: 'London Close Killzone',
    labelTh: 'ช่วง London Close Killzone (PM Fix)',
    nyHour: 11,
    nyMinute: 30,
    validDaysNY: [1, 2, 3, 4, 5],
    focusTh: 'เช็กการปิดทำกำไรฝั่งยุโรป (London Fix/Close) มักเกิด Retracement หรือ Reversal ของวัน'
  },
  {
    id: 'NY_CLOSE',
    label: 'NY Close & Daily Scorecard',
    labelTh: 'ปิดตลาด NY + สรุปความแม่นยำ Bias รายวัน',
    nyHour: 17,
    nyMinute: 5,
    validDaysNY: [1, 2, 3, 4, 5],
    focusTh: 'ปิดแท่ง Daily, อัปเดต PDH/PDL ใหม่ และตรวจผลความแม่นยำของ Bias ทั้ง XAUUSD & NASDAQ'
  }
];

export const PILLAR_WEIGHTS = {
  macro: 30,
  ict: 30,
  intermarket: 15,
  positioning: 15,
  riskRegime: 10
};

export const NQ_PILLAR_WEIGHTS = {
  ratesMacro: 30,
  ict: 30,
  triadSmt: 20,
  flowBreadth: 10,
  riskRegime: 10
};

export const HIGH_IMPACT_TIER1_KEYWORDS = [
  'CPI',
  'Core CPI',
  'Non-Farm',
  'NFP',
  'FOMC',
  'Federal Funds Rate',
  'Powell',
  'Core PCE',
  'PCE Price Index',
  'PPI',
  'Retail Sales',
  'GDP',
  'Unemployment Rate',
  'Unemployment Claims',
  'ISM Manufacturing',
  'ISM Services',
  'JOLTS',
  'ADP'
];
