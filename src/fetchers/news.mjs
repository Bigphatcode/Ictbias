function decodeXmlEntities(str = '') {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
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
    items.push({
      source: sourceName,
      title,
      link,
      pubDate,
      timestamp: pubDate ? Date.parse(pubDate) || Date.now() : Date.now(),
      snippet: description.slice(0, 180)
    });
  }
  return items;
}

const GOLD_RELEVANT_RE = /\b(gold|xau|bullion|silver|fed|fomc|powell|treasury|yield|cpi|pce|nfp|payroll|inflation|dollar|dxy|tariff|war|geopolit|middle east|iran|israel|ukraine|china|pboc|central bank|recession|rate cut|rate hike)\b/i;

const BULLISH_GOLD_RE = /(rate cut|dovish|gold (rall|surg|jump|clim|gain|rise|hit|record)|safe[- ]haven|geopolit|escalat|war|tariff|recession|weak(er)? dollar|yields? (fall|drop|slip|tumbl)|inflation fear|central bank buy|stagflation)/i;
const BEARISH_GOLD_RE = /(rate hike|hawkish|gold (fall|drop|slid|tumb|dip|pullback|retreat|slump|sink)|strong(er)? dollar|yields? (surg|jump|rise|soar|climb)|ceasefire|peace deal|hotter.*jobs|higher for longer)/i;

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
  const [fxstreet, fed] = await Promise.all([
    fetchFeed('https://www.fxstreet.com/rss/news', 'FXStreet'),
    fetchFeed('https://www.federalreserve.gov/feeds/press_monetary.xml', 'Federal Reserve')
  ]);

  const combined = [...fxstreet, ...fed]
    .filter((item) => GOLD_RELEVANT_RE.test(`${item.title} ${item.snippet}`))
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 12);

  let bullHits = 0;
  let bearHits = 0;

  const tagged = combined.map((item) => {
    const text = `${item.title} ${item.snippet}`;
    const isBull = BULLISH_GOLD_RE.test(text);
    const isBear = BEARISH_GOLD_RE.test(text);
    let tone = 'NEUTRAL';
    if (isBull && !isBear) {
      tone = 'BULLISH_GOLD';
      bullHits++;
    } else if (isBear && !isBull) {
      tone = 'BEARISH_GOLD';
      bearHits++;
    }
    return { ...item, tone };
  });

  return {
    headlines: tagged.slice(0, 8),
    bullHits,
    bearHits,
    netTone: bullHits > bearHits ? 'BULLISH' : bearHits > bullHits ? 'BEARISH' : 'MIXED'
  };
}
