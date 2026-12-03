import { describe, it, expect, vi, afterEach } from 'vitest';
import { enrichLeadContacts } from '../enrichment.js';

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

describe('enrichLeadContacts', () => {
  it('extracts inline contacts and socials without fetching external sites when already present', async () => {
    const fetchSpy = vi.fn();
    global.fetch = fetchSpy;

    const result = await enrichLeadContacts({
      title: 'Need React Native Developer',
      body: 'Email ceo@builderapp.io or check https://linkedin.com/in/janedoe and https://github.com/builderapp',
    });

    expect(result.socialLinks?.email).toBe('ceo@builderapp.io');
    expect(result.socialLinks?.linkedin).toBe('https://linkedin.com/in/janedoe');
    expect(result.socialLinks?.github).toBe('https://github.com/builderapp');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('deep-fetches company homepage and /contact page when email is missing', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url === 'https://studio.example.org') {
        return Promise.resolve({
          ok: true,
          headers: { get: () => 'text/html; charset=utf-8' },
          text: () =>
            Promise.resolve(
              '<a href="https://x.com/studioorg">X</a><a href="/contact">Contact Us</a>'
            ),
        });
      }
      if (url === 'https://studio.example.org/contact') {
        return Promise.resolve({
          ok: true,
          headers: { get: () => 'text/html' },
          text: () =>
            Promise.resolve(
              '<p>Reach us at <a href="mailto:hello@studio.example.org">hello@studio.example.org</a> or (415) 555-0144</p>'
            ),
        });
      }
      return Promise.resolve({ ok: false, headers: { get: () => null }, text: () => Promise.resolve('') });
    });

    const result = await enrichLeadContacts({
      title: 'Looking for full-stack contractor',
      body: 'Apply via our site https://studio.example.org',
    });

    expect(result.phone).toBe('(415) 555-0144');
    expect(result.whatsappUrl).toBe('https://wa.me/4155550144');
    expect(result.socialLinks?.website).toBe('https://studio.example.org');
    expect(result.socialLinks?.twitter).toBe('https://x.com/studioorg');
    expect(result.socialLinks?.email).toBe('hello@studio.example.org');
  });
});

