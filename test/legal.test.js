/**
 * The A1A footer and the clean-up rules for this site's legal text
 * (src/legal/a1a-legal.js; legal and brand clean-up, 24 Dec 2026).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { brandLine } from '../js/a1a-legal.js';

const SLUG = 'overwatch';
const FOOTERS = ["index.html", "terms/index.html"];
const LEGAL = ["terms/index.html"];
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('every footer carries the A1A copyright line and this brand’s line', () => {
  for (const f of FOOTERS) {
    const s = read(f);
    assert.match(s, /Copyright ©/, `${f}: no copyright line`);
    assert.match(s, /All rights reserved\./, `${f}: no "All rights reserved."`);
    assert.ok(s.includes(`brandLine('${SLUG}')`) || s.includes(brandLine(SLUG)), `${f}: no brand line`);
  }
});

test('no "Powered by A1A", no brand claiming the copyright, no A1A without ®', () => {
  for (const f of [...FOOTERS, ...LEGAL]) {
    const s = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(s, /powered by\s*(\{' '\}\s*)?(<[^>]+>\s*)?A1A/i, `${f}: "Powered by A1A"`);
    assert.doesNotMatch(s, /©\s*(\{[^}]*\}|\d{4})\s*(Call of Codes|Kata Dimension|AMBARA ART|ambara art|Umutoza|Cyber C|A1Ai|Overwatch)/i, `${f}: © a brand`);
  }
});

test('legal pages name no hosting, database or code providers', () => {
  const internal = /\b(Supabase|Vercel|Neon|MongoDB|Cloudflare|GitHub|EmailJS|Resend|Gmail|Upstash|Render\.com|Firebase|AWS|Azure|edge function|webhook)\b/;
  for (const f of LEGAL) {
    const s = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(s, internal, `${f} names an internal provider`);
  }
});
