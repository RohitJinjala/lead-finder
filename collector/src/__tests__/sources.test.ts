import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseRedditRSS, normalizeSubreddits, parseArchivePosts, fetchRedditRSS } from '../sources/reddit.js';
import { parseRSSItems as parseWWRItems } from '../sources/weworkremotely.js';
import { parseProductHuntAtom } from '../sources/producthunt.js';
import { parseMastodonStatuses } from '../sources/mastodon.js';
import { parseDevToArticles } from '../sources/devto.js';
import { parseGitHubIssues } from '../sources/github-bounties.js';
import { parseJobicyJobs } from '../sources/jobicy.js';
import { parseWorkingNomadsJobs } from '../sources/workingnomads.js';
import { makeWebDedupeKey } from '@lead-finder/shared';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixturesDir = path.resolve(__dirname, '../fixtures');

describe('Source Parsers and Normalization', () => {
  describe('Reddit RSS parser', () => {
    it('parses valid reddit RSS fixture correctly', () => {
      const xml = fs.readFileSync(path.join(fixturesDir, 'reddit.xml'), 'utf8');
      const items = parseRedditRSS(xml);

      expect(items.length).toBe(2);
      expect(items[0]?.title).toBe('[Hiring] Senior React Native Developer for Fintech MVP ($2,000 budget)');
      expect(items[0]?.link).toBe('https://www.reddit.com/r/forhire/comments/12345/hiring_react_dev/');
      expect(items[0]?.content).toContain('Looking for an experienced React Native');
    });

    it('returns empty array on malformed or empty XML', () => {
      expect(parseRedditRSS('')).toEqual([]);
      expect(parseRedditRSS('<xml><broken></broken>')).toEqual([]);
    });

    it('strips HTML tags and decodes entities in content', () => {
      const sampleXml = `
        <item>
          <title>&lt;Urgent&gt; React &amp; Node &quot;Pro&quot;</title>
          <link>https://reddit.com/r/forhire/1</link>
          <description>&lt;p&gt;Need dev &amp;amp; designer &#039;fast&#039;&lt;/p&gt;</description>
        </item>
      `;
      const items = parseRedditRSS(sampleXml);
      expect(items[0]?.title).toBe('<Urgent> React & Node "Pro"');
      expect(items[0]?.content).toBe("Need dev & designer 'fast'");
    });
    it('remaps invalid freelance_forhire subreddit and deduplicates clean names', () => {
      expect(normalizeSubreddits(['r/forhire', 'freelance_forhire', 'freelance', 'forhire'])).toEqual([
        'forhire',
        'freelance',
      ]);
    });

    it('parses Arctic Shift and PullPush archive Reddit submissions cleanly', () => {
      const recentEpoch = Math.floor((Date.now() - 3600_000) / 1000);
      const items = parseArchivePosts(
        {
          data: [
            {
              id: 'abc99',
              title: '[Hiring] Freelance React Native MVP ($2000)',
              selftext: 'Looking for an experienced contractor.',
              permalink: '/r/forhire/comments/abc99/hiring_rn/',
              subreddit: 'forhire',
              created_utc: recentEpoch,
            },
          ],
        },
        'forhire'
      );
      expect(items).toHaveLength(1);
      expect(items?.[0]?.link).toBe('https://www.reddit.com/r/forhire/comments/abc99/hiring_rn/');
      expect(items?.[0]?.content).toContain('experienced contractor');
    });

    it('falls back to Arctic Shift / PullPush archive when direct reddit.com returns HTTP 404', async () => {
      vi.restoreAllMocks();
      const recentEpoch = Math.floor((Date.now() - 3600_000) / 1000);
      globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('arctic-shift.photon-reddit.com')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: [
                {
                  id: 'arch1',
                  title: '[Hiring] Build React Website for My Bakery',
                  selftext: 'Need freelance website developer budget $1200.',
                  permalink: '/r/forhire/comments/arch1/bakery_site/',
                  subreddit: 'forhire',
                  created_utc: recentEpoch,
                },
              ],
            }),
          } as Response;
        }
        return {
          ok: false,
          status: 404,
          text: async () => 'Not Found',
          json: async () => ({}),
        } as Response;
      });

      const insertedRows: Array<Record<string, unknown>> = [];
      const mockSupabase = {
        rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
        from: (table: string) => {
          if (table === 'leads') {
            return {
              select: () => ({ in: () => Promise.resolve({ data: [], error: null }) }),
              insert: (row: Record<string, unknown>) => {
                insertedRows.push(row);
                return Promise.resolve({ error: null });
              },
            };
          }
          return {};
        },
      } as unknown as SupabaseClient;

      const res = await fetchRedditRSS(mockSupabase, ['forhire'], {
        keywords: ['react', 'website'],
        exclusions: [],
        freelanceOnly: true,
      });

      expect(res.errors).toBe(0);
      expect(res.error_message).toBeNull();
      expect(res.inserted).toBe(1);
      expect(insertedRows[0]?.source).toBe('reddit:r/forhire');
    });
  });

  describe('We Work Remotely parser', () => {
    it('parses valid WWR RSS fixture with CDATA', () => {
      const xml = fs.readFileSync(path.join(fixturesDir, 'weworkremotely.xml'), 'utf8');
      const items = parseWWRItems(xml);

      expect(items.length).toBe(1);
      expect(items[0]?.title).toBe('Contract Full Stack Engineer (MERN / .NET)');
      expect(items[0]?.link).toBe('https://weworkremotely.com/jobs/99001-contract-full-stack');
      expect(items[0]?.description).toContain('We are looking for a freelance / contract engineer');
    });

    it('returns empty array for empty XML', () => {
      expect(parseWWRItems('')).toEqual([]);
    });
  });

  describe('Hacker News fixture normalization', () => {
    it('loads HN fixture and normalizes dedupe_key correctly', () => {
      const raw = fs.readFileSync(path.join(fixturesDir, 'hackernews.json'), 'utf8');
      const data = JSON.parse(raw);

      expect(data.hits.length).toBe(2);
      const hit1 = data.hits[0];
      const fallbackUrl = `https://news.ycombinator.com/item?id=${hit1.objectID}`;
      const dedupeKey = makeWebDedupeKey(fallbackUrl);

      expect(dedupeKey).toBe('web:news.ycombinator.com/item?id=40001');
    });
  });

  describe('RemoteOK fixture normalization', () => {
    it('loads RemoteOK fixture and ignores terms item', () => {
      const raw = fs.readFileSync(path.join(fixturesDir, 'remoteok.json'), 'utf8');
      const data = JSON.parse(raw);

      const jobs = data.slice(1);
      expect(jobs.length).toBe(2);
      expect(jobs[0].position).toBe('Freelance React Native Mobile Engineer');

      const dedupeKey = makeWebDedupeKey(jobs[0].url);
      expect(dedupeKey).toBe('web:remoteok.com/remote-jobs/1001-react-native-contractor');
    });
  });

  describe('Remotive fixture normalization', () => {
    it('loads Remotive fixture and normalizes URL and key', () => {
      const raw = fs.readFileSync(path.join(fixturesDir, 'remotive.json'), 'utf8');
      const data = JSON.parse(raw);

      expect(data.jobs.length).toBe(1);
      expect(data.jobs[0].title).toBe('Contract React & Node Specialist');

      const dedupeKey = makeWebDedupeKey(data.jobs[0].url);
      expect(dedupeKey).toBe('web:remotive.com/remote-jobs/software-dev/senior-full-stack-engineer-88001');
    });
  });

  describe('Product Hunt Atom parser', () => {
    it('parses Atom launch entries cleanly', () => {
      const atomXml = `
        <feed>
          <entry>
            <title>RoofFlow — CRM for roofing contractors</title>
            <link rel="alternate" href="https://www.producthunt.com/posts/roofflow" />
            <content type="html">&lt;p&gt;Need a React developer for mobile app v2.&lt;/p&gt;</content>
            <published>2026-12-07T08:00:00Z</published>
          </entry>
        </feed>
      `;
      const entries = parseProductHuntAtom(atomXml);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.title).toBe('RoofFlow — CRM for roofing contractors');
      expect(entries[0]?.link).toBe('https://www.producthunt.com/posts/roofflow');
      expect(entries[0]?.description).toContain('React developer');
    });
  });

  describe('Mastodon, Dev.to, GitHub, Jobicy, Working Nomads parsers', () => {
    it('parses Mastodon social hiring posts cleanly', () => {
      const items = parseMastodonStatuses([
        {
          id: '100',
          url: 'https://mastodon.social/@founder/100',
          content: '<p>Need a freelance React developer for our landing page redesign #hiring</p>',
          created_at: '2026-12-07T10:00:00Z',
          account: { acct: 'founder', display_name: 'Alice', url: 'https://mastodon.social/@founder' },
          tags: [{ name: 'hiring' }],
        },
      ]);
      expect(items).toHaveLength(1);
      expect(items[0]?.title).toContain('[Social] Alice');
      expect(items[0]?.body).toContain('freelance React developer');
    });

    it('parses Dev.to, GitHub issues, Jobicy (filtering full-time), and Working Nomads cleanly', () => {
      const devto = parseDevToArticles([
        { id: 1, title: 'Seeking freelance Next.js dev', url: 'https://dev.to/a/1', description: 'Short contract' },
      ]);
      expect(devto).toHaveLength(1);

      const gh = parseGitHubIssues([
        { html_url: 'https://github.com/org/repo/issues/1', title: '[Bounty] Build React widget ($500)', created_at: '2026-12-07T09:00:00Z' },
      ]);
      expect(gh).toHaveLength(1);

      const jobicy = parseJobicyJobs(
        [
          { id: 1, url: 'https://jobicy.com/1', jobTitle: 'Full-Time Staff Eng', jobType: ['Full-Time'] },
          { id: 2, url: 'https://jobicy.com/2', jobTitle: 'Freelance React Contractor', jobType: ['Contract'] },
        ],
        true
      );
      expect(jobicy).toHaveLength(1);
      expect(jobicy[0]?.title).toBe('Freelance React Contractor');

      const wn = parseWorkingNomadsJobs([
        { url: 'https://www.workingnomads.com/jobs/1', title: 'Contract UI Engineer', tags: 'react,contract' },
      ]);
      expect(wn).toHaveLength(1);
      expect(wn[0]?.tags).toEqual(['react', 'contract']);
    });
  });
});

