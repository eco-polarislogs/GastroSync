import React from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import { Text } from '../i18n';
import { apiPosKitchen, apiPosItemStatus, apiPosCheckKitchenStatus } from '../services/api';
import mobileWebSocketService from '../services/websocketService';
import { THEME } from '../theme/tokens';
import { Chip, Btn, Badge, Empty, Tabs, s } from './mobileUi';

/** Masa fişinin aşaması: masadaki en geride kalan kalem belirler */
const STAGES = {
  ORDERED: { title: 'Yeni', tone: 'warning', next: 'PREPARING', action: '▶ Masayı hazırlamaya başla', color: '#f59e0b' },
  PREPARING: { title: 'Hazırlanan', tone: 'info', next: 'READY', action: '✓ Masanın tümü hazır', color: '#3b82f6' },
  READY: { title: 'Hazır', tone: 'success', next: null, color: '#10b981' },
};
const ITEM_NEXT = { ORDERED: 'PREPARING', PREPARING: 'READY' };
const ITEM_LABEL = { ORDERED: 'Yeni', PREPARING: 'Hazırlanıyor', READY: 'Hazır' };
const ITEM_TONE = { ORDERED: 'warning', PREPARING: 'info', READY: 'success' };
const LATE_MINUTES = 15;

const stageOf = (items) => {
  if (items.some((i) => i.status === 'ORDERED')) return 'ORDERED';
  if (items.some((i) => i.status === 'PREPARING')) return 'PREPARING';
  return 'READY';
};

/** Kalemleri adisyona (masaya) göre tek fişte toplar; en uzun bekleyen masa önce */
const groupByTable = (items) => {
  const map = new Map();
  items.forEach((i) => {
    if (!map.has(i.checkId)) map.set(i.checkId, { checkId: i.checkId, checkNo: i.checkNo, tableNumber: i.tableNumber, items: [], waitMinutes: 0 });
    const t = map.get(i.checkId);
    t.items.push(i);
    t.waitMinutes = Math.max(t.waitMinutes, i.waitMinutes || 0);
  });
  return [...map.values()]
    .map((t) => ({
      ...t,
      stage: stageOf(t.items),
      items: [...t.items].sort((a, b) => Number(a.bar) - Number(b.bar) || String(a.addedAt).localeCompare(String(b.addedAt))),
      portions: t.items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0),
    }))
    .sort((a, b) => b.waitMinutes - a.waitMinutes);
};

/**
 * Mutfak ekranı (mobil). Aynı masanın tüm siparişi tek kutuda (masa fişi) görünür ve
 * birlikte hazırlanıp birlikte servise çıkar. Mutfak Şefi masayı tek dokunuşla ilerletir;
 * gerekirse kalem rozetine dokunarak tek kalemi ilerletir. Müdür yalnızca izler.
 */
