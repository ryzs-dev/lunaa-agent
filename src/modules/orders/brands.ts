// Whose sale an order is. CleanMe is another shop whose sales are logged in the same Converra
// workspace. Its orders are kept in this CRM but stay out of every Lunaa figure, the Lunaa order
// sheet and automatic parcel booking.
export const BRANDS = ['lunaa', 'cleanme'] as const;
export type Brand = (typeof BRANDS)[number];

export const BRAND_LABEL: Record<Brand, string> = { lunaa: 'LUNAA', cleanme: 'CleanMe' };

export function isBrand(value: unknown): value is Brand {
  return (BRANDS as readonly unknown[]).includes(value);
}

// Converra's Pages that belong to another shop. Every other Page and number is Lunaa's.
const PAGE_BRANDS: Record<string, Brand> = {
  // CleanMe排油王 (Messenger)
  'a9e36715-e1fc-487f-bb29-3edddfa25a92': 'cleanme',
};

export function brandOfPage(pageId: unknown): Brand {
  return (typeof pageId === 'string' && PAGE_BRANDS[pageId.trim().toLowerCase()]) || 'lunaa';
}
