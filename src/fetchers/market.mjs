import { SYMBOLS } from '../config.mjs';

const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json,text/plain,*/*'
};

async function fetchJson(url, timeoutMs = 12000) {
  const res = await fetch(url, {
    headers: DEFAULT_HEADERS,
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

export async function fetchYahooCandles(symbol, range = '5d', interval = '15m') {
  const encoded = encodeURIComponent(symbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?range=${range}&interval=${interval}&includePrePost=true`;
  try {
    const data = await fetchJson(url);
    const result = data?.chart?.result?.[0];
    if (!result) throw new Error(`Empty chart result for ${symbol}`);
    const timestamps = result.timestamp || [];
    const quote = result.indicators?.quote?.[0] || {};
    const candles = [];
    for (let i = 0; i < timestamps.length; i++) {
      const o = quote.open?.[i];
      const h = quote.high?.[i];
      const l = quote.low?.[i];
      const c = quote.close?.[i];
      const v = quote.volume?.[i] ?? 0;
      if (o == null || h == null || l == null || c == null) continue;
      candles.push({
        time: timestamps[i] * 1000,
        open: Number(o),
        high: Number(h),
        low: Number(l),
        close: Number(c),
        volume: Number(v || 0)
      });
    }
    const meta = result.meta || {};
    const last = candles[candles.length - 1] || null;
    return {
      symbol,
      currency: meta.currency || 'USD',
      regularMarketPrice: meta.regularMarketPrice ?? last?.close ?? null,
      previousClose: meta.chartPreviousClose ?? meta.previousClose ?? null,
      candles
    };
  } catch (err) {
    console.warn(`[market] Failed ${symbol} (${range}/${interval}): ${err.message}`);
    return { symbol, regularMarketPrice: null, previousClose: null, candles: [], error: err.message };
  }
}

export async function fetchLiveSpot(base = 'XAU', quote = 'USD') {
  try {
    const url = `https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/${base}/${quote}`;
    const data = await fetchJson(url, 8000);
    const profiles = data?.[0]?.spreadProfilePrices || [];
    const prime = profiles.find((p) => p.spreadProfile === 'prime') || profiles[0];
    if (prime && prime.bid && prime.ask) {
      const bid = Number(prime.bid);
      const ask = Number(prime.ask);
      return {
        symbol: `${base}${quote}`,
        source: 'Swissquote Spot',
        bid,
        ask,
        mid: Number(((bid + ask) / 2).toFixed(3)),
        spread: Number((ask - bid).toFixed(3)),
        timestamp: data?.[0]?.ts || Date.now()
      };
    }
  } catch (err) {
    console.warn(`[spot] Swissquote ${base}${quote} failed: ${err.message}`);
  }

  if (base === 'XAU') {
    try {
      const data = await fetchJson('https://api.gold-api.com/price/XAU', 8000);
      if (data?.price) {
        const mid = Number(Number(data.price).toFixed(3));
        return {
          symbol: 'XAUUSD',
          source: 'Gold-API Spot',
          bid: mid,
          ask: mid,
          mid,
          spread: 0,
          timestamp: data.updatedAt ? Date.parse(data.updatedAt) : Date.now()
        };
      }
    } catch (err) {
      console.warn(`[spot] Gold-API fallback failed: ${err.message}`);
    }
  }
  return null;
}

export function computeEMA(values, period) {
  if (!values || values.length === 0) return null;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

export function round(v, dp = 2) {
  if (v == null || Number.isNaN(v)) return null;
  const f = 10 ** dp;
  return Math.round(v * f) / f;
}

function summarizeDailySeries(series) {
  const c = series?.candles || [];
  if (c.length < 2) {
    return {
      price: series?.regularMarketPrice ?? null,
      change1d: null,
      change1dPct: null,
      change5dPct: null,
      change20dPct: null,
      ema20: null,
      ema50: null,
      aboveEma20: null,
      aboveEma50: null
    };
  }
  const latest = series.regularMarketPrice ?? c[c.length - 1].close;
  const prev1 = c[c.length - 2]?.close;
  const prev5 = c[Math.max(0, c.length - 6)]?.close;
  const prev20 = c[Math.max(0, c.length - 21)]?.close;
  const closes = c.map((x) => x.close);
  const ema20 = computeEMA(closes, 20);
  const ema50 = computeEMA(closes, 50);

  return {
    price: round(latest, 4),
    prevClose: round(prev1, 4),
    change1d: prev1 ? round(latest - prev1, 4) : null,
    change1dPct: prev1 ? round(((latest - prev1) / prev1) * 100, 2) : null,
    change5dPct: prev5 ? round(((latest - prev5) / prev5) * 100, 2) : null,
    change20dPct: prev20 ? round(((latest - prev20) / prev20) * 100, 2) : null,
    ema20: ema20 != null ? round(ema20, 4) : null,
    ema50: ema50 != null ? round(ema50, 4) : null,
    aboveEma20: ema20 != null ? latest > ema20 : null,
    aboveEma50: ema50 != null ? latest > ema50 : null
  };
}

function computeVolumeFlowProxy(candles, summary) {
  if (!candles || candles.length < 21) return null;
  const recent5 = candles.slice(-5);
  const prev20 = candles.slice(-21, -1);
  const avgVol5 = recent5.reduce((s, x) => s + x.volume, 0) / recent5.length;
  const avgVol20 = prev20.reduce((s, x) => s + x.volume, 0) / prev20.length;
  const signedVol5 = recent5.reduce((s, x) => s + (x.close >= x.open ? x.volume : -x.volume), 0);
  return {
    volRatio5v20: avgVol20 > 0 ? round(avgVol5 / avgVol20, 2) : 1,
    netFlowBias: signedVol5 >= 0 ? 'INFLOW' : 'OUTFLOW',
    change5dPct: summary.change5dPct,
    change20dPct: summary.change20dPct
  };
}

export async function fetchAllMarketData() {
  const [
    spotXau,
    spotXag,
    gold15m,
    gold1h,
    gold1d,
    silver15m,
    silver1h,
    silver1d,
    nq15m,
    nq1h,
    nq1d,
    es1h,
    es1d,
    ym1h,
    ndx1d,
    qqq1d,
    dxy15m,
    dxy1h,
    dxy1d,
    us10y1d,
    us10y1h,
    us30y1d,
    us5y1d,
    vix1d,
    spx1d,
    usdjpy1d,
    usdcny1d,
    wti1d,
    copper1d,
    gld1d,
    gdx1d
  ] = await Promise.all([
    fetchLiveSpot('XAU', 'USD'),
    fetchLiveSpot('XAG', 'USD'),
    fetchYahooCandles(SYMBOLS.goldFutures, '5d', '15m'),
    fetchYahooCandles(SYMBOLS.goldFutures, '1mo', '1h'),
    fetchYahooCandles(SYMBOLS.goldFutures, '6mo', '1d'),
    fetchYahooCandles(SYMBOLS.silverFutures, '5d', '15m'),
    fetchYahooCandles(SYMBOLS.silverFutures, '1mo', '1h'),
    fetchYahooCandles(SYMBOLS.silverFutures, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.nqFutures, '5d', '15m'),
    fetchYahooCandles(SYMBOLS.nqFutures, '1mo', '1h'),
    fetchYahooCandles(SYMBOLS.nqFutures, '6mo', '1d'),
    fetchYahooCandles(SYMBOLS.esFutures, '1mo', '1h'),
    fetchYahooCandles(SYMBOLS.esFutures, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.ymFutures, '1mo', '1h'),
    fetchYahooCandles(SYMBOLS.ndxCash, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.qqq, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.dxy, '5d', '15m'),
    fetchYahooCandles(SYMBOLS.dxy, '1mo', '1h'),
    fetchYahooCandles(SYMBOLS.dxy, '6mo', '1d'),
    fetchYahooCandles(SYMBOLS.us10y, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.us10y, '5d', '1h'),
    fetchYahooCandles(SYMBOLS.us30y, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.us5y, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.vix, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.spx, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.usdjpy, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.usdcny, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.wti, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.copper, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.gld, '3mo', '1d'),
    fetchYahooCandles(SYMBOLS.gdx, '3mo', '1d')
  ]);

  const goldFutPrice = gold15m.regularMarketPrice ?? gold1d.regularMarketPrice;
  const spotPrice = spotXau?.mid ?? goldFutPrice;
  const silverPrice = spotXag?.mid ?? silver15m.regularMarketPrice ?? silver1d.regularMarketPrice;
  const efpSpread = (goldFutPrice != null && spotXau?.mid != null)
    ? round(goldFutPrice - spotXau.mid, 2)
    : null;
  const goldSilverRatio = (spotPrice && silverPrice)
    ? round(spotPrice / silverPrice, 2)
    : null;

  const nqFutPrice = nq15m.regularMarketPrice ?? nq1d.regularMarketPrice;
  const ndxCashPrice = ndx1d.regularMarketPrice;
  const nqBasis = (nqFutPrice != null && ndxCashPrice != null)
    ? round(nqFutPrice - ndxCashPrice, 2)
    : null;

  const goldSummary = summarizeDailySeries(gold1d);
  const silverSummary = summarizeDailySeries(silver1d);
  const nqSummary = summarizeDailySeries(nq1d);
  const esSummary = summarizeDailySeries(es1d);
  const ndxSummary = summarizeDailySeries(ndx1d);
  const qqqSummary = summarizeDailySeries(qqq1d);
  const dxySummary = summarizeDailySeries(dxy1d);
  const us10ySummary = summarizeDailySeries(us10y1d);
  const us30ySummary = summarizeDailySeries(us30y1d);
  const us5ySummary = summarizeDailySeries(us5y1d);
  const vixSummary = summarizeDailySeries(vix1d);
  const spxSummary = summarizeDailySeries(spx1d);
  const usdjpySummary = summarizeDailySeries(usdjpy1d);
  const usdcnySummary = summarizeDailySeries(usdcny1d);
  const wtiSummary = summarizeDailySeries(wti1d);
  const copperSummary = summarizeDailySeries(copper1d);
  const gldSummary = summarizeDailySeries(gld1d);
  const gdxSummary = summarizeDailySeries(gdx1d);

  const copperGoldRatio = (copperSummary.price && spotPrice)
    ? round((copperSummary.price / spotPrice) * 1000, 3)
    : null;

  const gdxGldChange5d = (gdxSummary.change5dPct != null && gldSummary.change5dPct != null)
    ? round(gdxSummary.change5dPct - gldSummary.change5dPct, 2)
    : null;

  const nqEsSpread5d = (nqSummary.change5dPct != null && esSummary.change5dPct != null)
    ? round(nqSummary.change5dPct - esSummary.change5dPct, 2)
    : null;

  const gldFlowProxy = computeVolumeFlowProxy(gld1d.candles, gldSummary);
  const qqqFlowProxy = computeVolumeFlowProxy(qqq1d.candles, qqqSummary);

  const us10yIntradayChangeBps = (() => {
    const c = us10y1h.candles;
    if (!c || c.length < 6) return us10ySummary.change1d != null ? round(us10ySummary.change1d * 100, 1) : null;
    const latest = us10y1h.regularMarketPrice ?? c[c.length - 1].close;
    const back = c[Math.max(0, c.length - 8)].close;
    return round((latest - back) * 100, 1);
  })();

  return {
    spotXau,
    spotXag,
    quotes: {
      xauSpot: round(spotPrice, 2),
      goldFutures: round(goldFutPrice, 2),
      efpSpread,
      nqFutures: round(nqFutPrice, 2),
      ndxCash: round(ndxCashPrice, 2),
      nqBasis,
      nqEsSpread5d,
      xagSpot: round(silverPrice, 3),
      goldSilverRatio,
      copperGoldRatio,
      gdxGldSpread5d: gdxGldChange5d,
      gold: goldSummary,
      silver: silverSummary,
      nq: nqSummary,
      es: esSummary,
      ndx: ndxSummary,
      qqq: { ...qqqSummary, flowProxy: qqqFlowProxy },
      dxy: dxySummary,
      us10y: { ...us10ySummary, intradayChangeBps: us10yIntradayChangeBps },
      us30y: us30ySummary,
      us5y: us5ySummary,
      vix: vixSummary,
      spx: spxSummary,
      usdjpy: usdjpySummary,
      usdcny: usdcnySummary,
      wti: wtiSummary,
      copper: copperSummary,
      gld: { ...gldSummary, flowProxy: gldFlowProxy },
      gdx: gdxSummary
    },
    series: {
      gold15m: gold15m.candles,
      gold1h: gold1h.candles,
      gold1d: gold1d.candles,
      silver15m: silver15m.candles,
      silver1h: silver1h.candles,
      nq15m: nq15m.candles,
      nq1h: nq1h.candles,
      nq1d: nq1d.candles,
      es1h: es1h.candles,
      ym1h: ym1h.candles,
      dxy15m: dxy15m.candles,
      dxy1h: dxy1h.candles,
      dxy1d: dxy1d.candles
    }
  };
}
