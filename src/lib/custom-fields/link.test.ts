import { describe, expect, it } from 'vitest';
import { isInvalidLinkValue, linkDisplayLabel, normalizeLinkValue } from './link';

describe('normalizeLinkValue', () => {
  it('leaves a full http(s) address alone', () => {
    expect(normalizeLinkValue('https://ozzo.co.in/products')).toBe('https://ozzo.co.in/products');
    expect(normalizeLinkValue('http://ozzo.co.in/')).toBe('http://ozzo.co.in/');
  });

  it('adds https:// to a bare host, which is how people actually paste', () => {
    // Without this an href of "ozzo.co.in" is a RELATIVE path and opens
    // app.ozzo.co.in/products/ozzo.co.in.
    expect(normalizeLinkValue('ozzo.co.in')).toBe('https://ozzo.co.in/');
    expect(normalizeLinkValue('www.ozzo.co.in/plans')).toBe('https://www.ozzo.co.in/plans');
  });

  it('trims surrounding whitespace from a pasted value', () => {
    expect(normalizeLinkValue('  https://ozzo.co.in  ')).toBe('https://ozzo.co.in/');
  });

  it('allows mailto and tel', () => {
    expect(normalizeLinkValue('mailto:sales@ozzo.co.in')).toBe('mailto:sales@ozzo.co.in');
    expect(normalizeLinkValue('tel:+919999999999')).toBe('tel:+919999999999');
  });

  it('refuses a scheme that could run code or smuggle content', () => {
    expect(normalizeLinkValue('javascript:alert(1)')).toBeNull();
    expect(normalizeLinkValue('JavaScript:alert(1)')).toBeNull();
    expect(normalizeLinkValue('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(normalizeLinkValue('file:///C:/Windows')).toBeNull();
  });

  it('treats blank as nothing to open', () => {
    expect(normalizeLinkValue('')).toBeNull();
    expect(normalizeLinkValue('   ')).toBeNull();
    expect(normalizeLinkValue(null)).toBeNull();
    expect(normalizeLinkValue(undefined)).toBeNull();
  });

  it('refuses a scheme with no host behind it', () => {
    expect(normalizeLinkValue('https://')).toBeNull();
  });
});

describe('linkDisplayLabel', () => {
  it('drops the scheme and a leading www', () => {
    expect(linkDisplayLabel('https://www.ozzo.co.in/plans')).toBe('ozzo.co.in/plans');
  });

  it('drops a bare trailing slash', () => {
    expect(linkDisplayLabel('https://ozzo.co.in')).toBe('ozzo.co.in');
  });

  it('shortens a long address so a detail card keeps its shape', () => {
    const long = 'https://ozzo.co.in/' + 'a'.repeat(80);
    const label = linkDisplayLabel(long);
    expect(label.length).toBeLessThanOrEqual(42);
    expect(label.endsWith('…')).toBe(true);
  });

  it('shows the address itself for mailto and tel', () => {
    expect(linkDisplayLabel('mailto:sales@ozzo.co.in')).toBe('sales@ozzo.co.in');
    expect(linkDisplayLabel('tel:+919999999999')).toBe('+919999999999');
  });

  it('hands back an unopenable value as typed, so nothing is silently lost', () => {
    expect(linkDisplayLabel('javascript:alert(1)')).toBe('javascript:alert(1)');
  });

  it('is empty for a blank value', () => {
    expect(linkDisplayLabel('')).toBe('');
    expect(linkDisplayLabel(null)).toBe('');
  });
});

describe('isInvalidLinkValue', () => {
  it('does not call a blank field wrong — it is just not filled in', () => {
    expect(isInvalidLinkValue('')).toBe(false);
    expect(isInvalidLinkValue(null)).toBe(false);
  });

  it('accepts what people paste', () => {
    expect(isInvalidLinkValue('ozzo.co.in')).toBe(false);
    expect(isInvalidLinkValue('https://ozzo.co.in/plans')).toBe(false);
  });

  it('flags a value that cannot be opened', () => {
    expect(isInvalidLinkValue('javascript:alert(1)')).toBe(true);
  });
});
