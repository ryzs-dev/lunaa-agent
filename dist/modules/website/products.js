"use strict";
// Which CRM product a website item is, from its name and option. The website's product names
// aren't known in advance, so this reads the words Lunaa's products go by in English and
// Chinese. A name that points at more than one product (a set) or at none is left unmatched
// and shown on the Website integration page.
Object.defineProperty(exports, "__esModule", { value: true });
exports.productCodeFor = productCodeFor;
const RULES = [
    { test: /fem\s*-?\s*ros[eé]|益生菌|probiotic/, codes: () => 'rose' },
    { test: /fem\s*-?\s*lift|紧致|精华|essence|(^|\D)2\s*号/, codes: (t) => (/\b10\s*ml/.test(t) ? 'f10ml' : 'f') },
    { test: /inti\s*-?\s*mist|intimate\s+mist|spray|mist|喷雾|(^|\D)3\s*号/, codes: () => 's' },
    { test: /blossom|bloom/, codes: () => 'b' },
    { test: /wash|foam|cleans|慕斯|清洁|(^|\D)1\s*号/, codes: (t) => (/\b30\s*ml/.test(t) ? 'w30ml' : 'w') },
];
function productCodeFor(name, option) {
    const text = `${name} ${option !== null && option !== void 0 ? option : ''}`.toLowerCase();
    const codes = new Set(RULES.filter((rule) => rule.test.test(text))
        .map((rule) => rule.codes(text))
        .filter((code) => !!code));
    return codes.size === 1 ? [...codes][0] : null;
}
