import { z } from 'zod';
import { ScoringOutputSchema, type ScoringOutput, type ModelEntry, type ModelStatusValue } from './schemas.js';
import { buildSystemMessage, buildUserMessage, PROMPT_VERSION, type PromptContext, type LeadTextInput } from './prompt.js';
import { scrubSecrets } from './utils.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ModelRuntimeStatus {
  status: ModelStatusValue;
  consecutive_failures: number;
  resets_at: string | null;
  requests_today: number;
  errors_today: number;
  leads_scored_today: number;
  daily_limit: number | null;
  limit_hit_at?: string | null;
}

export interface RouterDependencies {
  /** Fetches the secret value for the given secret_name. Never logs or stores the returned value. */
  getSecret: (secretName: string) => Promise<string>;
  /** Gets the current runtime status for a model. */
  getModelStatus: (modelId: string) => Promise<ModelRuntimeStatus | null>;
  /** Updates the runtime status for a model after a call. */
  updateModelStatus: (modelId: string, update: Partial<ModelRuntimeStatus> & { last_error?: string | null }) => Promise<void>;
  /** Current time, injectable for testing. */
  now?: () => Date;
}

export interface ScoringResult {
  output: ScoringOutput;
  scored_by: string;        // model name
  scored_provider: string;  // provider name
  is_fallback: boolean;     // true if not the first enabled model
  prompt_version: string;
  model_id: string;
}

