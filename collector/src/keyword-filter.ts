/**
 * Keyword pre-filter: before any AI call, drop posts that clearly match nothing
 * in the approved plan's keywords, match its exclusion list, or are full-time job
 * ads / freelancer self-promotion rather than freelance client projects.
 */

export interface FilterPlan {
  keywords: string[];
  exclusions: string[];
  freelanceOnly?: boolean | undefined;
  requireFreelanceSignal?: boolean | undefined;
}

const FREELANCER_SELF_AD_RE = /^\s*(?:\[\s*for[\s_-]*hire\s*\]|for[\s_-]*hire\s*[:\-–])/i;

const FULL_TIME_JOB_SIGNALS = [
  'full-time',
  'full time',
  'w-2',
  'w2 position',
  '401(k)',
  '401k',
  'health insurance',
  'dental and vision',
  'paid time off',
  'annual salary',
  'base salary',
  'competitive salary',
  'compensation package',
  'benefits package',
  'stock options',
  'equity package',
  'permanent position',
  'permanent role',
  'full-time employee',
  'join our team',
  'on-site only',
  'relocation required',
];

const FREELANCE_CLIENT_SIGNALS = [
  'freelance',
  'freelancer',
  'contractor',
  'contract',
  'short-term',
  'project-based',
  'fixed price',
  'fixed-price',
  'mvp',
  'seeking freelancer',
  'need a website',
  'build a website',
  'website for my business',
  'need an app',
  'build an app',
  'redesign',
  'retainer',
  'consulting',
  'consultant',
  '1099',
  'b2b contract',
  'part-time',
  'part time',
];

export function hasExplicitFreelanceSignal(title: string, body: string): boolean {
  const text = `${title}\n${body}`.toLowerCase();
  return FREELANCE_CLIENT_SIGNALS.some((sig) => text.includes(sig));
}

/**
 * Returns false for freelancer self-promotion ads ("[For Hire]") or pure full-time
 * salaried job postings when `freelanceOnly` is enabled.
 */
export function isFreelanceOpportunity(title: string, body: string): boolean {
  if (FREELANCER_SELF_AD_RE.test(title)) {
    return false;
  }

  const text = `${title}\n${body}`.toLowerCase();
  if (
    text.includes('[for hire]') ||
    text.includes('for hire -') ||
    text.includes('for hire:') ||
    text.includes('available for hire') ||
    text.includes('seeking work') ||
    text.includes('available for freelance') ||
    text.includes('open to freelance')
  ) {
    return false;
  }

  const hasFullTimeSignal = FULL_TIME_JOB_SIGNALS.some((sig) => text.includes(sig));
  if (hasFullTimeSignal) {
    const hasFreelanceOverride = FREELANCE_CLIENT_SIGNALS.some((sig) => text.includes(sig));
    if (!hasFreelanceOverride) {
      return false;
    }
  }

  return true;
}

/**
 * Returns true if the lead should be KEPT (passes the filter).
 * Returns false if it should be dropped.
 */
export function passesKeywordFilter(
  title: string,
  body: string,
  plan: FilterPlan
): boolean {
  const text = `${title} ${body}`.toLowerCase();

  // If exclusion matches — always drop
  for (const exclusion of plan.exclusions) {
    if (text.includes(exclusion.toLowerCase())) return false;
  }

  // Drop full-time salaried job posts & freelancer self-ads when freelanceOnly is enabled
  if (plan.freelanceOnly && !isFreelanceOpportunity(title, body)) {
    return false;
  }

  // For job-board feeds, require explicit freelance / contract / project signals
  if (plan.requireFreelanceSignal && !hasExplicitFreelanceSignal(title, body)) {
    return false;
  }

  // If no keywords configured — keep all (plan-less mode)
  if (plan.keywords.length === 0) return true;

  // Must match at least one keyword
  return plan.keywords.some((kw) => text.includes(kw.toLowerCase()));
}
