/**
 * A1A legal and brand facts: the one source for the footer and the company
 * details on every A1A site (legal and brand clean-up, 24 Dec 2026).
 *
 * The same file is copied into each A1A repo as src/legal/a1a-legal.js (or
 * the nearest equivalent). Edit it here in aba1art, then copy it out:
 * `npm run legal:copies` (aba1art) reports any copy that differs.
 *
 * Brand map, in the owner's words:
 *   - A1A itself: aba1.art, A1A ID, EywanPay.
 *   - Products of A1A: Cyber C, A1Ai, Overwatch Cloud.
 *   - Part of A1A (A1A trading as): Call of Codes, Kata Dimension, AMBARA ART.
 *   - Platforms of Call of Codes: Colosseum Arena, Call of Codes Academy.
 *   - Umutoza: operated by Call of Codes via A1A.
 */

export const A1A = {
  name: 'A1A',
  /** A1A is a registered trademark. Show the symbol once per page, at the main mention. */
  mark: 'A1A®',
  form: 'Private company limited by shares',
  tin: '156006528',
  registeredWith: 'Rwanda Development Board',
  location: 'Kigali, Rwanda',
  address: '24V6+4P4, KG 17 Ave, Kigali, Rwanda',
  privacyEmail: 'privacy@aba1.art',
  site: 'https://aba1.art',
  /** The page about the company: the Company link in every footer. */
  about: 'https://about.aba1.art',
  agreement: 'https://aba1.art/agreements-data-terms',
  firstYear: 2026,
};

/** Where the shared legal links point until each site has its own page. */
export const A1A_LINKS = {
  terms: `${A1A.agreement}#part-c`,
  privacy: `${A1A.agreement}#part-d`,
  cookies: `${A1A.agreement}#part-e`,
  company: A1A.about,
};

/**
 * relation: self (A1A itself) · product (a product of A1A) · part (A1A trading
 * as) · platform (a platform of its parent) · operated (operated by its parent
 * via A1A).
 */
export const BRANDS = {
  a1a: { name: 'A1A', mark: 'A1A®', relation: 'self' },
  eywanpay: { name: 'EywanPay', mark: 'EywanPay', relation: 'self' },
  cyberc: { name: 'Cyber C', mark: 'Cyber C™', relation: 'product' },
  a1ai: { name: 'A1Ai', mark: 'A1Ai™', relation: 'product' },
  overwatch: { name: 'Overwatch Cloud', mark: 'Overwatch Cloud™', relation: 'product' },
  callofcodes: { name: 'Call of Codes', mark: 'Call of Codes™', relation: 'part' },
  kata: { name: 'Kata Dimension', mark: 'Kata Dimension™', relation: 'part' },
  ambara: { name: 'AMBARA ART', mark: 'AMBARA ART™', relation: 'part' },
  arena: { name: 'Colosseum Arena', mark: 'Colosseum Arena™', relation: 'platform', parent: 'callofcodes' },
  academy: { name: 'Call of Codes Academy', mark: 'Call of Codes Academy', relation: 'platform', parent: 'callofcodes' },
  umutoza: { name: 'Umutoza', mark: 'Umutoza', relation: 'operated', parent: 'callofcodes' },
};

/** "2026", or "2026–2027" from the second year on. */
export function copyrightYears(now = new Date()) {
  const year = now.getFullYear();
  return year > A1A.firstYear ? `${A1A.firstYear}–${year}` : `${A1A.firstYear}`;
}

/** Footer line 1, the same on every A1A site. */
export function copyrightLine(now = new Date()) {
  return `Copyright © ${copyrightYears(now)} ${A1A.mark}. All rights reserved.`;
}

/** Footer line 2: how the brand relates to A1A. Null for A1A's own sites. */
export function brandLine(slug) {
  const b = BRANDS[slug];
  if (!b) throw new Error(`Unknown A1A brand: ${slug}`);
  const parent = b.parent ? BRANDS[b.parent] : null;
  switch (b.relation) {
    case 'self': return null;
    case 'product': return `${b.mark} is a product of A1A.`;
    case 'part': return `${b.mark} is part of A1A.`;
    case 'platform': return `${b.mark} is a platform of ${parent.name}, part of A1A.`;
    case 'operated': return `${b.mark} is operated by ${parent.name} via A1A.`;
    default: throw new Error(`Unknown relation for ${slug}`);
  }
}

/** The same relationship, worded for legal text. */
export function legalLine(slug) {
  const b = BRANDS[slug];
  if (!b) throw new Error(`Unknown A1A brand: ${slug}`);
  const parent = b.parent ? BRANDS[b.parent] : null;
  switch (b.relation) {
    case 'self': return `${b.name} is run by ${A1A.mark}`;
    case 'product': return `${b.name} is a product of ${A1A.mark}`;
    case 'part': return `${b.name} is ${A1A.mark}, trading as ${b.name}`;
    case 'platform': return `${b.name} is a platform of ${parent.name}, and ${parent.name} is ${A1A.mark}, trading as ${parent.name}`;
    case 'operated': return `${b.name} is operated by ${parent.name} via ${A1A.mark}`;
    default: throw new Error(`Unknown relation for ${slug}`);
  }
}
