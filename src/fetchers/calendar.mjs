import { HIGH_IMPACT_TIER1_KEYWORDS } from '../config.mjs';
import { formatInZone, getZonedParts } from '../timezone.mjs';

function isTier1Event(title = '') {
  const upper = title.toUpperCase();
  return HIGH_IMPACT_TIER1_KEYWORDS.some((kw) => upper.includes(kw.toUpperCase()));
}

/**
 * Provides clear Thai dual-asset impact interpretation (XAUUSD vs NASDAQ)
 * for major macro calendar releases when Actual comes in Higher vs Lower than Forecast.
 */
function buildEventImpactGuide(title = '', country = 'USD') {
  const t = title.toLowerCase();

  if (country !== 'USD') {
    if (country === 'JPY' && /boj|rate|policy|cpi/i.test(t)) {
      return {
        category: 'BOJ / Carry Trade',
        higher: {
          xau: 'POSITIVE',
          nq: 'NEGATIVE',
          summaryTh: 'BOJ ตึงตัว/เยนแข็งแรง → เสี่ยงปิด Yen Carry Trade กดดันหุ้น Tech/NASDAQ แต่หนุน Safe-Haven ทองคำ'
        },
        lower: {
          xau: 'NEUTRAL',
          nq: 'POSITIVE',
          summaryTh: 'BOJ ผ่อนคลาย → หนุนสภาพคล่อง Carry Trade เป็นผลดีต่อ NASDAQ'
        }
      };
    }
    if (country === 'EUR' || country === 'GBP') {
      const isInverse = /unemployment|jobless/i.test(t);
      const strongFx = {
        xau: 'POSITIVE',
        nq: 'MIXED',
        summaryTh: `ตัวเลขหนุนค่าเงิน ${country} แข็ง → กด DXY อ่อนลง ช่วยหนุน XAUUSD ทางอ้อม`
      };
      const weakFx = {
        xau: 'NEGATIVE',
        nq: 'MIXED',
        summaryTh: `ตัวเลขกดดันค่าเงิน ${country} อ่อน → ดัน DXY แข็งขึ้น กดดัน XAUUSD ระยะสั้น`
      };
      return {
        category: `${country} / DXY Spillover`,
        higher: isInverse ? weakFx : strongFx,
        lower: isInverse ? strongFx : weakFx
      };
    }
  }

  // Inflation: CPI, Core CPI, PCE, PPI
  if (/\b(cpi|pce|ppi|inflation)\b/i.test(t)) {
    return {
      category: 'Inflation (เงินเฟ้อ)',
      higher: {
        xau: 'NEGATIVE',
        nq: 'NEGATIVE',
        summaryTh: 'เงินเฟ้อสูงกว่าคาด → ตลาดกลัว Fed คง/ขึ้นดอกเบี้ย (Yield & DXY พุ่ง) กดดันระยะสั้นทั้ง XAUUSD และหนักมากกับ NASDAQ'
      },
      lower: {
        xau: 'POSITIVE',
        nq: 'POSITIVE',
        summaryTh: 'เงินเฟ้อต่ำกว่าคาด → หนุนโอกาส Fed ลดดอกเบี้ย (Real Yield & DXY ร่วง) บวกแรงทั้ง XAUUSD และ NASDAQ!'
      }
    };
  }

  // Fed Rate Decision / FOMC / Powell
  if (/fomc|federal funds|powell|fed chair|rate statement|economic projections/i.test(t)) {
    return {
      category: 'Central Bank (Fed)',
      higher: {
        xau: 'NEGATIVE',
        nq: 'NEGATIVE',
        summaryTh: 'โทน Hawkish / ดอกเบี้ยสูงนาน → Real Yield พุ่ง กดดันทั้ง XAUUSD และหุ้น Growth/NASDAQ'
      },
      lower: {
        xau: 'POSITIVE',
        nq: 'POSITIVE',
        summaryTh: 'โทน Dovish / ส่งสัญญาณลดดอกเบี้ยหรือเพิ่มสภาพคล่อง → บวกแรงทั้ง XAUUSD และ NASDAQ'
      }
    };
  }

  // Unemployment Claims / Unemployment Rate (INVERSE: higher number = weaker labor market!)
  if (/unemployment|jobless claims/i.test(t)) {
    return {
      category: 'Labor Market (ว่างงาน)',
      higher: {
        xau: 'POSITIVE',
        nq: 'NEGATIVE',
        summaryTh: 'คนว่างงานสูงกว่าคาด → ตลาดแรงงานชะลอ (Yield ร่วง หนุน XAUUSD) แต่ถ้าแย่มากจะกดดัน NASDAQ จากความกลัวเศรษฐกิจถดถอย'
      },
      lower: {
        xau: 'NEGATIVE',
        nq: 'POSITIVE',
        summaryTh: 'คนว่างงานต่ำกว่าคาด → เศรษฐกิจยังแข็งแรง (DXY/Yield พุ่ง กดดัน XAUUSD) แต่ดีต่อกำไรบริษัท/NASDAQ ในโหมด Soft Landing'
      }
    };
  }

  // NFP / ADP / JOLTS / Average Hourly Earnings
  if (/non-farm|nfp|adp|jolts|employment change|hourly earnings/i.test(t)) {
    return {
      category: 'Labor Market (จ้างงาน)',
      higher: {
        xau: 'NEGATIVE',
        nq: 'MIXED',
        summaryTh: 'จ้างงานแกร่งกว่าคาด → DXY & US10Y พุ่ง กดดัน XAUUSD ชัดเจน ส่วน NASDAQ ผันผวนสองทาง (เศรษฐกิจดีแต่กลัว Fed ชะลอลดดอกเบี้ย)'
      },
      lower: {
        xau: 'POSITIVE',
        nq: 'MIXED',
        summaryTh: 'จ้างงานแผ่วกว่าคาด → US10Y & DXY ร่วง บวกแรงต่อ XAUUSD ส่วน NASDAQ บวกถ้าแผ่วพอดี ๆ (ลดดอกเบี้ย) แต่ลบหนักถ้าแย่ระดับ Recession'
      }
    };
  }

  // Growth: GDP, Retail Sales, ISM PMI, Empire/Philly Fed, Durable Goods, Consumer Sentiment
  if (/gdp|retail sales|pmi|manufacturing|services|durable goods|consumer|empire state|philly fed|housing|home sales/i.test(t)) {
    return {
      category: 'US Growth (เศรษฐกิจ)',
      higher: {
        xau: 'NEGATIVE',
        nq: 'POSITIVE',
        summaryTh: 'ตัวเลขเศรษฐกิจแกร่งกว่าคาด → หนุนโหมด Risk-On (ผลดีต่อ NASDAQ) แต่ดัน Yield/DXY แข็ง กดดัน XAUUSD'
      },
      lower: {
        xau: 'POSITIVE',
        nq: 'NEGATIVE',
        summaryTh: 'ตัวเลขเศรษฐกิจอ่อนแอกว่าคาด → หนุนความต้องการ Safe-Haven และลดดอกเบี้ย (ผลดีต่อ XAUUSD) แต่กดดัน NASDAQ จากความกังวลชะลอตัว'
      }
    };
  }

  // Treasury Auctions
  if (/bond auction|note auction|treasury/i.test(t)) {
    return {
      category: 'Bond Auction (พันธบัตร)',
      higher: {
        xau: 'NEGATIVE',
        nq: 'NEGATIVE',
        summaryTh: 'Yield ประมูลพุ่งสูง (ดีมานด์บอนด์อ่อน) → กดดัน Valuation ทั้ง NASDAQ และ XAUUSD ระยะสั้น'
      },
      lower: {
        xau: 'POSITIVE',
        nq: 'POSITIVE',
        summaryTh: 'ประมูลบอนด์ดีมาก (Yield ร่วง) → บวกต่อทั้ง XAUUSD และ NASDAQ'
      }
    };
  }

  return {
    category: 'US Macro Data',
    higher: {
      xau: 'NEGATIVE',
      nq: 'MIXED',
      summaryTh: 'สูงกว่าคาดมักหนุน DXY/Yield (ลบต่อ XAUUSD ระยะสั้น) ส่วน NASDAQ ขึ้นอยู่กับว่าตีความเป็นเศรษฐกิจโตหรือดอกเบี้ยค้างสูง'
    },
    lower: {
      xau: 'POSITIVE',
      nq: 'MIXED',
      summaryTh: 'ต่ำกว่าคาดมักกด DXY/Yield (บวกต่อ XAUUSD) ส่วน NASDAQ ระวังแรงขายหากตัวเลขสะท้อนเศรษฐกิจชะลอแรง'
    }
  };
}

