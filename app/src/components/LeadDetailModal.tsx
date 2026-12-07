import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  Linking,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatHtmlToReadableText } from '@lead-finder/shared';
import { useTheme } from '../hooks/useTheme';
import { useToast } from '../hooks/useToast';
import { supabase } from '../lib/supabase';
import type { Lead } from '../types/lead';
import { resolveLeadContacts } from '../utils/leadContacts';
import { ActionButton } from './ActionButton';

interface LeadDetailModalProps {
  lead: Lead | null;
  visible: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onMutateLead?: ((id: string, patch: Partial<Lead>) => void) | undefined;
}

const STATUS_HELP: Record<string, string> = {
  new: 'New — Newly discovered lead waiting for review.',
  acceptable: 'Acceptable — Approved lead in your active pipeline.',
  contacted: 'Contacted — Outreach sent and logged to Calendar.',
  replied: 'Replied — Client responded to your message.',
  won: 'Won — Converted to an active Deal in the Deals tab.',
  lost: 'Lost — Opportunity closed without winning.',
  rejected: 'Rejected — Marked not a fit.',
};

function getErrorMsg(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    const m = (err as { message?: unknown }).message;
    if (typeof m === 'string' && m.trim()) return m;
  }
  return fallback;
}

function getScoreBadgeColor(score: number | null, colors: ReturnType<typeof useTheme>['colors']): string {
  if (score === null) return colors.mutedForeground;
  if (score >= 75) return colors.score.high;
  if (score >= 50) return colors.score.medium;
  return colors.score.low;
}

