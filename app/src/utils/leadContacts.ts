import { extractContactsAndSocials, mergeSocialLinks } from '@lead-finder/shared';
import type { Lead } from '../types/lead';

export interface ResolvedLeadContacts {
  email: string | null;
  phone: string | null;
  whatsappUrl: string | null;
  website: string | null;
  socialItems: Array<{ key: string; label: string; url: string }>;
}

const SOCIAL_LABELS: Record<string, string> = {
  linkedin: 'LinkedIn',
  twitter: 'X / Twitter',
  github: 'GitHub',
  instagram: 'Instagram',
  facebook: 'Facebook',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  telegram: 'Telegram',
  discord: 'Discord',
  google_maps: 'Google Maps',
};

/**
 * Combines stored DB fields (`phone`, `whatsapp_url`, `social_links`) with inline
 * extraction from `lead.title` and `lead.body` so older leads also surface contacts & socials.
 */
export function resolveLeadContacts(lead: Lead): ResolvedLeadContacts {
  const inline = extractContactsAndSocials(`${lead.title}\n${lead.body ?? ''}`);
  const merged = mergeSocialLinks(lead.social_links, inline.socialLinks);

  const phone = lead.phone || inline.phone || null;
  const email = merged['email'] || inline.email || null;
  const website = merged['website'] || inline.externalUrls[0] || null;

  let whatsappUrl = lead.whatsapp_url || merged['whatsapp'] || inline.whatsappUrl || null;
  if (!whatsappUrl && phone) {
    const digits = phone.replace(/\D/g, '');
    if (digits.length >= 10) {
      whatsappUrl = `https://wa.me/${digits}`;
    }
  }

  const socialItems: Array<{ key: string; label: string; url: string }> = [];
  for (const [key, label] of Object.entries(SOCIAL_LABELS)) {
    const raw = merged[key];
    if (raw) {
      socialItems.push({ key, label, url: raw });
    }
  }

  return {
    email,
    phone,
    whatsappUrl,
    website,
    socialItems,
  };
}

