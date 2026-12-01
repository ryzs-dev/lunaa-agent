// The courier name and tracking page customers are sent. Same table as the WhatsApp tracking
// sender (lunaa-extractor src/constants/CourierServiceUrl.ts): change both together.
type Courier = { name: string; url: (trackingNumber: string) => string };

const couriers: Record<string, Courier> = {
  flash: { name: 'Flash Express', url: (n) => `https://www.flashexpress.my/tracking?se=${n}` },
  jnt: { name: 'J&T Express', url: (n) => `https://www.jtexpress.my/tracking/${n}` },
  spx: { name: 'Shopee Express', url: (n) => `https://spx.com.my/track?${n}` },
  sf_express: {
    name: 'SF Express',
    url: (n) => `https://www.sf-international.com/my/en/support/querySupport/waybill?No=${n}`,
  },
  kex: {
    name: 'Kex Express',
    // ABX parcels travel under KEX and have their own page.
    url: (n) => (n.toUpperCase().startsWith('ABX') ? 'https://abxexpress.com.my/tracking' : `https://tracking.my/kex/${n}`),
  },
  poslaju: { name: 'Pos Laju', url: (n) => `https://tracking.pos.com.my/tracking/${n}` },
  dhl: { name: 'DHL', url: (n) => `https://www.dhl.com/my-en/home/tracking.html?tracking-id=${n}` },
  best: { name: 'Best Express', url: (n) => `https://www.best-inc.my/track?bills=${n}` },
  ninjavan: { name: 'Ninja Van', url: (n) => `https://www.ninjavan.co/en-my/tracking?id=${n}` },
};

// Couriers we can book but have no tracking page for: named here, searched for the link.
const namesOnly: Record<string, string> = {
  aramex: 'Aramex',
  bestcargo: 'Best Cargo',
  citylink: 'City-Link Express',
  jntcargo: 'J&T Cargo',
  lex: 'Lazada Logistics',
  lineclear: 'Line Clear Express',
  redly: 'Redly',
  teleport: 'Teleport',
};

const aliases: Record<string, string> = {
  pos_laju: 'poslaju',
  posmalaysia: 'poslaju',
  pos_malaysia: 'poslaju',
  shopee: 'spx',
  shopee_express: 'spx',
  shopeexpress: 'spx',
  spx_express: 'spx',
  spxpromo: 'spx',
  flash_express: 'flash',
  'j&t': 'jnt',
  'j_&_t': 'jnt',
  'j&t_express': 'jnt',
  jnt_express: 'jnt',
  sf: 'sf_express',
  sfexpress: 'sf_express',
  sfexd: 'sf_express',
  sfeconomy: 'sf_express',
  best_express: 'best',
};

const courierKey = (courier: string) => courier.toLowerCase().trim().replace(/[\s-]+/g, '_');

function findCourier(courier: string): Courier | undefined {
  const key = courierKey(courier);
  return couriers[aliases[key] ?? key];
}

export function courierName(courier: string | null | undefined): string {
  const value = courier ?? '';
  return findCourier(value)?.name ?? namesOnly[courierKey(value)] ?? value.trim();
}

export function trackingUrl(courier: string | null | undefined, trackingNumber: string): string {
  const value = courier ?? '';
  const found = findCourier(value);
  if (found) return found.url(trackingNumber);
  return `https://www.google.com/search?q=${encodeURIComponent(`${value} ${trackingNumber} tracking`.trim())}`;
}
