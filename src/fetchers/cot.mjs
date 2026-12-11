import { round } from './market.mjs';

function computeCotIndex(values) {
  // Williams %R style 0-100 normalization over the provided lookback window
  if (!values || values.length < 4) return null;
  const current = values[0];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return 50;
  return round(((current - min) / (max - min)) * 100, 1);
}

/**
 * Fetches CFTC Disaggregated Futures Only report for COMEX Gold (code 088691).
 * Zero API key needed via public CFTC Socrata Open Data API.
 */
export async function fetchGoldCot(cachedCot = null) {
  const url =
    'https://publicreporting.cftc.gov/resource/72hh-3qpy.json' +
    '?cftc_contract_market_code=088691' +
    '&$order=report_date_as_yyyy_mm_dd%20DESC' +
    '&$limit=55';

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(18000)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = await res.json();
      if (!Array.isArray(rows) || rows.length < 4) throw new Error('Empty CFTC dataset');

      const parsed = rows.map((r) => {
        const oi = Number(r.open_interest_all || 0);
        const mmLong = Number(r.m_money_positions_long_all || 0);
        const mmShort = Number(r.m_money_positions_short_all || 0);
        const pmLong = Number(r.prod_merc_positions_long || 0);
        const pmShort = Number(r.prod_merc_positions_short || 0);
        const swapLong = Number(r.swap_positions_long_all || 0);
        // Note: CFTC API column intentionally has double underscore in swap__positions_short_all
        const swapShort = Number(r.swap__positions_short_all || 0);
        const commLong = pmLong + swapLong;
        const commShort = pmShort + swapShort;

        return {
          date: (r.report_date_as_yyyy_mm_dd || '').slice(0, 10),
          openInterest: oi,
          mmLong,
          mmShort,
          mmNet: mmLong - mmShort,
          commLong,
          commShort,
          commNet: commLong - commShort,
          prodMercNet: pmLong - pmShort,
          swapNet: swapLong - swapShort
        };
      });

      const latest = parsed[0];
      const prev = parsed[1];
      const mmSeries52 = parsed.slice(0, 52).map((x) => x.mmNet);
      const mmSeries26 = parsed.slice(0, 26).map((x) => x.mmNet);
      const commSeries52 = parsed.slice(0, 52).map((x) => x.commNet);
      const commSeries26 = parsed.slice(0, 26).map((x) => x.commNet);

      const mmIndex52 = computeCotIndex(mmSeries52);
      const mmIndex26 = computeCotIndex(mmSeries26);
      const commIndex52 = computeCotIndex(commSeries52);
      const commIndex26 = computeCotIndex(commSeries26);

      const mmNetChange = latest.mmNet - prev.mmNet;
      const commNetChange = latest.commNet - prev.commNet;
      const oiChange = latest.openInterest - prev.openInterest;

      // ICT Commercials interpretation + Crowded Speculator Warning
      let regime = 'BALANCED';
      let regimeTh = 'สถานะกองทุนสมดุล ไม่มีภาวะ Crowded สุดโต่ง';
      if (mmIndex52 >= 88) {
        regime = 'CROWDED_LONG';
        regimeTh = 'ระวัง! กองทุน Managed Money ถือ Long แน่นมาก (เสี่ยง Long Squeeze / ล้าง Stop)';
      } else if (mmIndex52 <= 15) {
        regime = 'WASHED_OUT_BULLISH';
        regimeTh = 'กองทุนลดสถานะ Long ต่ำมาก + Commercials สะสม (โอกาสดีดกลับสูง)';
      } else if (commIndex26 >= 70 && commNetChange > 0) {
        regime = 'COMMERCIAL_ACCUMULATION';
        regimeTh = 'Commercials (Smart Money) กำลังลด Short / เพิ่ม Net Long — สัญญาณบวกตาม ICT';
      } else if (commIndex26 <= 25 && commNetChange < 0) {
        regime = 'COMMERCIAL_HEDGING_PRESSURE';
        regimeTh = 'Commercials เร่งเปิด Short Hedge หนัก — ระวังแรงกดดันฝั่งบน';
      }

      return {
        reportDate: latest.date,
        openInterest: latest.openInterest,
        oiChange,
        managedMoney: {
          long: latest.mmLong,
          short: latest.mmShort,
          net: latest.mmNet,
          wowChange: mmNetChange,
          cotIndex26w: mmIndex26,
          cotIndex52w: mmIndex52
        },
        commercials: {
          long: latest.commLong,
          short: latest.commShort,
          net: latest.commNet,
          wowChange: commNetChange,
          cotIndex26w: commIndex26,
          cotIndex52w: commIndex52
        },
        regime,
        regimeTh,
        history12w: parsed.slice(0, 12).reverse()
      };
    } catch (err) {
      console.warn(`[cot] Attempt ${attempt} failed: ${err.message}`);
    }
  }

  if (cachedCot && cachedCot.reportDate) {
    return { ...cachedCot, staleFallback: true };
  }
  return { reportDate: null, error: 'CFTC unavailable', managedMoney: {}, commercials: {} };
}
