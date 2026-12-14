import type {
  OrderbookAnalysisSummary,
  OrderbookLevel,
  OrderbookState,
  OrderbookWallInfo,
} from '../types/trading';

interface RawBookLevel {
  price: number;
  size: number;
}

function normalizeLevels(
  levels: (OrderbookLevel | RawBookLevel | [string | number, string | number])[]
): RawBookLevel[] {
  const out: RawBookLevel[] = [];
  for (const lvl of levels || []) {
    if (Array.isArray(lvl)) {
      const price = Number(lvl[0]);
      const size = Number(lvl[1]);
      if (Number.isFinite(price) && price > 0 && Number.isFinite(size) && size > 0) {
        out.push({ price, size });
      }
    } else if (lvl && typeof lvl === 'object') {
      const price = Number(lvl.price);
      const size = Number(lvl.size);
      if (Number.isFinite(price) && price > 0 && Number.isFinite(size) && size > 0) {
        out.push({ price, size });
      }
    }
  }
  return out;
}

export function analyzeOrderbookDepth(
  input:
    | Pick<OrderbookState, 'bids' | 'asks' | 'spreadPct' | 'imbalancePct'>
    | {
        bids: (OrderbookLevel | RawBookLevel | [string | number, string | number])[];
        asks: (OrderbookLevel | RawBookLevel | [string | number, string | number])[];
        spreadPct?: number;
        imbalancePct?: number;
      },
  referencePrice: number
): OrderbookAnalysisSummary {
  const bids = normalizeLevels(input.bids).sort((a, b) => b.price - a.price).slice(0, 20);
  const asks = normalizeLevels(input.asks).sort((a, b) => a.price - b.price).slice(0, 20);

  const bestBid = bids[0]?.price || 0;
  const bestAsk = asks[0]?.price || 0;
  const midPrice =
    referencePrice > 0
      ? referencePrice
      : bestBid > 0 && bestAsk > 0
        ? (bestBid + bestAsk) / 2
        : bestBid || bestAsk || 0;

  const computedSpreadPct =
    bestBid > 0 && bestAsk > bestBid ? ((bestAsk - bestBid) / bestAsk) * 100 : 0;
  const spreadPct =
    typeof input.spreadPct === 'number' && Number.isFinite(input.spreadPct) && input.spreadPct > 0
      ? input.spreadPct
      : computedSpreadPct;

  const bidDepthTotal = bids.reduce((sum, b) => sum + b.size, 0);
  const askDepthTotal = asks.reduce((sum, a) => sum + a.size, 0);

  const bidNotionalTotal = bids.reduce((sum, b) => sum + b.price * b.size, 0);
  const askNotionalTotal = asks.reduce((sum, a) => sum + a.price * a.size, 0);

  const top5BidNotionalUsd = bids.slice(0, 5).reduce((sum, b) => sum + b.price * b.size, 0);
  const top5AskNotionalUsd = asks.slice(0, 5).reduce((sum, a) => sum + a.price * a.size, 0);

  const computedImbalance =
    bidNotionalTotal + askNotionalTotal > 0
      ? ((bidNotionalTotal - askNotionalTotal) / (bidNotionalTotal + askNotionalTotal)) * 100
      : 0;
  const imbalancePct =
    typeof input.imbalancePct === 'number' &&
    Number.isFinite(input.imbalancePct) &&
    (bids.length === 0 || asks.length === 0)
      ? input.imbalancePct
      : computedImbalance;

  const depthRatioBidToAsk =
    askNotionalTotal > 0
      ? Number((bidNotionalTotal / askNotionalTotal).toFixed(2))
      : bidNotionalTotal > 0
        ? 2
        : 1;

  // Detect strongest Bid wall (demand support cushion within 4% below current price)
  let strongestBidWall: OrderbookWallInfo | null = null;
  for (const b of bids) {
    const notionalUsd = b.price * b.size;
    const distancePct = midPrice > 0 ? ((midPrice - b.price) / midPrice) * 100 : 0;
    if (distancePct >= -0.05 && distancePct <= 4.0) {
      if (!strongestBidWall || notionalUsd > strongestBidWall.notionalUsd) {
        strongestBidWall = {
          price: b.price,
          size: b.size,
          notionalUsd: Number(notionalUsd.toFixed(2)),
          distancePct: Number(Math.max(0, distancePct).toFixed(3)),
        };
      }
    }
  }

  // Detect strongest Ask wall (supply resistance ceiling within 4% above current price)
  let strongestAskWall: OrderbookWallInfo | null = null;
  for (const a of asks) {
    const notionalUsd = a.price * a.size;
    const distancePct = midPrice > 0 ? ((a.price - midPrice) / midPrice) * 100 : 0;
    if (distancePct >= -0.05 && distancePct <= 4.0) {
      if (!strongestAskWall || notionalUsd > strongestAskWall.notionalUsd) {
        strongestAskWall = {
          price: a.price,
          size: a.size,
          notionalUsd: Number(notionalUsd.toFixed(2)),
          distancePct: Number(Math.max(0, distancePct).toFixed(3)),
        };
      }
    }
  }

  const liquidityBias: OrderbookAnalysisSummary['liquidityBias'] =
    imbalancePct >= 10 || depthRatioBidToAsk >= 1.22
      ? 'BID_DOMINANT'
      : imbalancePct <= -10 || depthRatioBidToAsk <= 0.82
        ? 'ASK_DOMINANT'
        : 'BALANCED';

  return {
    spreadPct: Number(spreadPct.toFixed(4)),
    imbalancePct: Number(imbalancePct.toFixed(1)),
    bidDepthTotal: Number(bidDepthTotal.toFixed(4)),
    askDepthTotal: Number(askDepthTotal.toFixed(4)),
    top5BidNotionalUsd: Number(top5BidNotionalUsd.toFixed(2)),
    top5AskNotionalUsd: Number(top5AskNotionalUsd.toFixed(2)),
    depthRatioBidToAsk,
    strongestBidWall,
    strongestAskWall,
    topBids: bids.slice(0, 6).map((b) => ({ price: b.price, size: Number(b.size.toFixed(4)) })),
    topAsks: asks.slice(0, 6).map((a) => ({ price: a.price, size: Number(a.size.toFixed(4)) })),
    liquidityBias,
  };
}
