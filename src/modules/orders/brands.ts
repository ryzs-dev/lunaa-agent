import { OrderChannel } from './channels';

// Whose sale an order is. CleanMe is another shop whose sales are logged in the same Converra
// workspace. Its orders are kept in this CRM but stay out of every Lunaa figure, the Lunaa order
// sheet and automatic parcel booking.
export const BRANDS = ['lunaa', 'cleanme'] as const;
export type Brand = (typeof BRANDS)[number];

export const BRAND_LABEL: Record<Brand, string> = { lunaa: 'LUNAA', cleanme: 'CleanMe' };

export function isBrand(value: unknown): value is Brand {
  return (BRANDS as readonly unknown[]).includes(value);
}

// The Pages and numbers connected in Converra: what staff call them, and whose they are.
// A Page that isn't listed is Lunaa's and shows without a name, so add new ones here.
export type SalesPage = { id: string; name: string; channel: OrderChannel; brand: Brand };

export const SALES_PAGES: SalesPage[] = [
  { id: 'eb26430e-a06f-4e3b-9532-f5e40e0298bb', name: 'LUNAA', channel: 'messenger', brand: 'lunaa' },
  { id: '79b77455-2621-43a3-8a4a-e9047d9d5e29', name: 'Lunaa私护好轻松', channel: 'messenger', brand: 'lunaa' },
  { id: 'efea24a0-7e26-4e9b-acb9-ecad92991289', name: 'LUNAA Official', channel: 'messenger', brand: 'lunaa' },
  { id: 'a9e36715-e1fc-487f-bb29-3edddfa25a92', name: 'CleanMe排油王', channel: 'messenger', brand: 'cleanme' },
  { id: '7ccd22ea-688d-4343-8923-fd401195ba2c', name: 'LUNAA', channel: 'instagram', brand: 'lunaa' },
  { id: '3028f9cd-6f54-47cb-909a-dfa9aebc138a', name: '+60 11-5869 9901', channel: 'whatsapp', brand: 'lunaa' },
  { id: '04cd3ced-d674-4e51-a52a-e150db91e517', name: '+60 12-433 3592', channel: 'whatsapp', brand: 'lunaa' },
];

const byId = new Map(SALES_PAGES.map((page) => [page.id, page]));
const UUID_LIKE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The Page id as Converra sent it, or null when it isn't one. */
export function readPageId(value: unknown): string | null {
  const id = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return UUID_LIKE.test(id) ? id : null;
}

export function pageName(id: string | null | undefined): string | null {
  return (id && byId.get(id)?.name) || null;
}

export function brandOfPage(value: unknown): Brand {
  return byId.get(readPageId(value) ?? '')?.brand ?? 'lunaa';
}
