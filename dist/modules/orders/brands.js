"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BRAND_LABEL = exports.BRANDS = void 0;
exports.isBrand = isBrand;
exports.brandOfPage = brandOfPage;
// Whose sale an order is. CleanMe is another shop whose sales are logged in the same Converra
// workspace. Its orders are kept in this CRM but stay out of every Lunaa figure, the Lunaa order
// sheet and automatic parcel booking.
exports.BRANDS = ['lunaa', 'cleanme'];
exports.BRAND_LABEL = { lunaa: 'LUNAA', cleanme: 'CleanMe' };
function isBrand(value) {
    return exports.BRANDS.includes(value);
}
// Converra's Pages that belong to another shop. Every other Page and number is Lunaa's.
const PAGE_BRANDS = {
    // CleanMe排油王 (Messenger)
    'a9e36715-e1fc-487f-bb29-3edddfa25a92': 'cleanme',
};
function brandOfPage(pageId) {
    return (typeof pageId === 'string' && PAGE_BRANDS[pageId.trim().toLowerCase()]) || 'lunaa';
}
