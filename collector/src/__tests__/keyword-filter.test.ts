import { describe, it, expect } from 'vitest';
import { passesKeywordFilter } from '../keyword-filter.js';

describe('passesKeywordFilter', () => {
  it('passes when a keyword matches the title', () => {
    expect(passesKeywordFilter('Need React developer', '', {
      keywords: ['react'],
      exclusions: [],
    })).toBe(true);
  });

  it('passes when a keyword matches the body', () => {
    expect(passesKeywordFilter('Developer needed', 'React and Node.js experience required', {
      keywords: ['react'],
      exclusions: [],
    })).toBe(true);
  });

  it('drops when no keyword matches', () => {
    expect(passesKeywordFilter('WordPress plugin needed', 'Need WP developer', {
      keywords: ['react', 'node'],
      exclusions: [],
    })).toBe(false);
  });

  it('drops when exclusion matches even if keyword matches', () => {
    expect(passesKeywordFilter('React developer wanted full-time', 'React full-time job', {
      keywords: ['react'],
      exclusions: ['full-time'],
    })).toBe(false);
  });

  it('passes when no keywords configured (empty array)', () => {
    expect(passesKeywordFilter('Anything', 'At all', {
      keywords: [],
      exclusions: [],
    })).toBe(true);
  });

  it('is case-insensitive', () => {
    expect(passesKeywordFilter('Need REACT Developer', '', {
      keywords: ['react'],
      exclusions: [],
    })).toBe(true);
  });

  it('drops [For Hire] ads and full-time salaried job posts when freelanceOnly is true', () => {
    expect(passesKeywordFilter('[For Hire] Senior React Developer available', 'DM me for web work', {
      keywords: ['react'],
      exclusions: [],
      freelanceOnly: true,
    })).toBe(false);

    expect(passesKeywordFilter('Staff React Engineer (Full-Time, 401k, Health Insurance)', 'Base salary $160k W-2', {
      keywords: ['react'],
      exclusions: [],
      freelanceOnly: true,
    })).toBe(false);

    expect(passesKeywordFilter('Need a React website for my roofing business', 'Looking for a freelance contractor, fixed price $1500', {
      keywords: ['react', 'website'],
      exclusions: [],
      freelanceOnly: true,
    })).toBe(true);
  });

  it('drops regular job-board postings without explicit freelance/contract signals when requireFreelanceSignal is true', () => {
    expect(passesKeywordFilter('Senior React Engineer at SaaS Co', 'Build React dashboards and UI components with our team.', {
      keywords: ['react'],
      exclusions: [],
      freelanceOnly: true,
      requireFreelanceSignal: true,
    })).toBe(false);

    expect(passesKeywordFilter('Contract React Native Developer', '6-week freelance MVP build', {
      keywords: ['react'],
      exclusions: [],
      freelanceOnly: true,
      requireFreelanceSignal: true,
    })).toBe(true);
  });
});