export interface RouterOptions {
  /** Maximum wait before giving up on a single model call (ms). Default: 30000 */
  timeoutMs?: number;
  /** Short cooldown after 5xx / timeout (ms). Default: 120000 (2 min) */
  shortCooldownMs?: number;
  /** Cooldown after 3 consecutive failures (ms). Default: 900000 (15 min) */
  failureCooldownMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_SHORT_COOLDOWN_MS = 2 * 60 * 1000;
const DEFAULT_FAILURE_COOLDOWN_MS = 15 * 60 * 1000;
const MAX_CONSECUTIVE_FAILURES = 3;

// ─── OpenAI-compatible chat-completions call ──────────────────────────────────

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ChatCompletionResponse {
  choices: Array<{
    message: { content: string };
    finish_reason: string;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

async function executeCompletionFetch(
  cleanBaseUrl: string,
  modelId: string,
  apiKey: string,
  messages: ChatMessage[],
  timeoutMs: number,
  useJsonFormat: boolean
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const payload: Record<string, unknown> = {
    model: modelId,
    messages,
    temperature: 0.1,
  };
  if (useJsonFormat) {
    payload['response_format'] = { type: 'json_object' };
  }

  try {
    return await fetch(`${cleanBaseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function callChatCompletion(
  baseUrl: string,
  modelId: string,
  apiKey: string,
  messages: ChatMessage[],
  timeoutMs: number
): Promise<{ content: string; usage?: ChatCompletionResponse['usage'] }> {
  const cleanBaseUrl = baseUrl.trim().replace(/\/+$/, '');
  let response = await executeCompletionFetch(cleanBaseUrl, modelId, apiKey, messages, timeoutMs, true);

  // Some providers/models (e.g. NVIDIA NIM / custom endpoints) reject response_format: json_object with 400/422
  if (response.status === 400 || response.status === 422) {
    response = await executeCompletionFetch(cleanBaseUrl, modelId, apiKey, messages, timeoutMs, false);
  }

  if (response.status === 429) {
    const retryAfter = response.headers.get('retry-after');
    const retryMs = retryAfter ? parseInt(retryAfter, 10) * 1000 : null;
    throw new RateLimitError(retryMs);
  }

  if (response.status === 401 || response.status === 403) {
    throw new InvalidKeyError(`HTTP ${response.status}`);
  }

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errText = await response.text();
      if (errText) detail += `: ${scrubSecrets(errText.slice(0, 160))}`;
    } catch {
      // ignore body read errors
    }
    throw new ServerError(detail);
  }

  const data = (await response.json()) as ChatCompletionResponse;
  const content = data.choices[0]?.message?.content ?? '';
  return { content, usage: data.usage };
}

function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    return fenceMatch[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

const VALID_RED_FLAGS = new Set([
  'free_work',
  'test_project',
  'vague',
  'unrealistic_budget',
  'full_time_job_ad',
  'agency',
]);

function normalizeScoringJson(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;

  const rawScore = Number(obj['score']);
  const score = Number.isFinite(rawScore) ? Math.min(100, Math.max(0, Math.round(rawScore))) : obj['score'];

  const rawReason = typeof obj['reason'] === 'string' && obj['reason'].trim().length > 0
    ? obj['reason'].trim().slice(0, 500)
    : 'Evaluated by AI model';

  const toStringArray = (val: unknown): string[] =>
    Array.isArray(val) ? val.map((item) => String(item).trim()).filter(Boolean) : [];

  const rawBudgetSignal = typeof obj['budget_signal'] === 'string' ? obj['budget_signal'].trim().toLowerCase() : '';
  const budget_signal =
    rawBudgetSignal === 'stated' || rawBudgetSignal === 'hinted' || rawBudgetSignal === 'none'
      ? rawBudgetSignal
      : 'none';

  const rawAmount = obj['budget_amount'];
  let budget_amount: number | null = null;
  if (typeof rawAmount === 'number' && Number.isFinite(rawAmount)) {
    budget_amount = rawAmount;
  } else if (typeof rawAmount === 'string') {
    const parsedNum = Number(rawAmount.replace(/[^0-9.-]/g, ''));
    if (Number.isFinite(parsedNum) && parsedNum > 0) budget_amount = parsedNum;
  }

  const rawFlags = Array.isArray(obj['red_flags']) ? obj['red_flags'] : [];
  const red_flags = rawFlags
    .map((f) => String(f).trim().toLowerCase())
    .filter((f) => VALID_RED_FLAGS.has(f));

  const rawDraft = typeof obj['draft_line'] === 'string' ? obj['draft_line'].trim().slice(0, 300) : '';

  return {
    score,
    reason: rawReason,
    tags: toStringArray(obj['tags']),
    service_match: typeof obj['service_match'] === 'string' ? obj['service_match'] : '',
    tech_stack: toStringArray(obj['tech_stack']),
    budget_signal,
    budget_amount,
    currency: typeof obj['currency'] === 'string' && obj['currency'].trim() ? obj['currency'].trim() : null,
    country: typeof obj['country'] === 'string' && obj['country'].trim() ? obj['country'].trim() : null,
    red_flags,
    draft_line: rawDraft,
  };
}

// ─── Custom error types ───────────────────────────────────────────────────────

export class RateLimitError extends Error {
  constructor(public readonly retryAfterMs: number | null) {
    super('Rate limited');
    this.name = 'RateLimitError';
  }
}

export class InvalidKeyError extends Error {
  constructor(detail: string) {
    super(`Invalid key: ${detail}`);
    this.name = 'InvalidKeyError';
  }
}

export class ServerError extends Error {
  constructor(detail: string) {
    super(`Server error: ${detail}`);
    this.name = 'ServerError';
  }
}

export class AllModelsFailedError extends Error {
  constructor() {
    super('All models failed or are unavailable');
    this.name = 'AllModelsFailedError';
  }
}

// ─── Main router ──────────────────────────────────────────────────────────────

/**
 * Scores a lead using the model chain.
 * Tries models in priority order, skipping unavailable ones.
 * Returns a ScoringResult or throws AllModelsFailedError.
 */
export async function scoreWithChain(
  lead: LeadTextInput,
  models: ModelEntry[],
  ctx: PromptContext,
  deps: RouterDependencies,
  opts: RouterOptions = {}
): Promise<ScoringResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const shortCooldownMs = opts.shortCooldownMs ?? DEFAULT_SHORT_COOLDOWN_MS;
  const failureCooldownMs = opts.failureCooldownMs ?? DEFAULT_FAILURE_COOLDOWN_MS;
  const now = deps.now ?? (() => new Date());

  // Sort by priority ascending (lower number = higher priority)
  const sorted = [...models]
    .filter((m) => m.enabled)
    .sort((a, b) => a.priority - b.priority);

  const systemMessage = buildSystemMessage(ctx);
  const userMessage = buildUserMessage(lead);

  let firstEnabledIndex = 0;

  for (let i = 0; i < sorted.length; i++) {
    const model = sorted[i];
    if (!model) continue;

    const status = await deps.getModelStatus(model.id);

    // Check if model is available
    if (status) {
      if (status.status === 'disabled') continue;
      if (status.status === 'invalid_key') continue;

      if (status.status === 'cooling_down' || status.status === 'limit_reached') {
        // Check if cooldown has expired
        if (status.resets_at && new Date(status.resets_at) > now()) {
          continue; // still cooling down
        }
        // Cooldown expired — reset to available
        await deps.updateModelStatus(model.id, { status: 'available', resets_at: null, consecutive_failures: 0 });
      }

      if (status.status === 'limit_reached') {
        // Also skip if daily limit is reached and not yet reset
        if (status.resets_at && new Date(status.resets_at) > now()) {
          continue;
        }
      }

      // Check daily limit
      if (model.daily_limit !== null && status.requests_today >= model.daily_limit) {
        const resetTime = computeResetTime(model.reset_tz, model.reset_hour, now());
        await deps.updateModelStatus(model.id, {
          status: 'limit_reached',
          limit_hit_at: now().toISOString(),
          resets_at: resetTime.toISOString(),
        });
        continue;
      }
    }

    // Try to get the API key
    let apiKey: string;
    try {
      apiKey = await deps.getSecret(model.secret_name);
    } catch {
      await deps.updateModelStatus(model.id, { status: 'invalid_key', last_error: 'Could not retrieve secret' });
      continue;
    }

    const isFirstEnabled = i === firstEnabledIndex;

    // Attempt the call
    try {
      const result = await callChatCompletion(
        model.base_url,
        model.model_id,
        apiKey,
        [
          { role: 'system', content: systemMessage },
          { role: 'user', content: userMessage },
        ],
        timeoutMs
      );

      // Parse and validate JSON (extract from code fences and sanitize minor formatting quirks)
      let parsed: unknown;
      try {
        parsed = JSON.parse(extractJsonString(result.content));
      } catch {
        throw new ParseError('Invalid JSON response');
      }

      const validated = ScoringOutputSchema.parse(normalizeScoringJson(parsed));

      // Success — update counters
      const prevStatus = status ?? { requests_today: 0, leads_scored_today: 0, errors_today: 0, consecutive_failures: 0 };
      await deps.updateModelStatus(model.id, {
        status: 'available',
        requests_today: prevStatus.requests_today + 1,
        leads_scored_today: prevStatus.leads_scored_today + 1,
        consecutive_failures: 0,
        last_error: null,
      });

      return {
        output: validated,
        scored_by: model.name,
        scored_provider: model.provider,
        is_fallback: !isFirstEnabled,
        prompt_version: PROMPT_VERSION,
        model_id: model.id,
      };
    } catch (err) {
      const prevStatus = status ?? { requests_today: 0, errors_today: 0, consecutive_failures: 0, resets_at: null, leads_scored_today: 0 };
      const newConsecutive = prevStatus.consecutive_failures + 1;
      const scrubbedError = err instanceof Error ? scrubSecrets(err.message) : 'Unknown error';

      if (err instanceof RateLimitError) {
        const cooldownMs = err.retryAfterMs ?? shortCooldownMs;
        const resetsAt = new Date(now().getTime() + cooldownMs).toISOString();
        const newStatus: ModelStatusValue = 'cooling_down';
        await deps.updateModelStatus(model.id, {
          status: newStatus,
          resets_at: resetsAt,
          errors_today: prevStatus.errors_today + 1,
          requests_today: prevStatus.requests_today + 1,
          consecutive_failures: newConsecutive,
          last_error: scrubbedError,
        });
        continue;
      }

      if (err instanceof InvalidKeyError) {
        await deps.updateModelStatus(model.id, {
          status: 'invalid_key',
          errors_today: prevStatus.errors_today + 1,
          consecutive_failures: newConsecutive,
          last_error: scrubbedError,
        });
        continue;
      }

      // ServerError, ParseError, timeout (AbortError), or unknown
      const isCoolingDown = newConsecutive >= MAX_CONSECUTIVE_FAILURES;
      const resetsAt = isCoolingDown
        ? new Date(now().getTime() + failureCooldownMs).toISOString()
        : new Date(now().getTime() + shortCooldownMs).toISOString();

      await deps.updateModelStatus(model.id, {
        status: 'cooling_down',
        resets_at: resetsAt,
        requests_today: prevStatus.requests_today + 1,
        errors_today: prevStatus.errors_today + 1,
        consecutive_failures: newConsecutive,
        last_error: scrubbedError,
      });
      continue;
    }

    // Track firstEnabled for is_fallback
    firstEnabledIndex++;
  }

  throw new AllModelsFailedError();
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

class ParseError extends Error {
  constructor(detail: string) {
    super(`Parse error: ${detail}`);
    this.name = 'ParseError';
  }
}

function computeResetTime(tz: string, hour: number, from: Date): Date {
  // Find the next occurrence of `hour` in the given timezone
  const candidate = new Date(from);
  // Set to today at `hour:00:00` in `tz`
  const todayStr = candidate.toLocaleDateString('en-CA', { timeZone: tz });
  const resetCandidate = new Date(`${todayStr}T${String(hour).padStart(2, '0')}:00:00`);
  // If that time is in the past, add a day
  if (resetCandidate <= from) {
    resetCandidate.setDate(resetCandidate.getDate() + 1);
  }
  return resetCandidate;
}

// Suppress unused import warning — z is used transitively by re-exported schemas
void z;
