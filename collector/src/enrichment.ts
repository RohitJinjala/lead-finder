import { extractContactsAndSocials, mergeSocialLinks } from '@lead-finder/shared';

const USER_AGENT = 'LeadFinder/1.0 (personal tool; contact via GitHub)';
const PAGE_TIMEOUT_MS = 4500;
const MAX_HTML_CHARS = 250_000;

export interface EnrichmentInput {
  title: string;
  body: string;
  rawHtml?: string | null | undefined;
  candidateUrls?: Array<string | null | undefined> | undefined;
  existingPhone?: string | null | undefined;
  existingSocials?: Record<string, string> | null | undefined;
}

export interface EnrichmentOutput {
  phone: string | null;
  whatsappUrl: string | null;
  socialLinks: Record<string, string> | null;
}

async function fetchPublicPageHtml(url: string): Promise<string | null> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html') && !contentType.includes('text/plain')) {
      return null;
    }
    const text = await res.text();
    return text.slice(0, MAX_HTML_CHARS);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function findContactSubpageUrl(html: string, baseUrl: string): string | null {
  try {
    const base = new URL(baseUrl);
    const linkMatches = html.matchAll(/href=["']([^"']+)["']/gi);
    for (const match of linkMatches) {
      const href = match[1];
      if (!href) continue;
      if (/\/(contact|contact-us|about|about-us|get-in-touch)\b/i.test(href)) {
        const resolved = new URL(href, base);
        if (resolved.hostname === base.hostname && resolved.pathname !== base.pathname) {
          return resolved.toString();
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extracts public contact details (email, phone, WhatsApp) and social media links from
 * the lead's text/HTML and, when needed, safely inspects up to one public company page
 * (plus its /contact page if on the same domain) to surface missing contact channels.
 */
export async function enrichLeadContacts(
  input: EnrichmentInput,
  options: { fetchDeep?: boolean } = {}
): Promise<EnrichmentOutput> {
  const fetchDeep = options.fetchDeep ?? true;
  const combinedSource = [
    input.title,
    input.body,
    input.rawHtml ?? '',
    ...(input.candidateUrls ?? []).filter((u): u is string => Boolean(u)),
  ].join('\n');

  const inline = extractContactsAndSocials(combinedSource);

  let phone = input.existingPhone ?? inline.phone;
  let whatsappUrl = inline.whatsappUrl;
  let mergedSocials = mergeSocialLinks(input.existingSocials, inline.socialLinks);

  const needsMoreInfo = !mergedSocials['email'] || !phone || Object.keys(mergedSocials).length < 2;
  const targetUrl =
    inline.externalUrls[0] ??
    (input.candidateUrls ?? []).find((u): u is string => Boolean(u && /^https?:\/\//i.test(u)));

  if (fetchDeep && needsMoreInfo && targetUrl) {
    // Only deep-fetch if targetUrl is classified as an external public site (not social/job-board)
    const classified = extractContactsAndSocials(targetUrl);
    const safeExternalUrl = classified.externalUrls[0];
    if (safeExternalUrl) {
      const homeHtml = await fetchPublicPageHtml(safeExternalUrl);
      if (homeHtml) {
        const pageContacts = extractContactsAndSocials(homeHtml);
        phone = phone ?? pageContacts.phone;
        whatsappUrl = whatsappUrl ?? pageContacts.whatsappUrl;
        mergedSocials = mergeSocialLinks(mergedSocials, { website: safeExternalUrl }, pageContacts.socialLinks);

        if (!mergedSocials['email'] || !phone) {
          const contactUrl = findContactSubpageUrl(homeHtml, safeExternalUrl);
          if (contactUrl) {
            const contactHtml = await fetchPublicPageHtml(contactUrl);
            if (contactHtml) {
              const subContacts = extractContactsAndSocials(contactHtml);
              phone = phone ?? subContacts.phone;
              whatsappUrl = whatsappUrl ?? subContacts.whatsappUrl;
              mergedSocials = mergeSocialLinks(mergedSocials, subContacts.socialLinks);
            }
          }
        }
      }
    }
  }

  if (!whatsappUrl && mergedSocials['whatsapp']) {
    whatsappUrl = mergedSocials['whatsapp'];
  } else if (!whatsappUrl && phone) {
    const digits = phone.replace(/\D/g, '');
    if (digits.length >= 10) {
      whatsappUrl = `https://wa.me/${digits}`;
    }
  }

  return {
    phone: phone ?? null,
    whatsappUrl: whatsappUrl ?? null,
    socialLinks: Object.keys(mergedSocials).length > 0 ? mergedSocials : null,
  };
}