export async function fetchEconomicCalendar(now = new Date(), cachedCalendar = null) {
  const url = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    if (!Array.isArray(raw)) throw new Error('Invalid calendar payload');

    const nowMs = now.getTime();
    const todayNY = getZonedParts(now, 'America/New_York').dateKey;

    const events = raw
      .filter((e) => e.country === 'USD' || (e.impact === 'High' && ['EUR', 'GBP', 'JPY', 'CNY'].includes(e.country)))
      .map((e) => {
        const ts = Date.parse(e.date);
        const dt = new Date(ts);
        const nyParts = getZonedParts(dt, 'America/New_York');
        const diffHours = (ts - nowMs) / 3600000;
        const tier1 = e.country === 'USD' && (e.impact === 'High' || isTier1Event(e.title));
        return {
          title: e.title,
          country: e.country,
          impact: e.impact,
          tier1,
          isoDate: e.date,
          timestamp: ts,
          dateKeyNY: nyParts.dateKey,
          timeNY: formatInZone(dt, 'America/New_York'),
          timeTH: formatInZone(dt, 'Asia/Bangkok'),
          forecast: e.forecast || '-',
          previous: e.previous || '-',
          hoursFromNow: Number(diffHours.toFixed(2)),
          isPast: diffHours < 0,
          isTodayNY: nyParts.dateKey === todayNY,
          impactGuide: buildEventImpactGuide(e.title, e.country)
        };
      })
      .sort((a, b) => a.timestamp - b.timestamp);

    const usdRedToday = events.filter((e) => e.country === 'USD' && e.impact === 'High' && e.isTodayNY);
    const usdMediumToday = events.filter((e) => e.country === 'USD' && e.impact === 'Medium' && e.isTodayNY);
    const upcomingUsdRed6h = events.filter(
      (e) => e.country === 'USD' && e.impact === 'High' && e.hoursFromNow > -0.25 && e.hoursFromNow <= 6
    );
    const upcomingUsdRed24h = events.filter(
      (e) => e.country === 'USD' && e.impact === 'High' && e.hoursFromNow > 0 && e.hoursFromNow <= 24
    );
    const recentlyReleasedUsdRed = events.filter(
      (e) => e.country === 'USD' && e.impact === 'High' && e.hoursFromNow <= 0 && e.hoursFromNow >= -4
    );

    const nyWeekday = getZonedParts(now, 'America/New_York').weekday;
    const hasMajorTier1Soon = upcomingUsdRed6h.some((e) =>
      /CPI|NFP|Non-Farm|FOMC|Federal Funds|PCE|Powell/i.test(e.title)
    );
    const hasMajorTier1LaterToday = usdRedToday.some(
      (e) => !e.isPast && /CPI|NFP|Non-Farm|FOMC|Federal Funds|PCE/i.test(e.title)
    );

    let eventRiskLevel = 'LOW';
    let seekAndDestroyWarning = false;
    let eventRiskReasonTh = 'ไม่มีข่าวแดง Tier-1 ใกล้ตัว — สามารถเทรดตามโครงสร้าง ICT Killzone ปกติได้';

    if (hasMajorTier1Soon) {
      eventRiskLevel = 'EXTREME';
      seekAndDestroyWarning = true;
      const nextNames = upcomingUsdRed6h.map((e) => `${e.title} (${e.timeTH.slice(11)} น.)`).join(', ');
      eventRiskReasonTh = `⚠️ SEEK & DESTROY ALERT: มีข่าวแดงใหญ่ใน 6 ชม. (${nextNames}) — ระวังการกวาด Stop 2 ฝั่งก่อนข่าวออก ควรรอ Displacement หลังข่าว`;
    } else if (hasMajorTier1LaterToday) {
      eventRiskLevel = 'HIGH';
      seekAndDestroyWarning = true;
      eventRiskReasonTh = '⚠️ วันนี้มีข่าวแดงใหญ่สหรัฐฯ ช่วง NY — ช่วง Asian/London มักสะสมสภาพคล่องหรือเกิด Judas Swing ก่อนข่าว';
    } else if (recentlyReleasedUsdRed.length > 0) {
      eventRiskLevel = 'POST_NEWS_VOLATILE';
      eventRiskReasonTh = `ข่าวแดงเพิ่งประกาศ (${recentlyReleasedUsdRed.map((e) => e.title).join(', ')}) — โฟกัสโครงสร้างหลังข่าว (MSS + FVG) และ SMT`;
    } else if (nyWeekday === 1 && usdRedToday.length === 0) {
      eventRiskLevel = 'MODERATE';
      eventRiskReasonTh = 'วันจันทร์ไร้ข่าวแดงสหรัฐฯ — ตามตำรา ICT มักเป็นวันสะสมสภาพคล่อง (Accumulation) เพื่อรอขยายตัววันอังคาร–พฤหัส';
    } else if (usdRedToday.length > 0 || usdMediumToday.length > 0) {
      eventRiskLevel = 'MODERATE';
      eventRiskReasonTh = 'มีข่าวสหรัฐฯ ระดับกลาง/สูงวันนี้ — ระมัดระวังช่วง 19:30–22:00 น. ตามเวลาไทย';
    }

    return {
      fetchedAt: now.toISOString(),
      eventRiskLevel,
      seekAndDestroyWarning,
      eventRiskReasonTh,
      nextMajorEvent: upcomingUsdRed24h[0] || events.find((e) => e.country === 'USD' && e.impact === 'High' && !e.isPast) || null,
      usdRedToday,
      upcomingUsdRed6h,
      upcomingUsdRed24h,
      recentlyReleasedUsdRed,
      weekHighImpact: events.filter((e) => e.impact === 'High' || (e.country === 'USD' && e.impact === 'Medium')).slice(0, 35)
    };
  } catch (err) {
    console.warn(`[calendar] ForexFactory failed: ${err.message}`);
    if (cachedCalendar) return { ...cachedCalendar, staleFallback: true };
    return {
      eventRiskLevel: 'UNKNOWN',
      seekAndDestroyWarning: false,
      eventRiskReasonTh: 'ไม่สามารถดึงปฏิทินข่าวได้ชั่วคราว — โปรดตรวจสอบ ForexFactory เพิ่มเติม',
      usdRedToday: [],
      upcomingUsdRed6h: [],
      upcomingUsdRed24h: [],
      recentlyReleasedUsdRed: [],
      weekHighImpact: []
    };
  }
}
