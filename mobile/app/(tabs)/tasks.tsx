import { useState, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, FlatList, TextInput, TouchableOpacity,
  ActivityIndicator, Alert, RefreshControl, Modal,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { deleteTask, fetchProfils, fetchTasks, markTaskComplete, Profil, profilStatus, Task, updateTask } from '../../lib/api';
import { displayNameOf, ProfilBadge, useProfilNames } from '../../lib/profils';
import { categoryLabel } from '../../lib/labels';
import DeadlinePicker from '../../components/DeadlinePicker';
import { useTranslation } from 'react-i18next';
import { formatDeadline, formatShortDate } from '../../i18n/format';

type Filter = 'all' | 'en_cours' | 'complete';

const FILTERS: Filter[] = ['all', 'en_cours', 'complete'];

export default function TasksScreen() {
  console.log('🟣 TasksScreen RENDER');
  const { refreshProfilNames } = useProfilNames();
  const { t } = useTranslation();
  const [tasks,      setTasks]      = useState<Task[]>([]);
  const [search,     setSearch]     = useState('');
  const [filter,     setFilter]     = useState<Filter>('all');
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [cursor,     setCursor]     = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 1.5.0 : modification et suppression de toutes les tâches (y compris celles de l'onboarding).
  const [editing,   setEditing]   = useState<Task | null>(null);
  const [draft,     setDraft]     = useState({ content: '', deadline: null as string | null, profilLie: null as string | null });
  const [saving,    setSaving]    = useState(false);
  const [actives,   setActives]   = useState<Profil[]>([]);

  async function loadTasks(reset = true, searchQuery = search) {
    if (reset) { setLoading(true); setCursor(null); }
    try {
      const res = await fetchTasks({
        search: searchQuery || undefined,
        statut: filter === 'all' ? undefined : filter,
        cursor: reset ? undefined : cursor ?? undefined,
      });
      setTasks(prev => reset ? res.tasks : [...prev, ...res.tasks]);
      setCursor(res.cursor);
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
    }
  }

  useFocusEffect(useCallback(() => { loadTasks(true); refreshProfilNames(); }, [filter, refreshProfilNames]));

  function handleSearchChange(text: string) {
    setSearch(text);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => loadTasks(true, text), 300);
  }

  async function handleMarkComplete(task: Task) {
  const newStatut: Task['statut'] = task.statut === 'en_cours' ? 'complete' : 'en_cours';
  console.log('🔵 Avant appel, taskId:', task.taskId, 'newStatut:', newStatut);
  try {
    const result = await markTaskComplete(task.taskId, newStatut);
    console.log('🟢 Réponse API:', JSON.stringify(result));
    setTasks(prev => {
      console.log('🟡 Tasks avant map:', prev.length);
      const updated = prev.map(t =>
        t.taskId === task.taskId ? { ...t, statut: newStatut } : t,
      );
      console.log('🟡 Tasks après map:', updated.filter(t => t.statut === 'complete').length, 'complétées');
      return updated;
    });
  } catch (e: any) {
    console.log('🔴 ERREUR CATCHÉE:', e.message);
    Alert.alert(t('common.error'), e.message);
  }
}

  function openEdit(task: Task) {
    setEditing(task);
    setDraft({ content: task.content, deadline: task.deadline?.slice(0, 10) ?? null, profilLie: task.profilLie });
    fetchProfils().then(r => setActives(r.profils.filter(p => profilStatus(p) === 'active'))).catch(() => {});
  }

  async function saveEdit() {
    if (!editing) return;
    const content = draft.content.trim();
    if (!content) { Alert.alert(t('tasks.task'), t('tasks.emptyContent')); return; }
    setSaving(true);
    try {
      // Échéance envoyée seulement si elle change (une ancienne échéance passée reste telle quelle).
      const before = editing.deadline?.slice(0, 10) ?? null;
      const patch = { content, profilLie: draft.profilLie, ...(draft.deadline !== before ? { deadline: draft.deadline } : {}) };
      await updateTask(editing.taskId, patch);
      setTasks(prev => prev.map(t => (t.taskId === editing.taskId ? { ...t, ...patch } : t)));
      setEditing(null);
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message);
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete(task: Task) {
    Alert.alert(t('tasks.deleteTitle'), t('tasks.deleteBody', { content: task.content }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'), style: 'destructive', onPress: async () => {
          try {
            await deleteTask(task.taskId);
            setTasks(prev => prev.filter(t => t.taskId !== task.taskId));
          } catch (e: any) {
            Alert.alert(t('common.error'), e.message);
          }
        },
      },
    ]);
  }

  function taskActions(task: Task) {
    Alert.alert(t('tasks.task'), task.content, [
      { text: t('common.edit'), onPress: () => openEdit(task) },
      { text: t('common.delete'), style: 'destructive', onPress: () => confirmDelete(task) },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  }

  function handleLoadMore() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    loadTasks(false);
  }

  function renderTask({ item }: { item: Task }) {
    const done = item.statut === 'complete';
    return (
      <View style={[styles.card, done && styles.cardDone]}>
        <TouchableOpacity style={styles.cardBody} onLongPress={() => taskActions(item)} onPress={() => taskActions(item)} activeOpacity={0.7} accessibilityHint={t('tasks.a11yHint')}>
          <Text style={[styles.taskContent, done && styles.taskContentDone]} numberOfLines={3}>
            {item.content}
          </Text>
          <View style={styles.cardMeta}>
            <Text style={styles.metaText}>{categoryLabel(item.category)}</Text>
            <ProfilBadge profilId={item.profilLie} style={styles.metaProfil} />
            <Text style={styles.metaDate}>
              {formatShortDate(item.createdAt)}
            </Text>
            {item.deadline && <Text style={styles.metaText}>⏰ {formatDeadline(item.deadline.slice(0, 10))}</Text>}
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.checkBtn, done && styles.checkBtnDone]}
          onPress={() => handleMarkComplete(item)}
        >
          <Text style={styles.checkIcon}>{done ? '↩' : '✓'}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.header}>{t('tasks.title')}</Text>

      <TextInput
        style={styles.searchInput}
        value={search}
        onChangeText={handleSearchChange}
        placeholder={t('tasks.search')}
        placeholderTextColor="#555"
        clearButtonMode="while-editing"
      />

      <View style={styles.filterRow}>
        {FILTERS.map(f => (
          <TouchableOpacity
            key={f}
            style={[styles.filterBtn, filter === f && styles.filterBtnActive]}
            onPress={() => setFilter(f)}
          >
            <Text style={[styles.filterText, filter === f && styles.filterTextActive]}>
              {t(`tasks.filters.${f}`)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading ? (
        <ActivityIndicator color="#6c63ff" style={{ marginTop: 40 }} />
      ) : (
        <FlatList
          data={tasks}
          keyExtractor={t => t.taskId}
          renderItem={renderTask}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); loadTasks(true); }}
              tintColor="#6c63ff"
            />
          }
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.3}
          ListFooterComponent={loadingMore ? <ActivityIndicator color="#6c63ff" style={{ margin: 16 }} /> : null}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={styles.emptyText}>{search ? t('tasks.emptySearch', { search }) : t('tasks.empty')}</Text>
            </View>
          }
          contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        />
      )}

      <Modal visible={!!editing} transparent animationType="fade" onRequestClose={() => setEditing(null)}>
        <View style={styles.overlay}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>{t('tasks.editTitle')}</Text>
            <TextInput
              style={[styles.searchInput, styles.modalInput]}
              value={draft.content}
              onChangeText={v => setDraft(d => ({ ...d, content: v }))}
              multiline
              autoFocus
            />
            <View style={{ marginBottom: 12 }}>
              <DeadlinePicker value={draft.deadline} onChange={deadline => setDraft(d => ({ ...d, deadline }))} />
            </View>
            <Text style={styles.fieldLabel}>{t('tasks.linkedGoal')}</Text>
            <View style={styles.chips}>
              {[null, ...actives.map(p => p.profilId)].map(id => {
                const p = actives.find(x => x.profilId === id);
                const selected = draft.profilLie === id;
                return (
                  <TouchableOpacity key={id ?? 'aucune'} style={[styles.chip, selected && styles.chipOn]} onPress={() => setDraft(d => ({ ...d, profilLie: id }))}>
                    <Text style={[styles.chipText, selected && styles.chipTextOn]} numberOfLines={1}>{p ? displayNameOf(p) : t('tasks.none')}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={styles.modalActions}>
              <TouchableOpacity onPress={() => setEditing(null)} disabled={saving}><Text style={styles.cancel}>{t('common.cancel')}</Text></TouchableOpacity>
              <TouchableOpacity style={styles.confirm} onPress={saveEdit} disabled={saving}>
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.confirmText}>{t('common.save')}</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container:    { flex: 1, backgroundColor: '#1a1a2e' },
  header:       { fontSize: 26, fontWeight: '700', color: '#fff', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  searchInput: {
    backgroundColor: '#16213e', color: '#fff', fontSize: 16,
    paddingVertical: 12, paddingHorizontal: 16, borderRadius: 12,
    marginHorizontal: 16, marginBottom: 12,
    borderWidth: 1, borderColor: '#2d2d4e',
  },
  filterRow:       { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginBottom: 8 },
  filterBtn:       { paddingVertical: 8, paddingHorizontal: 16, borderRadius: 20, backgroundColor: '#16213e' },
  filterBtnActive: { backgroundColor: '#6c63ff' },
  filterText:      { color: '#888', fontSize: 14, fontWeight: '600' },
  filterTextActive: { color: '#fff' },
  card: {
    backgroundColor: '#16213e', borderRadius: 14, padding: 16,
    marginBottom: 10, flexDirection: 'row', alignItems: 'center',
    borderWidth: 1, borderColor: '#2d2d4e',
  },
  cardDone:         { opacity: 0.55 },
  cardBody:         { flex: 1, marginRight: 12 },
  taskContent:      { color: '#fff', fontSize: 16, lineHeight: 22, marginBottom: 8 },
  taskContentDone:  { textDecorationLine: 'line-through', color: '#666' },
  cardMeta:         { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  metaText:         { color: '#666', fontSize: 12 },
  metaProfil: {
    color: '#c4b5fd', fontSize: 12,
    backgroundColor: '#4c1d95', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10,
  },
  metaDate:         { color: '#444', fontSize: 12 },
  checkBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: '#0f3460', alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: '#6c63ff',
  },
  checkBtnDone:    { backgroundColor: '#4ade8022', borderColor: '#4ade80' },
  checkIcon:       { color: '#6c63ff', fontSize: 18, fontWeight: '700' },
  empty:           { alignItems: 'center', marginTop: 60 },
  emptyText:       { color: '#555', fontSize: 16 },
  overlay:     { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  modal:       { width: '100%', backgroundColor: '#16213e', borderRadius: 16, borderWidth: 1, borderColor: '#2d2d4e', padding: 20 },
  modalTitle:  { color: '#fff', fontSize: 18, fontWeight: '700', marginBottom: 12 },
  modalInput:  { marginHorizontal: 0, backgroundColor: '#1a1a2e' },
  fieldLabel:  { color: '#888', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', marginBottom: 6 },
  chips:       { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip:        { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 16, backgroundColor: '#1a1a2e', borderWidth: 1, borderColor: '#2d2d4e', maxWidth: '100%' },
  chipOn:      { backgroundColor: '#4c1d95', borderColor: '#6c63ff' },
  chipText:    { color: '#aaa', fontSize: 13 },
  chipTextOn:  { color: '#ede9fe', fontWeight: '600' },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', marginTop: 16, gap: 16 },
  cancel:      { color: '#888', fontSize: 15, fontWeight: '600' },
  confirm:     { backgroundColor: '#6c63ff', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 20 },
  confirmText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