export default function KitchenScreen({ can, showToast }) {
  const canOperate = can('KITCHEN_OPERATE');
  const [items, setItems] = React.useState([]);
  const [col, setCol] = React.useState('ORDERED');
  const [station, setStation] = React.useState('all');
  const [busy, setBusy] = React.useState(null);

  const load = React.useCallback(async () => {
    const res = await apiPosKitchen();
    if (res.success) setItems(res.data || []); else showToast(`⚠️ ${res.message}`);
  }, [showToast]);

  React.useEffect(() => {
    load();
    const off = mobileWebSocketService.subscribe('/topic/kitchen', () => load());
    const timer = setInterval(load, 20000);
    return () => { off && off(); clearInterval(timer); };
  }, [load]);

  const advanceTable = async (t, next) => {
    setBusy(`t${t.checkId}`);
    const res = await apiPosCheckKitchenStatus(t.checkId, next, t.items.map((i) => i.id));
    setBusy(null);
    if (res.success) load(); else showToast(`❌ ${res.message}`);
  };

  const advanceItem = async (i) => {
    setBusy(`i${i.id}`);
    const res = await apiPosItemStatus(i.id, ITEM_NEXT[i.status]);
    setBusy(null);
    if (res.success) load(); else showToast(`❌ ${res.message}`);
  };

  const tickets = groupByTable(items.filter((i) => station === 'all' || (station === 'bar' ? i.bar : !i.bar)));
  const list = tickets.filter((t) => t.stage === col);

  return (
    <View>
      <Tabs
        tabs={Object.entries(STAGES).map(([k, v]) => [k, `${v.title} · ${tickets.filter((t) => t.stage === k).length} masa`])}
        value={col}
        onChange={setCol}
      />
      <View style={[s.row, { marginBottom: 6 }]}>
        {[['all', 'Tümü'], ['kitchen', 'Mutfak'], ['bar', 'Bar']].map(([id, l]) => (
          <Chip key={id} label={l} active={station === id} onPress={() => setStation(id)} />
        ))}
        {!canOperate && <Text style={[s.muted, { marginLeft: 'auto', marginBottom: 6 }]}>İzleme</Text>}
      </View>
      {list.length === 0 && <Empty title="Bekleyen masa yok" />}
      {list.map((t) => {
        const stage = STAGES[t.stage];
        const late = t.waitMinutes >= LATE_MINUTES && t.stage !== 'READY';
        const fresh = t.stage !== 'ORDERED' && t.items.some((i) => i.status === 'ORDERED');
        return (
          <View key={t.checkId} style={[st.ticket, { borderTopColor: late ? '#dc2626' : stage.color }]}>
            <View style={[s.row, { justifyContent: 'space-between', alignItems: 'flex-start' }]}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={st.tableNo}>Masa {t.tableNumber}</Text>
                <Text style={s.muted}>{t.checkNo} · {t.items.length} kalem · {t.portions} porsiyon</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Badge label={stage.title} tone={stage.tone} />
                <Text style={[s.muted, { marginTop: 4 }, late && { color: '#b91c1c', fontWeight: '800' }]}>⏱ {t.waitMinutes} dk{late ? ' · gecikti' : ''}</Text>
              </View>
            </View>
            {fresh ? <Text style={st.fresh}>+ Masaya yeni eklenen kalem var</Text> : null}
            <View style={st.items}>
              {t.items.map((i) => (
                <View key={i.id} style={st.item}>
                  <Text style={st.qty}>{i.quantity}×</Text>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={[st.name, i.status === 'READY' && { color: '#047857' }]} numberOfLines={2}>
                      {i.productName}{i.bar ? ' · içecek' : ''}
                    </Text>
                    {i.note ? <Text style={st.note}>Not: {i.note}</Text> : null}
                  </View>
                  {canOperate && ITEM_NEXT[i.status] ? (
                    <TouchableOpacity disabled={!!busy} onPress={() => advanceItem(i)} accessibilityLabel="Yalnızca bu kalemi ilerlet">
                      <Badge label={busy === `i${i.id}` ? '…' : ITEM_LABEL[i.status]} tone={ITEM_TONE[i.status]} />
                    </TouchableOpacity>
                  ) : <Badge label={ITEM_LABEL[i.status]} tone={ITEM_TONE[i.status]} />}
                </View>
              ))}
            </View>
            {canOperate && stage.next && (
              <Btn style={{ marginTop: 10 }} label={busy === `t${t.checkId}` ? 'Güncelleniyor…' : stage.action}
                disabled={!!busy} onPress={() => advanceTable(t, stage.next)} />
            )}
            {t.stage === 'READY' && <Text style={[s.muted, { marginTop: 8 }]}>Masanın tamamı hazır — birlikte servis edilir.</Text>}
          </View>
        );
      })}
    </View>
  );
}

const st = StyleSheet.create({
  ticket: {
    backgroundColor: '#fff', borderWidth: 1, borderColor: THEME.colors.border, borderTopWidth: 5, borderTopColor: '#f59e0b',
    borderRadius: 12, padding: 12, marginBottom: 12,
  },
  tableNo: { fontSize: 18, fontWeight: '900', color: THEME.colors.textPrimary },
  fresh: { color: '#b45309', fontWeight: '800', marginTop: 6 },
  items: { marginTop: 8, borderTopWidth: 1, borderTopColor: THEME.colors.border, borderStyle: 'dashed' },
  item: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  qty: { fontWeight: '900', fontSize: 15, minWidth: 34 },
  name: { fontWeight: '700', fontSize: 15 },
  note: { color: '#b45309', fontWeight: '700', marginTop: 2 },
});
