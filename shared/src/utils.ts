/**
 * Shared utility functions — web-standard APIs only.
 * No Node.js or Deno specifics.
 */

/**
 * Truncates a string to maxLength characters, appending "..." if truncated.
 */
export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 3) + '...';
}

/**
 * Scrubs potential secret patterns from an error message string.
 * Used before logging errors to ensure no key leaks.
 */
export function scrubSecrets(message: string): string {
  return message
    // Google API keys
    .replace(/AIza[0-9A-Za-z_-]{35}/g, '[REDACTED_GOOGLE_KEY]')
    // OpenAI-style keys
    .replace(/sk-[A-Za-z0-9]{20,}/g, '[REDACTED_SK_KEY]')
    // Groq keys
    .replace(/gsk_[A-Za-z0-9]{20,}/g, '[REDACTED_GROQ_KEY]')
    // NVIDIA NIM
    .replace(/nvapi-[A-Za-z0-9_-]{20,}/g, '[REDACTED_NVAPI_KEY]')
    // Telegram bot tokens
    .replace(/\b[0-9]{8,10}:[A-Za-z0-9_-]{35}\b/g, '[REDACTED_TG_TOKEN]')
    // JWT-shaped strings (Supabase service keys etc.)
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED_JWT]');
}

/**
 * Returns a masked preview of a secret: first 4 + last 2 chars, rest replaced with *.
 * Never returns the full secret.
 */
export function maskSecret(secret: string): string {
  if (secret.length <= 6) return '***';
  const first = secret.slice(0, 4);
  const last = secret.slice(-2);
  const middle = '*'.repeat(Math.min(secret.length - 6, 20));
  return `${first}${middle}${last}`;
}

/**
 * Escapes plain text for safe inclusion in a Telegram message (MarkdownV2 format).
 * Per Telegram docs, these characters must be escaped: _ * [ ] ( ) ~ ` > # + - = | { } . !
 */
