"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SALES_PAGES = exports.BRAND_LABEL = exports.BRANDS = void 0;
exports.isBrand = isBrand;
exports.readPageId = readPageId;
exports.pageName = pageName;
exports.brandOfPage = brandOfPage;
// Whose sale an order is. CleanMe is another shop whose sales are logged in the same Converra
// workspace. Its orders are kept in this CRM but stay out of every Lunaa figure, the Lunaa order
// sheet and automatic parcel booking.
exports.BRANDS = ['lunaa', 'cleanme'];
exports.BRAND_LABEL = { lunaa: 'LUNAA', cleanme: 'CleanMe' };
function isBrand(value) {
    return exports.BRANDS.includes(value);
}
exports.SALES_PAGES = [
    { id: 'eb26430e-a06f-4e3b-9532-f5e40e0298bb', name: 'LUNAA', channel: 'messenger', brand: 'lunaa' },
    { id: '79b77455-2621-43a3-8a4a-e9047d9d5e29', name: 'Lunaa私护好轻松', channel: 'messenger', brand: 'lunaa' },
    { id: 'efea24a0-7e26-4e9b-acb9-ecad92991289', name: 'LUNAA Official', channel: 'messenger', brand: 'lunaa' },
    { id: 'a9e36715-e1fc-487f-bb29-3edddfa25a92', name: 'CleanMe排油王', channel: 'messenger', brand: 'cleanme' },
    { id: '7ccd22ea-688d-4343-8923-fd401195ba2c', name: 'LUNAA', channel: 'instagram', brand: 'lunaa' },
    { id: '3028f9cd-6f54-47cb-909a-dfa9aebc138a', name: '+60 11-5869 9901', channel: 'whatsapp', brand: 'lunaa' },
    { id: '04cd3ced-d674-4e51-a52a-e150db91e517', name: '+60 12-433 3592', channel: 'whatsapp', brand: 'lunaa' },
];
const byId = new Map(exports.SALES_PAGES.map((page) => [page.id, page]));
const UUID_LIKE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** The Page id as Converra sent it, or null when it isn't one. */
function readPageId(value) {
    const id = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return UUID_LIKE.test(id) ? id : null;
}
function pageName(id) {
    var _a;
    return (id && ((_a = byId.get(id)) === null || _a === void 0 ? void 0 : _a.name)) || null;
}
function brandOfPage(value) {
    var _a, _b, _c;
    return (_c = (_b = byId.get((_a = readPageId(value)) !== null && _a !== void 0 ? _a : '')) === null || _b === void 0 ? void 0 : _b.brand) !== null && _c !== void 0 ? _c : 'lunaa';
}
