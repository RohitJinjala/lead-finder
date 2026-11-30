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
import { supabase } from '../lib/supabase';
import type { Lead } from '../types/lead';

interface LeadDetailModalProps {
  lead: Lead | null;
  visible: boolean;
  onClose: () => void;
  onRefresh: () => void;
}

const STATUS_HELP: Record<string, string> = {
  new: 'New — Newly discovered lead waiting for your review.',
  acceptable: 'Acceptable — Approved lead saved in your active pipeline.',
  contacted: 'Contacted — You reached out to this client (logged on Calendar).',
  replied: 'Replied — Client responded to your message.',
  won: 'Won — Client hired you! Automatically added as a Deal in the Deals tab.',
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

export function LeadDetailModal({ lead, visible, onClose, onRefresh }: LeadDetailModalProps) {
  const { colors } = useTheme();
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

  function openUrl(url: string) {
    if (Platform.OS === 'web') {
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      void Linking.openURL(url);
    }
  }

  async function updateLeadStatus(updates: Record<string, unknown>, successMsg: string) {
    if (!lead) return;
    setActionLoading(true);
    try {
      const { error } = await supabase.from('leads').update(updates).eq('id', lead.id);
      if (error) throw error;
      Alert.alert('Updated', successMsg);
      onRefresh();
      onClose();
    } catch (err: unknown) {
      Alert.alert('Error', getErrorMsg(err, 'Failed to update lead.'));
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
      Alert.alert(
        'Follow-up Updated',
        targetIso ? `Follow-up reminder set for ${targetIso.slice(0, 10)} (visible in Calendar).` : 'Follow-up cleared.'
      );
      onRefresh();
    } catch (err: unknown) {
      Alert.alert('Error', getErrorMsg(err, 'Failed to set follow-up.'));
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

      Alert.alert('Won → Deal Created', `${lead.lead_code} moved to Live Deals.`);
      onRefresh();
      onClose();
    } catch (err: unknown) {
      Alert.alert('Error', getErrorMsg(err, 'Failed to convert to deal.'));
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
      const { error } = await supabase
        .from('leads')
        .update({ notes: notes.trim() || null })
        .eq('id', lead.id);
      if (error) throw error;
      Alert.alert('Saved', 'Notes saved.');
      onRefresh();
    } catch (err: unknown) {
      Alert.alert('Error', getErrorMsg(err, 'Failed to save notes.'));
    } finally {
      setSavingNotes(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        {/* Top Modal Header */}
        <View style={styles.modalHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.modalCode}>{lead.lead_code}</Text>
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

          {/* Score & Source Summary */}
          <View style={styles.summaryCard}>
            <Text style={styles.scoreText}>
              {lead.scored ? `⭐ Score: ${lead.score}/100` : '⚠️ Unscored yet'}
            </Text>
            {lead.reason && <Text style={styles.reasonText}>{lead.reason}</Text>}
            {lead.scored_by && (
              <Text style={styles.metaSmall}>🤖 Scored by: {lead.scored_by}</Text>
            )}
            <View style={styles.metaChips}>
              <Text style={styles.metaChip}>📡 {lead.source}</Text>
              {lead.country && <Text style={styles.metaChip}>🌍 {lead.country}</Text>}
              {lead.budget_amount != null && (
                <Text style={styles.metaChip}>
                  💰 {lead.currency ?? 'USD'} {lead.budget_amount}
                </Text>
              )}
              {lead.city && <Text style={styles.metaChip}>📍 {lead.city}</Text>}
            </View>
          </View>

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
              <Text style={styles.sectionTitle}>Draft Pitch Line</Text>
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
                  <Text style={[styles.sectionTitle, { marginTop: 6 }]}>Tech Stack</Text>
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

          {/* Maps Specific Contact Info */}
          {lead.module === 'maps' && (
            <View style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Business Info (OpenStreetMap)</Text>
              {lead.business_name && <Text style={styles.bodyParagraph}>🏢 {lead.business_name}</Text>}
              {lead.address && <Text style={styles.bodyParagraph}>🏠 {lead.address}</Text>}
              {lead.phone && <Text style={styles.bodyParagraph}>📞 {lead.phone}</Text>}
              {lead.suggested_offer && (
                <Text style={styles.bodyParagraph}>💡 Suggested Offer: {lead.suggested_offer}</Text>
              )}
              <View style={styles.chipsWrap}>
                {lead.whatsapp_url && (
                  <TouchableOpacity
                    style={[styles.actionBtn, { backgroundColor: '#25D366' }]}
                    onPress={() => openUrl(lead.whatsapp_url!)}
                  >
                    <Text style={styles.actionBtnText}>WhatsApp</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: colors.primary }]}
                  onPress={() =>
                    openUrl(
                      `https://www.google.com/search?q=${encodeURIComponent(
                        `${lead.business_name ?? ''} ${lead.city ?? ''} official website`
                      )}`
                    )
                  }
                >
                  <Text style={styles.actionBtnText}>🔍 Verify on Google</Text>
                </TouchableOpacity>
              </View>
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
                style={[styles.actionBtn, { backgroundColor: '#fee2e2' }]}
                onPress={() => void handleDelete()}
                disabled={actionLoading}
              >
                <Text style={[styles.actionBtnText, { color: '#b91c1c' }]}>🗑 Delete</Text>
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
            <TouchableOpacity
              style={styles.saveNotesBtn}
              onPress={() => void handleSaveNotes()}
              disabled={savingNotes}
              accessibilityRole="button"
              accessibilityLabel="Save lead notes"
            >
              <Text style={styles.saveNotesBtnText}>{savingNotes ? 'Saving...' : 'Save Note'}</Text>
            </TouchableOpacity>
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
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      backgroundColor: colors.surface,
      gap: 10,
    },
    modalCode: { fontSize: 13, fontWeight: '700', color: colors.primary },
    modalStatusText: { fontSize: 11, color: colors.mutedForeground, marginTop: 2 },
    closeBtn: {
      backgroundColor: colors.muted,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 8,
    },
    closeBtnText: { fontSize: 13, fontWeight: '700', color: colors.text },
    modalScroll: { flex: 1 },
    modalContent: { padding: 16, gap: 14, paddingBottom: 40 },
    title: { fontSize: 18, fontWeight: '700', color: colors.text, lineHeight: 24 },
    summaryCard: {
      backgroundColor: colors.surface,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 12,
      gap: 6,
    },
    scoreText: { fontSize: 15, fontWeight: '700', color: colors.text },
    reasonText: { fontSize: 13, color: colors.textSecondary, lineHeight: 18 },
    metaSmall: { fontSize: 12, color: colors.mutedForeground },
    metaChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
    metaChip: {
      fontSize: 12,
      color: colors.text,
      backgroundColor: colors.muted,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    sectionCard: {
      backgroundColor: colors.surface,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 12,
      gap: 8,
    },
    sectionTitle: { fontSize: 14, fontWeight: '700', color: colors.text },
    bodyParagraph: { fontSize: 13, color: colors.textSecondary, lineHeight: 20 },
    draftText: {
      fontSize: 13,
      color: colors.text,
      fontStyle: 'italic',
      backgroundColor: colors.background,
      padding: 10,
      borderRadius: 6,
      lineHeight: 19,
    },
    chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    techChip: {
      backgroundColor: colors.primary + '15',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    techChipText: { fontSize: 12, fontWeight: '600', color: colors.primary },
    guideText: { fontSize: 12, color: colors.mutedForeground, lineHeight: 17 },
    actionBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 6 },
    actionBtnText: { fontSize: 12, fontWeight: '700', color: '#ffffff' },
    followBtn: {
      backgroundColor: colors.muted,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 6,
    },
    followBtnText: { fontSize: 12, fontWeight: '600', color: colors.text },
    notesInput: {
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      padding: 10,
      color: colors.text,
      fontSize: 13,
      minHeight: 72,
      textAlignVertical: 'top',
      marginTop: 4,
    },
    saveNotesBtn: {
      backgroundColor: colors.primary,
      paddingVertical: 9,
      borderRadius: 6,
      alignItems: 'center',
    },
    saveNotesBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '600' },
  });
}

