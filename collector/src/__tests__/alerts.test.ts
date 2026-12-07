import { describe, it, expect, vi, beforeEach } from 'vitest';
import { sendAlerts, sendModelExhaustionAlert, isFreshForAlert, buildAlertMessage } from '../alerts.js';
import type { CollectorSettings } from '../settings.js';
import { clearSecretCache } from '../secrets.js';

const mockSettings: CollectorSettings = {
  webEnabled: true,
  mapsEnabled: false,
  scoringCapPerRun: 40,
  alertThreshold: 75,
  quietHoursStart: null,
  quietHoursEnd: null,
  cleanupDue: false,
  webApprovedPlanId: 'plan-id',
  mapsApprovedPlanId: null,
};

describe('sendAlerts', () => {
  beforeEach(() => {
    clearSecretCache();
    vi.restoreAllMocks();
  });

  it('skips silently when no high-score leads', async () => {
    const supabase = { rpc: vi.fn() } as unknown as Parameters<typeof sendAlerts>[0];
    await expect(sendAlerts(supabase, mockSettings, [])).resolves.toBeUndefined();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('skips silently when Telegram is not configured', async () => {
    const supabase = {
      rpc: vi.fn().mockRejectedValue(new Error('Secret not found')),
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            gte: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
      }),
    } as unknown as Parameters<typeof sendAlerts>[0];

    await expect(sendAlerts(supabase, mockSettings, ['lead-id-1'])).resolves.toBeUndefined();
  });

  it('respects quiet hours and skips sending', async () => {
    const quietSettings: CollectorSettings = {
      ...mockSettings,
      quietHoursStart: 0,
      quietHoursEnd: 23,
    };

    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({}),
    } as Response);

    const supabase = {
      rpc: vi.fn().mockResolvedValue('fake-token'),
    } as unknown as Parameters<typeof sendAlerts>[0];

    await sendAlerts(supabase, quietSettings, ['lead-id-1']);
    expect(fetchSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('api.telegram.org'),
      expect.anything()
    );
  });

  it('treats recent leads within 24h as fresh and rejects old backlog leads', () => {
    const now = Date.now();
    expect(isFreshForAlert(new Date(now - 2 * 60 * 60 * 1000).toISOString(), now)).toBe(true);
    expect(isFreshForAlert(new Date(now - 6 * 24 * 60 * 60 * 1000).toISOString(), now)).toBe(false);
    expect(isFreshForAlert(null, now)).toBe(false);
  });

  it('skips sending alerts for old backlog leads even if returned by query', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({}),
    } as Response);

    const oldDate = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString();
    const freshDate = new Date(Date.now() - 30 * 60 * 1000).toISOString();

    const gteFoundSpy = vi.fn().mockResolvedValue({
      data: [
        {
          lead_code: '01-12-MAP-0014',
          title: 'Old Backlog Lead',
          score: 85,
          country: 'IN',
          source: 'openstreetmap',
          source_url: 'https://www.openstreetmap.org/node/1',
          found_at: oldDate,
          module: 'maps',
        },
        {
          lead_code: '07-12-WEB-0001',
          title: 'Fresh Freelance Lead',
          score: 88,
          country: 'US',
          source: 'reddit:r/forhire',
          source_url: 'https://www.reddit.com/r/forhire/1',
          found_at: freshDate,
          module: 'web',
        },
      ],
      error: null,
    });

    const supabase = {
      rpc: vi.fn().mockImplementation((_fn: string, params: { p_secret_name: string }) => {
        if (params.p_secret_name === 'TELEGRAM_BOT_TOKEN') return Promise.resolve({ data: 'bot-token', error: null });
        if (params.p_secret_name === 'TELEGRAM_CHAT_ID') return Promise.resolve({ data: 'chat-id', error: null });
        return Promise.resolve({ data: null, error: null });
      }),
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              gte: vi.fn().mockReturnValue({
                gte: gteFoundSpy,
              }),
            }),
          }),
        }),
      }),
    } as unknown as Parameters<typeof sendAlerts>[0];

    await sendAlerts(supabase, mockSettings, ['old-id', 'fresh-id']);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const bodyArg = JSON.parse(String((fetchSpy.mock.calls[0]?.[1] as RequestInit).body)) as { text: string };
    expect(bodyArg.text).toContain('07-12-WEB-0001');
    expect(bodyArg.text).not.toContain('01-12-MAP-0014');
  });

  it('builds readable Web and Maps Telegram alert messages', () => {
    const msg = buildAlertMessage({
      lead_code: '07-12-WEB-0002',
      title: 'Need React developer',
      score: 90,
      country: 'US',
      source: 'reddit:r/forhire',
      source_url: 'https://reddit.com/r/forhire/abc',
      module: 'web',
    });
    expect(msg).toContain('New Web Lead: 07-12-WEB-0002');
  });

  it('sends model exhaustion alert when Telegram is configured', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({}),
    } as Response);

    const supabase = {
      rpc: vi.fn().mockImplementation((_fn: string, params: { p_secret_name: string }) => {
        if (params.p_secret_name === 'TELEGRAM_BOT_TOKEN') return Promise.resolve({ data: 'bot-token-123', error: null });
        if (params.p_secret_name === 'TELEGRAM_CHAT_ID') return Promise.resolve({ data: 'chat-id-456', error: null });
        return Promise.resolve({ data: null, error: new Error('Unknown') });
      }),
    } as unknown as Parameters<typeof sendModelExhaustionAlert>[0];

    await sendModelExhaustionAlert(supabase, 'web');

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.telegram.org/botbot-token-123/sendMessage',
      expect.objectContaining({
        method: 'POST',
      })
    );
  });
});