export function LeadDetailModal({ lead, visible, onClose, onRefresh, onMutateLead }: LeadDetailModalProps) {
  const { colors } = useTheme();
  const { showToast } = useToast();
  const [notes, setNotes] = useState(lead?.notes ?? '');
  const [savingNotes, setSavingNotes] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  useEffect(() => {
    setNotes(lead?.notes ?? '');
  }, [lead?.id, lead?.notes]);

  if (!lead) return null;

  const styles = getStyles(colors);
  const formattedBody = formatHtmlToReadableText(lead.body || '');
  const paragraphs = formattedBody
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const contacts = resolveLeadContacts(lead);
  const resolvedAddress =
    lead.address ||
    [lead.city, lead.state, lead.country].filter(Boolean).join(', ') ||
    null;
  const mapLocationUrl =
    lead.social_links?.google_maps ||
    (lead.place_id
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lead.business_name ?? lead.title)}&query_place_id=${encodeURIComponent(lead.place_id)}`
      : lead.lat != null && lead.lon != null
        ? `https://www.google.com/maps/search/?api=1&query=${lead.lat},${lead.lon}`
        : resolvedAddress
          ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lead.business_name ?? ''} ${resolvedAddress}`)}`
          : null);
  const hasAnyContacts =
    Boolean(resolvedAddress || contacts.email || contacts.phone || contacts.whatsappUrl || contacts.website) ||
    contacts.socialItems.length > 0;
  const scoreColor = getScoreBadgeColor(lead.score, colors);

  function openUrl(url: string) {
    if (Platform.OS === 'web') {
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      void Linking.openURL(url);
    }
  }

  function handleCopyDraft() {
    if (!lead?.draft_line) return;
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(lead.draft_line);
    }
    showToast({ message: 'Draft pitch line copied', type: 'success' });
  }

  async function updateLeadStatus(updates: Partial<Lead>, successMsg: string) {
    if (!lead) return;
    setActionLoading(true);
    try {
      const { error } = await supabase.from('leads').update(updates).eq('id', lead.id);
      if (error) throw error;
      showToast({ message: successMsg, type: 'success' });
      if (onMutateLead) {
        onMutateLead(lead.id, updates);
      } else {
        onRefresh();
      }
      onClose();
    } catch (err: unknown) {
      showToast({ message: getErrorMsg(err, 'Failed to update lead.'), type: 'error' });
    } finally {
      setActionLoading(false);
    }
  }

  async function handleSetFollowUp(daysAhead: number | null) {
    if (!lead) return;
    setActionLoading(true);
    try {
      let targetIso: string | null = null;
      if (daysAhead !== null) {
        const d = new Date();
        d.setDate(d.getDate() + daysAhead);
        targetIso = d.toISOString();
      }
      const { error } = await supabase.from('leads').update({ follow_up_at: targetIso }).eq('id', lead.id);
      if (error) throw error;
      showToast({
        message: targetIso ? `Follow-up set for ${targetIso.slice(0, 10)}` : 'Follow-up cleared',
        type: 'success',
      });
      if (onMutateLead) {
        onMutateLead(lead.id, { follow_up_at: targetIso });
      } else {
        onRefresh();
      }
    } catch (err: unknown) {
      showToast({ message: getErrorMsg(err, 'Failed to set follow-up.'), type: 'error' });
    } finally {
      setActionLoading(false);
    }
  }

  async function handleWon() {
    if (!lead) return;
    setActionLoading(true);
    try {
      const { error: leadErr } = await supabase.from('leads').update({ status: 'won' }).eq('id', lead.id);
      if (leadErr) throw leadErr;

      const clientName = lead.business_name || (lead.module === 'maps' ? 'Local Business' : 'Web Client');
      const { error: dealError } = await supabase.from('deals').upsert(
        {
          lead_id: lead.id,
          deal_code: lead.lead_code,
          client: clientName,
          project: lead.title.slice(0, 100),
          value: lead.budget_amount ?? null,
          currency: lead.currency ?? 'USD',
          payment_status: 'unpaid',
          state: 'live',
          start_date: new Date().toISOString().slice(0, 10),
          notes: lead.notes ?? null,
        },
        { onConflict: 'lead_id' }
      );
      if (dealError) throw dealError;

      showToast({ message: `${lead.lead_code} moved to Live Deals`, type: 'success' });
      if (onMutateLead) {
        onMutateLead(lead.id, { status: 'won' });
      } else {
        onRefresh();
      }
      onClose();
    } catch (err: unknown) {
      showToast({ message: getErrorMsg(err, 'Failed to convert to deal.'), type: 'error' });
    } finally {
      setActionLoading(false);
    }
  }

  async function handleDelete() {
    if (!lead) return;
    Alert.alert('Move to Trash', `Move ${lead.lead_code} to Trash? You can restore it within 30 days.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => void updateLeadStatus({ deleted_at: new Date().toISOString() }, `${lead.lead_code} moved to Trash.`),
      },
    ]);
  }

  async function handleSaveNotes() {
    if (!lead) return;
    setSavingNotes(true);
    try {
      const nextNotes = notes.trim() || null;
      const { error } = await supabase
        .from('leads')
        .update({ notes: nextNotes })
        .eq('id', lead.id);
      if (error) throw error;
      showToast({ message: 'Lead notes saved', type: 'success' });
      if (onMutateLead) {
        onMutateLead(lead.id, { notes: nextNotes });
      } else {
        onRefresh();
      }
    } catch (err: unknown) {
      showToast({ message: getErrorMsg(err, 'Failed to save notes.'), type: 'error' });
    } finally {
      setSavingNotes(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        {/* Top Modal Header */}
        <View style={styles.modalHeader}>
          <View style={styles.modalHeaderLeft}>
            <View style={styles.badgeRow}>
              <Text style={styles.modalCode}>{lead.lead_code}</Text>
              <View style={[styles.modulePill, { backgroundColor: colors.primary + '16' }]}>
                <Text style={[styles.modulePillText, { color: colors.primary }]}>
                  {lead.module === 'maps' ? 'MAPS' : 'WEB'}
                </Text>
              </View>
              <View style={[styles.statusPill, { backgroundColor: colors.statusBadge[lead.status] ?? colors.primary }]}>
                <Text style={styles.statusPillText}>{(lead.status ?? 'new').toUpperCase()}</Text>
              </View>
            </View>
            <Text style={styles.modalStatusText}>
              {STATUS_HELP[lead.status] ?? `Status: ${lead.status}`}
            </Text>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={styles.closeBtn}
            accessibilityRole="button"
            accessibilityLabel="Close lead details"
          >
            <Text style={styles.closeBtnText}>✕ Close</Text>
          </TouchableOpacity>
        </View>

        <ScrollView style={styles.modalScroll} contentContainerStyle={styles.modalContent}>
          <Text style={styles.title}>{lead.title}</Text>

          {/* Score & Source Hero Card */}
          <View style={styles.summaryCard}>
            <View style={styles.scoreHeroRow}>
              <View style={[styles.scoreHeroBadge, { borderColor: scoreColor, backgroundColor: scoreColor + '16' }]}>
                <Text style={[styles.scoreHeroValue, { color: scoreColor }]}>
                  {lead.scored && lead.score != null ? lead.score : '—'}
                </Text>
                <Text style={[styles.scoreHeroUnit, { color: scoreColor }]}>/100</Text>
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.scoreText}>
                  {lead.scored ? `⭐ Score: ${lead.score}/100` : '⚠️ Unscored yet'}
                </Text>
                {lead.scored_by && (
                  <Text style={styles.metaSmall}>🤖 Scored by: {lead.scored_by}</Text>
                )}
              </View>
            </View>

            {lead.reason && <Text style={styles.reasonText}>{lead.reason}</Text>}

            <View style={styles.metaChips}>
              <Text style={styles.metaChip}>📡 {lead.source}</Text>
              {lead.country && <Text style={styles.metaChip}>🌍 {lead.country}</Text>}
              {lead.budget_amount != null && (
                <Text style={styles.metaChip}>
                  💰 {lead.currency ?? 'USD'} {lead.budget_amount.toLocaleString()}
                </Text>
              )}
              {lead.city && <Text style={styles.metaChip}>📍 {lead.city}</Text>}
            </View>
          </View>

          {/* Business Address, Contacts & Social Media Links */}
          {(hasAnyContacts || lead.module === 'maps') && (
            <View style={styles.sectionCard} accessibilityLabel="Contacts and social profiles">
              <Text style={styles.sectionTitle}>Business Address, Contacts & Social Links</Text>
              {lead.business_name && (
                <View style={styles.fieldRow}>
                  <Text style={styles.fieldLabel}>Business</Text>
                  <Text style={styles.contactLine} selectable>
                    🏢 {lead.business_name}
                  </Text>
                </View>
              )}
              {(resolvedAddress || lead.module === 'maps') && (
                <View style={styles.fieldRow} accessibilityLabel="Business address field">
                  <Text style={styles.fieldLabel}>Address</Text>
                  <Text style={styles.contactLine} selectable>
                    🏠 {resolvedAddress ?? 'Address not listed — open map to inspect'}
                  </Text>
                </View>
              )}
              {contacts.email && (
                <View style={styles.fieldRow}>
                  <Text style={styles.fieldLabel}>Email</Text>
                  <Text style={styles.contactLine} selectable>
                    ✉️ {contacts.email}
                  </Text>
                </View>
              )}
              {contacts.phone && (
                <View style={styles.fieldRow}>
                  <Text style={styles.fieldLabel}>Phone</Text>
                  <Text style={styles.contactLine} selectable>
                    📞 {contacts.phone}
                  </Text>
                </View>
              )}
              {contacts.website && (
                <View style={styles.fieldRow}>
                  <Text style={styles.fieldLabel}>Website / Link</Text>
                  <Text style={styles.contactLine} selectable>
                    🌐 {contacts.website}
                  </Text>
                </View>
              )}

              <View style={styles.fieldRow} accessibilityLabel="Social media links field">
                <Text style={styles.fieldLabel}>Social Media Links</Text>
                {contacts.socialItems.length > 0 ? (
                  contacts.socialItems.map((item) => (
                    <TouchableOpacity
                      key={`link-${item.key}`}
                      onPress={() => openUrl(item.url)}
                      accessibilityRole="link"
                      accessibilityLabel={`${item.label}: ${item.url}`}
                    >
                      <Text style={styles.socialUrlText} selectable>
                        🔗 {item.label}: {item.url}
                      </Text>
                    </TouchableOpacity>
                  ))
                ) : (
                  <Text style={styles.metaSmall}>
                    No direct social profile URL listed yet — use the quick search links below.
                  </Text>
                )}
              </View>

              {lead.suggested_offer && (
                <Text style={styles.bodyParagraph}>💡 Suggested Offer: {lead.suggested_offer}</Text>
              )}

              <View style={styles.chipsWrap}>
                {contacts.email && (
                  <TouchableOpacity
                    style={[styles.socialChipBtn, { backgroundColor: colors.primary + '16' }]}
                    onPress={() => openUrl(`mailto:${contacts.email}`)}
                    accessibilityRole="link"
                    accessibilityLabel={`Email ${contacts.email}`}
                  >
                    <Text style={[styles.socialChipText, { color: colors.primary }]}>✉️ Email</Text>
                  </TouchableOpacity>
                )}
                {contacts.phone && (
                  <TouchableOpacity
                    style={[styles.socialChipBtn, { backgroundColor: colors.success + '18' }]}
                    onPress={() => openUrl(`tel:${contacts.phone}`)}
                    accessibilityRole="link"
                    accessibilityLabel={`Call ${contacts.phone}`}
                  >
                    <Text style={[styles.socialChipText, { color: colors.success }]}>📞 Call</Text>
                  </TouchableOpacity>
                )}
                {contacts.whatsappUrl && (
                  <TouchableOpacity
                    style={[styles.socialChipBtn, { backgroundColor: '#25D366' }]}
                    onPress={() => openUrl(contacts.whatsappUrl!)}
                    accessibilityRole="link"
                    accessibilityLabel="Open WhatsApp chat"
                  >
                    <Text style={[styles.socialChipText, { color: '#ffffff' }]}>💬 WhatsApp</Text>
                  </TouchableOpacity>
                )}
                {contacts.website && (
                  <TouchableOpacity
                    style={[styles.socialChipBtn, { backgroundColor: colors.muted }]}
                    onPress={() => openUrl(contacts.website!)}
                    accessibilityRole="link"
                    accessibilityLabel="Open company website"
                  >
                    <Text style={[styles.socialChipText, { color: colors.text }]}>🌐 Website</Text>
                  </TouchableOpacity>
                )}
                {mapLocationUrl && (
                  <TouchableOpacity
                    style={[styles.socialChipBtn, { backgroundColor: '#0EA5E918' }]}
                    onPress={() => openUrl(mapLocationUrl)}
                    accessibilityRole="link"
                    accessibilityLabel="Open location in Google Maps"
                  >
                    <Text style={[styles.socialChipText, { color: '#0284C7' }]}>📍 Open Map</Text>
                  </TouchableOpacity>
                )}
                {contacts.socialItems.map((item) => (
                  <TouchableOpacity
                    key={item.key}
                    style={[styles.socialChipBtn, { backgroundColor: colors.muted }]}
                    onPress={() => openUrl(item.url)}
                    accessibilityRole="link"
                    accessibilityLabel={`Open ${item.label}`}
                  >
                    <Text style={[styles.socialChipText, { color: colors.text }]}>↗ {item.label}</Text>
                  </TouchableOpacity>
                ))}
                {lead.module === 'maps' && (
                  <>
                    {!contacts.socialItems.some((s) => s.key === 'facebook') && (
                      <TouchableOpacity
                        style={[styles.socialChipBtn, { backgroundColor: colors.muted }]}
                        onPress={() =>
                          openUrl(
                            `https://www.google.com/search?q=${encodeURIComponent(
                              `${lead.business_name ?? ''} ${lead.city ?? ''} facebook`
                            )}`
                          )
                        }
                        accessibilityRole="link"
                        accessibilityLabel="Search Facebook page"
                      >
                        <Text style={[styles.socialChipText, { color: colors.text }]}>🔍 FB Search</Text>
                      </TouchableOpacity>
                    )}
                    {!contacts.socialItems.some((s) => s.key === 'instagram') && (
                      <TouchableOpacity
                        style={[styles.socialChipBtn, { backgroundColor: colors.muted }]}
                        onPress={() =>
                          openUrl(
                            `https://www.google.com/search?q=${encodeURIComponent(
                              `${lead.business_name ?? ''} ${lead.city ?? ''} instagram`
                            )}`
                          )
                        }
                        accessibilityRole="link"
                        accessibilityLabel="Search Instagram profile"
                      >
                        <Text style={[styles.socialChipText, { color: colors.text }]}>🔍 IG Search</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      style={[styles.socialChipBtn, { backgroundColor: colors.primary }]}
                      onPress={() =>
                        openUrl(
                          `https://www.google.com/search?q=${encodeURIComponent(
                            `${lead.business_name ?? ''} ${lead.city ?? ''} official website`
                          )}`
                        )
                      }
                      accessibilityRole="link"
                      accessibilityLabel="Verify business on Google"
                    >
                      <Text style={[styles.socialChipText, { color: '#ffffff' }]}>🔍 Verify Website</Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            </View>
          )}

          {/* Formatted Description (Clean paragraphs & bullet points) */}
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Lead Details</Text>
            {paragraphs.length === 0 ? (
              <Text style={styles.bodyParagraph}>No additional description provided.</Text>
            ) : (
              paragraphs.map((para, idx) => (
                <Text key={idx} style={styles.bodyParagraph} selectable>
                  {para}
                </Text>
              ))
            )}
          </View>

          {/* Draft Opening Line */}
          {lead.draft_line && (
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionTitle}>Draft Pitch Line</Text>
                <TouchableOpacity
                  style={styles.copyBadgeBtn}
                  onPress={handleCopyDraft}
                  accessibilityRole="button"
                  accessibilityLabel="Copy draft pitch line"
                >
                  <Text style={styles.copyBadgeText}>Copy</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.draftText} selectable>
                {lead.draft_line}
              </Text>
            </View>
          )}

          {/* Service Match & Tech Stack */}
          {(lead.service_match || (lead.tech_stack && lead.tech_stack.length > 0)) && (
            <View style={styles.sectionCard}>
              {lead.service_match && (
                <>
                  <Text style={styles.sectionTitle}>Service Match</Text>
                  <Text style={styles.bodyParagraph}>{lead.service_match}</Text>
                </>
              )}
              {lead.tech_stack && lead.tech_stack.length > 0 && (
                <>
                  <Text style={[styles.sectionTitle, { marginTop: 4 }]}>Tech Stack</Text>
                  <View style={styles.chipsWrap}>
                    {lead.tech_stack.map((t) => (
                      <View key={t} style={styles.techChip}>
                        <Text style={styles.techChipText}>{t}</Text>
                      </View>
                    ))}
                  </View>
                </>
              )}
            </View>
          )}

          {/* Pipeline Actions & Guide */}
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Pipeline Actions</Text>
            <Text style={styles.guideText}>
              • Contacted: Mark after you message/email the client (tracked in Calendar).{'\n'}
              • Follow-up: Schedule a reminder date (shows in Calendar Due Today).{'\n'}
              • Won → Deal: Client hired you — converts lead into an active Deal.
            </Text>

            <View style={styles.chipsWrap}>
              {lead.status !== 'acceptable' && lead.status !== 'won' && (
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: colors.success }]}
                  onPress={() => void updateLeadStatus({ status: 'acceptable' }, `${lead.lead_code} accepted.`)}
                  disabled={actionLoading}
                >
                  <Text style={styles.actionBtnText}>✓ Accept</Text>
                </TouchableOpacity>
              )}
              {lead.status !== 'contacted' && lead.status !== 'won' && (
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: colors.primary }]}
                  onPress={() =>
                    void updateLeadStatus(
                      { status: 'contacted', contacted_at: new Date().toISOString() },
                      `${lead.lead_code} marked as Contacted.`
                    )
                  }
                  disabled={actionLoading}
                >
                  <Text style={styles.actionBtnText}>✉️ Mark Contacted</Text>
                </TouchableOpacity>
              )}
              {lead.status !== 'won' && (
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#8B5CF6' }]}
                  onPress={() => void handleWon()}
                  disabled={actionLoading}
                >
                  <Text style={styles.actionBtnText}>🏆 Won → Create Deal</Text>
                </TouchableOpacity>
              )}
              {lead.source_url && (
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: colors.muted }]}
                  onPress={() => openUrl(lead.source_url)}
                >
                  <Text style={[styles.actionBtnText, { color: colors.text }]}>🔗 Open Post</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: colors.error + '18' }]}
                onPress={() => void handleDelete()}
                disabled={actionLoading}
              >
                <Text style={[styles.actionBtnText, { color: colors.error }]}>🗑 Delete</Text>
              </TouchableOpacity>
            </View>

            <Text style={[styles.sectionTitle, { marginTop: 10 }]}>
              Schedule Follow-up Reminder {lead.follow_up_at ? `(Current: ${lead.follow_up_at.slice(0, 10)})` : ''}
            </Text>
            <View style={styles.chipsWrap}>
              {[
                { label: 'Tomorrow (+1d)', days: 1 },
                { label: 'In 3 Days (+3d)', days: 3 },
                { label: 'In 1 Week (+7d)', days: 7 },
              ].map((opt) => (
                <TouchableOpacity
                  key={opt.days}
                  style={styles.followBtn}
                  onPress={() => void handleSetFollowUp(opt.days)}
                  disabled={actionLoading}
                >
                  <Text style={styles.followBtnText}>{opt.label}</Text>
                </TouchableOpacity>
              ))}
              {lead.follow_up_at && (
                <TouchableOpacity
                  style={styles.followBtn}
                  onPress={() => void handleSetFollowUp(null)}
                  disabled={actionLoading}
                >
                  <Text style={[styles.followBtnText, { color: colors.error }]}>Clear</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* Timeline & Notes */}
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Timeline & Notes</Text>
            <Text style={styles.metaSmall}>• Found: {new Date(lead.found_at).toLocaleString()}</Text>
            {lead.posted_at && (
              <Text style={styles.metaSmall}>• Posted: {new Date(lead.posted_at).toLocaleString()}</Text>
            )}
            {lead.contacted_at && (
              <Text style={styles.metaSmall}>• Contacted: {new Date(lead.contacted_at).toLocaleString()}</Text>
            )}
            {lead.follow_up_at && (
              <Text style={styles.metaSmall}>• Follow-up: {lead.follow_up_at.slice(0, 10)}</Text>
            )}

            <TextInput
              style={styles.notesInput}
              value={notes}
              onChangeText={setNotes}
              placeholder="Add your notes about this client or conversation..."
              placeholderTextColor={colors.mutedForeground}
              multiline
              numberOfLines={3}
              accessibilityLabel="Lead notes editor"
            />
            <ActionButton
              label="Save Note"
              loading={savingNotes}
              loadingLabel="Saving..."
              style={styles.saveNotesBtn}
              textStyle={styles.saveNotesBtnText}
              onPress={() => void handleSaveNotes()}
              accessibilityRole="button"
              accessibilityLabel="Save lead notes"
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function getStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    modalSafe: { flex: 1, backgroundColor: colors.background },
    modalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      backgroundColor: colors.surface,
      gap: 10,
    },
    modalHeaderLeft: { flex: 1, gap: 4 },
    badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
    modalCode: { fontSize: 13, fontWeight: '800', color: colors.primary, letterSpacing: 0.4 },
    modulePill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
    modulePillText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
    statusPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 99 },
    statusPillText: { fontSize: 10, fontWeight: '700', color: '#ffffff' },
    modalStatusText: { fontSize: 11, color: colors.mutedForeground },
    closeBtn: {
      backgroundColor: colors.muted,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 10,
    },
    closeBtnText: { fontSize: 13, fontWeight: '700', color: colors.text },
    modalScroll: { flex: 1 },
    modalContent: { padding: 16, gap: 14, paddingBottom: 44 },
    title: { fontSize: 20, fontWeight: '800', color: colors.text, lineHeight: 27, letterSpacing: -0.3 },
    summaryCard: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 14,
      gap: 10,
      shadowColor: '#000',
      shadowOpacity: 0.04,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 1,
    },
    scoreHeroRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    scoreHeroBadge: {
      flexDirection: 'row',
      alignItems: 'baseline',
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 12,
      borderWidth: 1.5,
    },
    scoreHeroValue: { fontSize: 20, fontWeight: '800' },
    scoreHeroUnit: { fontSize: 11, fontWeight: '700', marginLeft: 1 },
    scoreText: { fontSize: 14, fontWeight: '700', color: colors.text },
    reasonText: { fontSize: 13.5, color: colors.textSecondary, lineHeight: 20 },
    metaSmall: { fontSize: 12, color: colors.mutedForeground },
    metaChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
    metaChip: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text,
      backgroundColor: colors.muted,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
    },
    sectionCard: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 14,
      gap: 8,
      shadowColor: '#000',
      shadowOpacity: 0.04,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 1,
    },
    sectionHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    sectionTitle: { fontSize: 14, fontWeight: '800', color: colors.text, letterSpacing: 0.2 },
    fieldRow: {
      backgroundColor: colors.background,
      padding: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 3,
    },
    fieldLabel: {
      fontSize: 11,
      fontWeight: '800',
      color: colors.mutedForeground,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    socialUrlText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.primary,
      lineHeight: 19,
    },
    bodyParagraph: { fontSize: 13.5, color: colors.textSecondary, lineHeight: 21 },
    contactLine: { fontSize: 13, fontWeight: '600', color: colors.text, lineHeight: 20 },
    socialChipBtn: {
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 10,
    },
    socialChipText: { fontSize: 12, fontWeight: '700' },
    copyBadgeBtn: {
      backgroundColor: colors.primary + '16',
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 8,
    },
    copyBadgeText: { fontSize: 12, fontWeight: '700', color: colors.primary },
    draftText: {
      fontSize: 13.5,
      color: colors.text,
      fontStyle: 'italic',
      backgroundColor: colors.background,
      padding: 12,
      borderRadius: 10,
      borderLeftWidth: 3,
      borderLeftColor: colors.primary,
      lineHeight: 20,
    },
    chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
    techChip: {
      backgroundColor: colors.primary + '16',
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
    },
    techChipText: { fontSize: 12, fontWeight: '700', color: colors.primary },
    guideText: { fontSize: 12, color: colors.mutedForeground, lineHeight: 18 },
    actionBtn: { paddingHorizontal: 13, paddingVertical: 9, borderRadius: 10 },
    actionBtnText: { fontSize: 12, fontWeight: '700', color: '#ffffff' },
    followBtn: {
      backgroundColor: colors.muted,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 10,
    },
    followBtnText: { fontSize: 12, fontWeight: '600', color: colors.text },
    notesInput: {
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: 12,
      color: colors.text,
      fontSize: 13.5,
      minHeight: 80,
      textAlignVertical: 'top',
      marginTop: 4,
    },
    saveNotesBtn: {
      backgroundColor: colors.primary,
      paddingVertical: 11,
      borderRadius: 10,
      alignItems: 'center',
      marginTop: 2,
    },
    saveNotesBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  });
}
