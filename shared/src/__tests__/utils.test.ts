import { describe, it, expect } from 'vitest';
import { maskSecret, scrubSecrets, escapeTelegramMarkdown, escapeHtml, makeWebDedupeKey, makeMapsDedupeKey, makeMapsSourceDedupeKey, formatHtmlToReadableText, isRecentDate, extractContactsAndSocials, mergeSocialLinks } from '../utils.js';

describe('maskSecret', () => {
  it('shows first 4 and last 2 chars', () => {
    const result = maskSecret('AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ1234567');
    expect(result.startsWith('AIza')).toBe(true);
    expect(result.endsWith('67')).toBe(true);
    expect(result).not.toContain('ABCDEFGHIJKLMNOPQRSTUVWXYZ12345');
  });

  it('never returns full secret for short secrets', () => {
    expect(maskSecret('abc')).toBe('***');
  });
});

describe('scrubSecrets', () => {
  it('scrubs Google API key', () => {
    const msg = 'Error with key AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ12345678';
    expect(scrubSecrets(msg)).not.toContain('AIzaSy');
    expect(scrubSecrets(msg)).toContain('[REDACTED_GOOGLE_KEY]');
  });

  it('scrubs JWT', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMTIzNDU2Nzg5MCJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    expect(scrubSecrets(jwt)).toContain('[REDACTED_JWT]');
  });

  it('leaves normal text unchanged', () => {
    expect(scrubSecrets('Database connection failed')).toBe('Database connection failed');
  });
});

describe('escapeTelegramMarkdown', () => {
  it('escapes special characters', () => {
    expect(escapeTelegramMarkdown('Hello! Score: 85.')).toContain('\\!');
    expect(escapeTelegramMarkdown('React-Node')).toContain('\\-');
  });
});

describe('escapeHtml', () => {
  it('escapes < > & characters', () => {
    expect(escapeHtml('<script>alert("xss")</script>')).toBe('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
  });
});

describe('makeWebDedupeKey', () => {
  it('generates consistent key from URL', () => {
    const key1 = makeWebDedupeKey('https://www.reddit.com/r/forhire/comments/abc123/post_title/');
    const key2 = makeWebDedupeKey('https://www.reddit.com/r/forhire/comments/abc123/post_title');
    expect(key1).toBe(key2);
  });
});

describe('makeMapsDedupeKey', () => {
  it('generates consistent key from OSM type and ID', () => {
    expect(makeMapsDedupeKey('node', '12345678')).toBe('maps:osm:node:12345678');
    expect(makeMapsSourceDedupeKey('geoapify', 'abc-123')).toBe('maps:geoapify:abc-123');
    expect(makeMapsSourceDedupeKey('Foursquare', 'fsq999')).toBe('maps:foursquare:fsq999');
  });
});

describe('formatHtmlToReadableText', () => {
  it('converts paragraphs, bullets, strips img tags, and decodes entities', () => {
    const html = '<p>We need a <strong>React</strong> dev &amp; designer.</p><img src="https://x.com/a.png"/><ul><li>Build MVP</li><li>Deploy app</li></ul>';
    const out = formatHtmlToReadableText(html);
    expect(out).not.toContain('<p>');
    expect(out).not.toContain('<img');
    expect(out).toContain('We need a React dev & designer.');
    expect(out).toContain('• Build MVP');
    expect(out).toContain('• Deploy app');
  });
});

describe('isRecentDate', () => {
  it('returns true for recent dates and false for old dates', () => {
    const now = Date.now();
    const threeDaysAgo = new Date(now - 3 * 86400_000).toISOString();
    const thirtyDaysAgo = new Date(now - 30 * 86400_000).toISOString();
    expect(isRecentDate(threeDaysAgo, 14, now)).toBe(true);
    expect(isRecentDate(thirtyDaysAgo, 14, now)).toBe(false);
    expect(isRecentDate(null, 14, now)).toBe(true);
  });
});

describe('extractContactsAndSocials', () => {
  it('extracts email, phone, whatsapp, website, and social profile links from HTML/text', () => {
    const html = `
      <p>Hiring React dev! Contact <a href="mailto:founder@acmesaas.io">founder@acmesaas.io</a> or call (512) 555-0192.</p>
      <p>Site: https://acmesaas.io | https://www.linkedin.com/company/acmesaas | https://x.com/acmesaas | https://github.com/acmesaas</p>
      <p>Telegram: https://t.me/acmesaas_team</p>
    `;

    const res = extractContactsAndSocials(html);
    expect(res.email).toBe('founder@acmesaas.io');
    expect(res.phone).toBe('(512) 555-0192');
    expect(res.whatsappUrl).toBe('https://wa.me/5125550192');
    expect(res.socialLinks.email).toBe('founder@acmesaas.io');
    expect(res.socialLinks.website).toBe('https://acmesaas.io');
    expect(res.socialLinks.linkedin).toBe('https://www.linkedin.com/company/acmesaas');
    expect(res.socialLinks.twitter).toBe('https://x.com/acmesaas');
    expect(res.socialLinks.github).toBe('https://github.com/acmesaas');
    expect(res.socialLinks.telegram).toBe('https://t.me/acmesaas_team');
    expect(res.externalUrls).toEqual(['https://acmesaas.io']);
  });

  it('ignores noisy noreply/sentry emails and numeric IDs', () => {
    const text = 'noreply@example.com or 1234567890123 and https://www.reddit.com/r/forhire/comments/123';
    const res = extractContactsAndSocials(text);
    expect(res.email).toBeNull();
    expect(res.phone).toBeNull();
    expect(res.externalUrls).toEqual([]);
  });

  it('mergeSocialLinks keeps non-empty keys without overwriting earlier entries', () => {
    const merged = mergeSocialLinks(
      { linkedin: 'https://linkedin.com/company/a', email: '' },
      { linkedin: 'https://linkedin.com/company/b', email: 'hi@a.com', twitter: 'https://x.com/a' }
    );
    expect(merged).toEqual({
      linkedin: 'https://linkedin.com/company/a',
      email: 'hi@a.com',
      twitter: 'https://x.com/a',
    });
  });
});