export function escapeTelegramMarkdown(text: string): string {
  return text.replace(/[_*[\]()~`>#+=|{}.!-]/g, (c) => `\\${c}`);
}

/**
 * Escapes HTML special characters for safe rendering.
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Decodes common & numeric HTML entities into plain text.
 */
export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&bull;/gi, '•')
    .replace(/&hellip;/gi, '...')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

/**
 * Converts HTML content into readable paragraphs and bullet points.
 * Strips images, scripts, styles, and raw HTML tags safely.
 */
export function formatHtmlToReadableText(raw: string): string {
  if (!raw) return '';
  // Decode once upfront in case tags themselves were HTML-encoded (&lt;p&gt;)
  let text = decodeHtmlEntities(raw);
  // Drop script, style, and image tags completely
  text = text
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<img\b[^>]*>/gi, ' ');
  // Convert list items and headings/paragraphs/breaks into clean newlines & bullets
  text = text
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|blockquote|ul|ol|tr|h[1-6])>/gi, '\n\n')
    .replace(/<(h[1-6]|p|div)\b[^>]*>/gi, '\n');
  // Strip any remaining HTML tags
  text = text.replace(/<[^>]+>/g, ' ');
  // Decode any nested entities left behind
  text = decodeHtmlEntities(text);
  // Normalize whitespace per line while preserving paragraph breaks and bullets
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim());
  const cleaned = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return cleaned;
}

/**
 * Returns true if the given date is within `maxAgeDays` (or if no date is provided).
 */
export function isRecentDate(
  dateInput: string | number | null | undefined,
  maxAgeDays = 14,
  nowMs = Date.now()
): boolean {
  if (dateInput === null || dateInput === undefined || dateInput === '') return true;
  const ts = typeof dateInput === 'number' ? dateInput : new Date(dateInput).getTime();
  if (!Number.isFinite(ts)) return true;
  return nowMs - ts <= maxAgeDays * 24 * 60 * 60 * 1000;
}

/**
 * Generates a dedupe key for a web lead from its URL.
 */
export function makeWebDedupeKey(sourceUrl: string): string {
  // Normalize the URL: strip trailing slashes, keep identifying 'id' query param if present
  const url = new URL(sourceUrl);
  let idPart = '';
  if (url.searchParams.has('id')) {
    idPart = `?id=${url.searchParams.get('id')}`;
  }
  return `web:${url.hostname}${url.pathname}${idPart}`.toLowerCase().replace(/\/+$/, '');
}

/**
 * Generates a dedupe key for a Maps lead from its OSM type and ID.
 */
export function makeMapsDedupeKey(osmType: string, osmId: string): string {
  return `maps:osm:${osmType}:${osmId}`;
}

/**
 * Generates a dedupe key for a Maps lead from its Google Places ID.
 */
export function makeGooglePlacesDedupeKey(placeId: string): string {
  return `maps:gplaces:${placeId}`;
}

/**
 * Generates a dedupe key for a Maps lead from any third-party Places provider.
 */
export function makeMapsSourceDedupeKey(provider: string, externalId: string): string {
  return `maps:${provider.toLowerCase()}:${externalId}`;
}

const SOCIAL_ONLY_HOSTS: Array<[string, string]> = [
  ['facebook.com', 'facebook'],
  ['fb.com', 'facebook'],
  ['instagram.com', 'instagram'],
  ['linktr.ee', 'website'],
  ['bio.link', 'website'],
  ['beacons.ai', 'website'],
  ['wa.me', 'whatsapp'],
  ['api.whatsapp.com', 'whatsapp'],
  ['whatsapp.com', 'whatsapp'],
  ['youtube.com', 'youtube'],
  ['youtu.be', 'youtube'],
  ['tiktok.com', 'tiktok'],
  ['twitter.com', 'twitter'],
  ['x.com', 'twitter'],
  ['linkedin.com', 'linkedin'],
  ['t.me', 'telegram'],
];

/**
 * Classifies a business website URI into 'none', 'social_only', or 'has_website'.
 * Social profiles & messaging links are treated as 'social_only' (still valid web-dev leads),
 * while any real standalone domain returns 'has_website' so it can be filtered out.
 */
export function classifyBusinessWebsite(
  rawUrl?: string | null
): { status: 'none' | 'social_only' | 'has_website'; socialKey?: string; url?: string } {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return { status: 'none' };

  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const host = new URL(normalized).hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    for (const [domain, key] of SOCIAL_ONLY_HOSTS) {
      if (host === domain || host.endsWith(`.${domain}`)) {
        return { status: 'social_only', socialKey: key, url: normalized };
      }
    }
    return { status: 'has_website', url: normalized };
  } catch {
    // Fallback string check for bare handles or malformed URLs
    const lower = trimmed.toLowerCase();
    for (const [domain, key] of SOCIAL_ONLY_HOSTS) {
      if (lower.includes(domain)) {
        return { status: 'social_only', socialKey: key, url: trimmed };
      }
    }
    return { status: 'has_website', url: trimmed };
  }
}

/**
 * Formats a date as Asia/Kolkata date string YYYY-MM-DD.
 */
export function toKolkataDateStr(date: Date = new Date()): string {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // 'en-CA' gives YYYY-MM-DD
}

/**
 * Sleeps for the given number of milliseconds.
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Retries an async function with exponential backoff.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: { maxAttempts?: number; baseDelayMs?: number; signal?: AbortSignal } = {}
): Promise<T> {
  const { maxAttempts = 3, baseDelayMs = 1000 } = options;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await sleep(baseDelayMs * Math.pow(2, attempt - 1));
      }
    }
  }
  throw lastError;
}

export interface ExtractedContactsAndSocials {
  email: string | null;
  phone: string | null;
  whatsappUrl: string | null;
  socialLinks: Record<string, string>;
  externalUrls: string[];
}

const EMAIL_IGNORE_PATTERNS = [
  /^noreply@/i,
  /^no-reply@/i,
  /^donotreply@/i,
  /@example\.(com|org|net)$/i,
  /@sentry\.io$/i,
  /@wixpress\.com$/i,
  /\.(png|jpg|jpeg|gif|svg|webp|css|js)$/i,
];

const EXTERNAL_SITE_BLOCKLIST = new Set([
  'reddit.com',
  'www.reddit.com',
  'old.reddit.com',
  'redd.it',
  'news.ycombinator.com',
  'remoteok.com',
  'weworkremotely.com',
  'remotive.com',
  'linkedin.com',
  'www.linkedin.com',
  'upwork.com',
  'www.upwork.com',
  'fiverr.com',
  'www.fiverr.com',
  'twitter.com',
  'www.twitter.com',
  'x.com',
  'www.x.com',
  'facebook.com',
  'www.facebook.com',
  'fb.com',
  'instagram.com',
  'www.instagram.com',
  'github.com',
  'www.github.com',
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
  't.me',
  'telegram.me',
  'discord.gg',
  'discord.com',
  'wa.me',
  'api.whatsapp.com',
  'google.com',
  'www.google.com',
  'maps.google.com',
  'goo.gl',
  'maps.app.goo.gl',
  'w3.org',
  'www.w3.org',
  'schema.org',
  'fonts.googleapis.com',
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'unpkg.com',
  'i.redd.it',
  'preview.redd.it',
]);

function cleanMatchedUrl(raw: string): string {
  return raw.replace(/[),.;:!?'"<>\]}]+$/g, '').trim();
}

function classifySocialUrl(urlStr: string, socialLinks: Record<string, string>): 'social' | 'external' | 'ignored' {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const path = parsed.pathname.toLowerCase();

    if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
      if ((path.startsWith('/in/') || path.startsWith('/company/')) && !socialLinks['linkedin']) {
        socialLinks['linkedin'] = urlStr;
      }
      return 'social';
    }
    if (host === 'x.com' || host === 'twitter.com') {
      if (
        path.length > 1 &&
        !path.startsWith('/intent') &&
        !path.startsWith('/share') &&
        !path.startsWith('/search') &&
        !socialLinks['twitter']
      ) {
        socialLinks['twitter'] = urlStr;
      }
      return 'social';
    }
    if (host === 'github.com') {
      if (
        path.length > 1 &&
        !path.startsWith('/topics') &&
        !path.startsWith('/features') &&
        !path.startsWith('/login') &&
        !socialLinks['github']
      ) {
        socialLinks['github'] = urlStr;
      }
      return 'social';
    }
    if (host === 'instagram.com') {
      if (path.length > 1 && !path.startsWith('/p/') && !socialLinks['instagram']) {
        socialLinks['instagram'] = urlStr;
      }
      return 'social';
    }
    if (host === 'facebook.com' || host === 'fb.com') {
      if (path.length > 1 && !path.startsWith('/sharer') && !socialLinks['facebook']) {
        socialLinks['facebook'] = urlStr;
      }
      return 'social';
    }
    if (host === 'youtube.com' || host === 'youtu.be') {
      if (path.length > 1 && !socialLinks['youtube']) {
        socialLinks['youtube'] = urlStr;
      }
      return 'social';
    }
    if (host === 't.me' || host === 'telegram.me') {
      if (path.length > 1 && !socialLinks['telegram']) {
        socialLinks['telegram'] = urlStr;
      }
      return 'social';
    }
    if (host === 'discord.gg' || (host === 'discord.com' && path.startsWith('/invite/'))) {
      if (!socialLinks['discord']) {
        socialLinks['discord'] = urlStr;
      }
      return 'social';
    }
    if (host === 'wa.me' || host === 'api.whatsapp.com') {
      if (!socialLinks['whatsapp']) {
        socialLinks['whatsapp'] = urlStr;
      }
      return 'social';
    }

    if (EXTERNAL_SITE_BLOCKLIST.has(parsed.hostname.toLowerCase()) || EXTERNAL_SITE_BLOCKLIST.has(host)) {
      return 'ignored';
    }

    if (/\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff2?|ttf|pdf)$/i.test(path)) {
      return 'ignored';
    }

    return 'external';
  } catch {
    return 'ignored';
  }
}

/**
 * Extracts public contact details (email, phone, WhatsApp) and social/website URLs
 * from plain text or raw HTML.
 */
export function extractContactsAndSocials(text: string): ExtractedContactsAndSocials {
  const socialLinks: Record<string, string> = {};
  const externalUrls: string[] = [];

  if (!text) {
    return { email: null, phone: null, whatsappUrl: null, socialLinks, externalUrls };
  }

  const decoded = decodeHtmlEntities(text);

  // 1. Extract mailto: links first, then plain email addresses
  let email: string | null = null;
  const mailtoMatch = decoded.match(/mailto:([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i);
  if (mailtoMatch?.[1] && !EMAIL_IGNORE_PATTERNS.some((re) => re.test(mailtoMatch[1]!))) {
    email = mailtoMatch[1].trim();
  }
  if (!email) {
    const emailMatches = decoded.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? [];
    for (const candidate of emailMatches) {
      if (!EMAIL_IGNORE_PATTERNS.some((re) => re.test(candidate))) {
        email = candidate.trim();
        break;
      }
    }
  }
  if (email) {
    socialLinks['email'] = email;
  }

  // 2. Extract URLs (both href attributes and inline URLs)
  const urlMatches = decoded.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];
  const seenExternal = new Set<string>();
  for (const raw of urlMatches) {
    const cleaned = cleanMatchedUrl(raw);
    if (!cleaned) continue;
    const kind = classifySocialUrl(cleaned, socialLinks);
    if (kind === 'external' && !seenExternal.has(cleaned)) {
      seenExternal.add(cleaned);
      externalUrls.push(cleaned);
    }
  }
  if (externalUrls[0] && !socialLinks['website']) {
    socialLinks['website'] = externalUrls[0];
  }

  // 3. Extract tel: links or formatted phone numbers (10-15 digits)
  let phone: string | null = null;
  const telMatch = decoded.match(/tel:([+\d().\-\s]{7,25})/i);
  if (telMatch?.[1]) {
    const digits = telMatch[1].replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 15) {
      phone = telMatch[1].trim();
    }
  }
  if (!phone) {
    const phoneRegex = /(?:^|[\s(>])((?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4})(?=$|[\s,.;)<])/g;
    let m: RegExpExecArray | null;
    while ((m = phoneRegex.exec(decoded)) !== null) {
      const candidate = m[1]?.trim() ?? '';
      const digits = candidate.replace(/\D/g, '');
      // Require separator or leading '+' so 10-digit timestamps/IDs are ignored
      if (digits.length >= 10 && digits.length <= 15 && /[+\-().\s]/.test(candidate)) {
        phone = candidate;
        break;
      }
    }
  }

  let whatsappUrl: string | null = socialLinks['whatsapp'] ?? null;
  if (!whatsappUrl && phone) {
    const digits = phone.replace(/\D/g, '');
    if (digits.length >= 10) {
      whatsappUrl = `https://wa.me/${digits}`;
    }
  }

  return { email, phone, whatsappUrl, socialLinks, externalUrls };
}

/**
 * Merges multiple social link maps into one, keeping non-empty values and earlier keys on conflict.
 */
export function mergeSocialLinks(
  ...maps: Array<Record<string, string | null | undefined> | null | undefined>
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const map of maps) {
    if (!map) continue;
    for (const [key, val] of Object.entries(map)) {
      if (typeof val === 'string' && val.trim() && !merged[key]) {
        merged[key] = val.trim();
      }
    }
  }
  return merged;
}
