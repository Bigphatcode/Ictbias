import { formatInZone } from '../timezone.mjs';

function decodeXmlEntities(str = '') {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssItems(xml, sourceName) {
  const items = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches) {
    const title = decodeXmlEntities((block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const link = decodeXmlEntities((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '');
    const pubDate = decodeXmlEntities((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
    const description = decodeXmlEntities((block.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || '');
    if (!title) continue;
    const ts = pubDate ? Date.parse(pubDate) || Date.now() : Date.now();
    items.push({
      source: sourceName,
      title,
      link,
      pubDate,
      timeTH: formatInZone(new Date(ts), 'Asia/Bangkok'),
      timestamp: ts,
      snippet: description.slice(0, 260)
    });
  }
  return items;
}

const RELEVANT_RE = /\b(gold|xau|bullion|silver|nasdaq|tech stocks|nvidia|ai chips|ai earnings|s&p 500|dow jones|wall street|fed|fomc|powell|treasury|yield|us cpi|pce|nfp|payroll|us dollar|greenback|dxy|tariff|trade war|geopolit|middle east|iran|israel|ukraine|pboc|recession|rate cut|rate hike|crude oil|opec|vix|boj)\b/i;
const EXCLUDE_MINOR_FX_RE = /\b(canada|canadian dollar|australian dollar|new zealand dollar|usd\/cad|aud\/usd|nzd\/usd|usd\/chf|eur\/gbp|bank of canada|boc|rba|rbnz)\b/i;

/**
 * Classifies each headline's dual-asset impact on XAUUSD (Gold) AND NASDAQ (US100/NQ)
 * with concise Thai explanation.
 */
function classifyDualImpact(item) {
  const title = item.title || '';
  const text = `${title} ${item.snippet}`;
  let category = 'MACRO';
  let xauImpact = 'NEUTRAL';
  let nqImpact = 'NEUTRAL';
  let impactNoteTh = 'ข่าวข้อมูลตลาดทั่วไป — รอการยืนยันจากปฏิกิริยา Yield และ DXY';

  const isGeoShock = /\b(war|missile|airstrike|military strike|escalat\w*|middle east|iran|israel|ukraine|geopolit\w*|sanctions?|tariffs?|trade war)\b/i.test(text);
  const isPeace = /\b(ceasefire|peace deal|truce|de-escalat\w*|tariff pause|trade deal)\b/i.test(text);
  const isDovish = /\b(rate cuts?|dovish|yields? (fall|drop|slip|tumbl|dip)\w*|cooler inflation|inflation eases|weak(er)? (us )?dollar|dxy (falls?|drops?|slips?)|fed pivot)\b/i.test(text);
  const isHawkish = /\b(rate hikes?|hawkish|higher for longer|hot(ter)? inflation|yields? (surg|jump|rise|soar|climb)\w*|strong(er)? (us )?dollar|dxy (could grind|rises?|surges?|gains?|rallies|higher)|sticky inflation)\b/i.test(text);
  const isRecessionFear = /\b(recession|layoffs?|jobless|economic slowdown|hard landing|bank(ing)? crisis|default|credit stress)\b/i.test(text);
  const isTechBoom = /\b(nasdaq (rall|surg|jump|gain|rise|record)\w*|s&p 500 futures? (rise|gain|jump)\w*|dow jones futures? (gain|rise|jump)\w*|nvidia|ai (boom|earnings|rally)|tech stocks? (rall|surg|jump|gain)\w*|earnings beat)\b/i.test(text);
  const isTechSelloff = /\b(nasdaq (fall|drop|slid|tumb|plunge|selloff)\w*|s&p 500 (falls?|drops?|slides?)|tech (selloff|slump|drop|tumble)|earnings miss|ai bubble)\b/i.test(text);
  const isGoldUp = /\b((gold|silver|xau) (rall|surg|jump|clim|gain|rise|hit|record|rebound)\w*|central bank buy|pboc.*gold)\b/i.test(text);
  const isGoldDown = /\b((gold|silver|xau) (fall|drop|slid|tumb|dip|pullback|retreat|slump|sink)\w*)\b/i.test(text);

  if (isHawkish && !isDovish) {
    category = 'FED_RATES';
    xauImpact = 'NEGATIVE';
    nqImpact = 'NEGATIVE';
    impactNoteTh = 'แนวโน้ม Fed ตึงตัว / DXY และ Yield แข็งค่า → กดดันระยะสั้นทั้ง XAUUSD และหุ้น Tech/NASDAQ';
  } else if (isDovish && !isHawkish) {
    category = 'FED_RATES';
    xauImpact = 'POSITIVE';
    nqImpact = 'POSITIVE';
    impactNoteTh = 'แนวโน้มดอกเบี้ย/Yield ลดลง → ลดต้นทุนค่าเสียโอกาสและเพิ่ม Valuation หุ้นเทค (ผลดีทั้ง XAUUSD และ NASDAQ)';
  } else if (isGeoShock && !isPeace) {
    category = 'GEOPOLITICS';
    xauImpact = 'POSITIVE';
    nqImpact = 'NEGATIVE';
    impactNoteTh = 'ความตึงเครียดภูมิรัฐศาสตร์/สงครามการค้า → หนุนแรงซื้อสินทรัพย์ปลอดภัย (ดีต่อ XAUUSD) แต่กดดัน Risk Assets (เสียต่อ NASDAQ)';
  } else if (isPeace) {
    category = 'GEOPOLITICS';
    xauImpact = 'NEGATIVE';
    nqImpact = 'POSITIVE';
    impactNoteTh = 'ความตึงเครียดคลี่คลาย → ลด Safe-Haven Premium (ลบต่อ XAUUSD) แต่หนุนโหมด Risk-On (ดีต่อ NASDAQ)';
  } else if (isRecessionFear) {
    category = 'RECESSION_RISK';
    xauImpact = 'POSITIVE';
    nqImpact = 'NEGATIVE';
    impactNoteTh = 'ความกังวลเศรษฐกิจชะลอ/ถดถอย → หนุนทองคำจากความคาดหวังลดดอกเบี้ยและ Safe-Haven (ดีต่อ XAUUSD) แต่กดดันกำไรหุ้น (เสียต่อ NASDAQ)';
  } else if (isTechBoom) {
    category = 'NASDAQ_TECH';
    xauImpact = 'NEGATIVE';
    nqImpact = 'POSITIVE';
    impactNoteTh = 'บรรยากาศตลาดหุ้น/AI คึกคัก (Risk-On) → เงินไหลเข้าหุ้น Growth (ดีต่อ NASDAQ) ลดแรงพักเงินในทองคำระยะสั้น';
  } else if (isTechSelloff) {
    category = 'NASDAQ_TECH';
    xauImpact = 'POSITIVE';
    nqImpact = 'NEGATIVE';
    impactNoteTh = 'แรงเทขายหุ้นเทค (Risk-Off) → กดดัน NASDAQ โดยตรง และมักมีเงินหมุนเข้าหาทองคำ (ดีต่อ XAUUSD หากไม่ถึงขั้น Margin Call)';
  } else if (isGoldUp) {
    category = 'GOLD_FLOW';
    xauImpact = 'POSITIVE';
    nqImpact = 'NEUTRAL';
    impactNoteTh = 'มีแรงซื้อเฉพาะตัวในกลุ่มโลหะมีค่า/ทองคำ (ผลดีต่อ XAUUSD โดยตรง)';
  } else if (isGoldDown) {
    category = 'GOLD_FLOW';
    xauImpact = 'NEGATIVE';
    nqImpact = 'NEUTRAL';
    impactNoteTh = 'มีแรงขายทำกำไรในกลุ่มโลหะมีค่า/ทองคำ (ผลเสียต่อ XAUUSD ระยะสั้น)';
  }

  return {
    ...item,
    category,
    xauImpact,
    nqImpact,
    tone: xauImpact === 'POSITIVE' ? 'BULLISH_GOLD' : xauImpact === 'NEGATIVE' ? 'BEARISH_GOLD' : 'NEUTRAL',
    impactNoteTh
  };
}

async function fetchFeed(url, sourceName) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    return parseRssItems(xml, sourceName);
  } catch (err) {
    console.warn(`[news] Feed ${sourceName} failed: ${err.message}`);
    return [];
  }
}

export async function fetchGoldNews() {
  const [fxstreet, fed, cnbcMarkets, cnbcFinance] = await Promise.all([
    fetchFeed('https://www.fxstreet.com/rss/news', 'FXStreet'),
    fetchFeed('https://www.federalreserve.gov/feeds/press_monetary.xml', 'Federal Reserve'),
    fetchFeed('https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258', 'CNBC Markets'),
    fetchFeed('https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664', 'CNBC Finance')
  ]);

  const seen = new Set();
  const combined = [...fxstreet, ...fed, ...cnbcMarkets, ...cnbcFinance]
    .filter((item) => {
      const key = item.title.toLowerCase().slice(0, 60);
      if (seen.has(key)) return false;
      seen.add(key);
      const fullTxt = `${item.title} ${item.snippet}`;
      if (EXCLUDE_MINOR_FX_RE.test(fullTxt) && !/\b(gold|xau|nasdaq|fed|fomc)\b/i.test(fullTxt)) return false;
      return RELEVANT_RE.test(fullTxt);
    })
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 24)
    .map(classifyDualImpact);

  const xauBull = combined.filter((x) => x.xauImpact === 'POSITIVE').length;
  const xauBear = combined.filter((x) => x.xauImpact === 'NEGATIVE').length;
  const nqBull = combined.filter((x) => x.nqImpact === 'POSITIVE').length;
  const nqBear = combined.filter((x) => x.nqImpact === 'NEGATIVE').length;

  return {
    headlines: combined,
    bullHits: xauBull,
    bearHits: xauBear,
    netTone: xauBull > xauBear ? 'BULLISH' : xauBear > xauBull ? 'BEARISH' : 'MIXED',
    nqBullHits: nqBull,
    nqBearHits: nqBear,
    nqNetTone: nqBull > nqBear ? 'BULLISH' : nqBear > nqBull ? 'BEARISH' : 'MIXED'
  };
}
