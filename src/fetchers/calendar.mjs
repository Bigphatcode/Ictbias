import { HIGH_IMPACT_TIER1_KEYWORDS } from '../config.mjs';
import { formatInZone, getZonedParts } from '../timezone.mjs';

function isTier1Event(title = '') {
  const upper = title.toUpperCase();
  return HIGH_IMPACT_TIER1_KEYWORDS.some((kw) => upper.includes(kw.toUpperCase()));
}

/**
 * Fetches this week's economic calendar from ForexFactory public feed (zero API key).
 * Filters USD events + High-Impact spillover events, and evaluates ICT Seek & Destroy risk.
 */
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
          isTodayNY: nyParts.dateKey === todayNY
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

    // ICT Seek & Destroy Condition Assessment
    const hasMajorTier1Soon = upcomingUsdRed6h.some((e) =>
      /CPI|NFP|Non-Farm|FOMC|Federal Funds|PCE|Powell/i.test(e.title)
    );
    const hasMajorTier1LaterToday = usdRedToday.some(
      (e) => !e.isPast && /CPI|NFP|Non-Farm|FOMC|Federal Funds|PCE/i.test(e.title)
    );

    let eventRiskLevel = 'LOW';
    let seekAndDestroyWarning = false;
    let eventRiskReasonTh = 'ไม่มีข่าวแดง Tier-1 ใกล้ตัว — เทรดตามโครงสร้าง ICT Killzone ปกติได้';

    if (hasMajorTier1Soon) {
      eventRiskLevel = 'EXTREME';
      seekAndDestroyWarning = true;
      const nextNames = upcomingUsdRed6h.map((e) => `${e.title} (${e.timeTH.slice(11)} น.)`).join(', ');
      eventRiskReasonTh = `⚠️ SEEK & DESTROY ALERT: มีข่าวแดงใหญ่ใน 6 ชม. ข้างหน้า (${nextNames}) — ระวังการกวาด Stop 2 ฝั่งก่อนข่าวออก ควรรอข่าวออกและดูการสร้างโครงสร้างใหม่`;
    } else if (hasMajorTier1LaterToday) {
      eventRiskLevel = 'HIGH';
      seekAndDestroyWarning = true;
      eventRiskReasonTh = '⚠️ วันนี้มีข่าวแดงใหญ่สหรัฐฯ ช่วง NY — ช่วง Asian/London มักแกว่งสะสมสภาพคล่อง (Consolidation/Judas)';
    } else if (recentlyReleasedUsdRed.length > 0) {
      eventRiskLevel = 'POST_NEWS_VOLATILE';
      eventRiskReasonTh = `ข่าวแดงเพิ่งประกาศ (${recentlyReleasedUsdRed.map((e) => e.title).join(', ')}) — โฟกัสการยืนยันโครงสร้างหลังข่าว (Displacement + FVG) และ SMT`;
    } else if (nyWeekday === 1 && usdRedToday.length === 0) {
      eventRiskLevel = 'MODERATE';
      eventRiskReasonTh = 'วันจันทร์ไร้ข่าวแดงสหรัฐฯ — ตามตำรา ICT มักเป็นวันสะสมสภาพคล่อง (Accumulation) เพื่อรอเทรดตัวจริงวันอังคาร–พฤหัส';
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
      weekHighImpact: events.filter((e) => e.impact === 'High' || (e.country === 'USD' && e.impact === 'Medium')).slice(0, 25)
    };
  } catch (err) {
    console.warn(`[calendar] ForexFactory failed: ${err.message}`);
    if (cachedCalendar) return { ...cachedCalendar, staleFallback: true };
    return {
      eventRiskLevel: 'UNKNOWN',
      seekAndDestroyWarning: false,
      eventRiskReasonTh: 'ไม่สามารถดึงปฏิทินข่าวได้ชั่วคราว — โปรดตรวจสอบ ForexFactory ด้วยตนเองก่อนเทรด',
      usdRedToday: [],
      upcomingUsdRed6h: [],
      upcomingUsdRed24h: [],
      recentlyReleasedUsdRed: [],
      weekHighImpact: []
    };
  }
}
