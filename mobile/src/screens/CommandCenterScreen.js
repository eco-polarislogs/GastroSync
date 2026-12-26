import React from 'react';
import { View, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import * as Print from 'expo-print';
import { Text } from '../i18n';
import { apiDashboard } from '../services/api';
import { THEME } from '../theme/tokens';
import { Section, Chip, Badge, Empty, money, moneyShort, num, todayIso } from './mobileUi';

const CHART = '#1f8a5c';
const COMPARE = '#94a3b8';
const PAY_LABEL = { CREDIT_CARD: 'Kredi kartı', CARD: 'Kart', CASH: 'Nakit', MEAL_CARD: 'Yemek kartı', MIXED: 'Karışık', OTHER: 'Diğer' };

const shift = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};
const PRESETS = [
  { id: 'today', label: 'Bugün', range: () => [todayIso(), todayIso()] },
  { id: 'yesterday', label: 'Dün', range: () => [shift(-1), shift(-1)] },
  { id: '7d', label: '7 gün', range: () => [shift(-6), todayIso()] },
  { id: '30d', label: '30 gün', range: () => [shift(-29), todayIso()] },
  { id: 'month', label: 'Bu ay', range: () => [`${todayIso().slice(0, 8)}01`, todayIso()] },
];
const n = (v) => (typeof v === 'number' ? v : parseFloat(v) || 0);
const fmtDay = (s) => { const [, m, d] = String(s).split('-'); return `${d}.${m}`; };
const pctText = (v) => `%${n(v).toFixed(1)}`;

/** Önceki döneme göre değişim: yön oku + yüzde; renk = yön × iyi/kötü */
function Delta({ change, goodWhenUp = true }) {
  if (change == null) return <Text style={[st.delta, st.flat]}>— önceki yok</Text>;
  const c = n(change);
  if (Math.abs(c) < 0.05) return <Text style={[st.delta, st.flat]}>— değişmedi</Text>;
  const up = c > 0;
  const good = up === goodWhenUp;
  return <Text style={[st.delta, good ? st.good : st.bad]}>{up ? '▲ +' : '▼ −'}%{Math.abs(c).toFixed(1)}</Text>;
}

function Kpi({ label, k, format, goodWhenUp }) {
  if (!k) return null;
  return (
    <View style={st.kpi}>
      <Text style={st.kpiLabel} numberOfLines={1}>{label}</Text>
      <Text style={st.kpiValue} numberOfLines={1} adjustsFontSizeToFit>{format(k.value)}</Text>
      <Delta change={k.changePercent} goodWhenUp={goodWhenUp} />
      <Text style={st.kpiPrev} numberOfLines={1}>önceki: {format(k.previous)}</Text>
    </View>
  );
}

function LiveTile({ icon, label, value, sub, tone, onPress }) {
  return (
    <TouchableOpacity style={[st.live, tone === 'danger' && st.liveDanger, tone === 'warning' && st.liveWarn]} onPress={onPress} disabled={!onPress} activeOpacity={0.8}>
      <Text style={st.liveValue}>{icon} {value}</Text>
      <Text style={st.liveLabel} numberOfLines={1}>{label}</Text>
      {sub ? <Text style={st.liveSub} numberOfLines={1}>{sub}</Text> : null}
    </TouchableOpacity>
  );
}

/** Sütun grafiği (View tabanlı): dokununca o sütunun değeri gösterilir */
function Columns({ data, format, compareLabel, valueLabel }) {
  const [sel, setSel] = React.useState(null);
  const max = Math.max(1, ...data.map((d) => Math.max(d.value, d.compare || 0)));
  const hasCompare = data.some((d) => d.compare != null);
  const every = Math.ceil(data.length / 8);
  const peak = data.reduce((b, d, i) => (d.value > (data[b]?.value ?? -1) ? i : b), 0);
  const shown = sel != null ? data[sel] : data[peak];
  return (
    <View>
      <View style={st.chartHead}>
        <Text style={st.chartInfo} numberOfLines={1}>
          {shown ? `${shown.tipTitle || shown.label}: ${format(shown.value)}${hasCompare ? ` · ${compareLabel} ${format(shown.compare || 0)}` : ''}${shown.tip ? ` · ${shown.tip}` : ''}` : ''}
        </Text>
      </View>
      {hasCompare && (
        <View style={st.legend}>
          <View style={[st.key, { backgroundColor: CHART }]} /><Text style={st.legendText}>{valueLabel}</Text>
          <View style={[st.keyLine]} /><Text style={st.legendText}>{compareLabel}</Text>
        </View>
      )}
      <View style={st.plot}>
        {data.map((d, i) => (
          <TouchableOpacity key={d.label} style={st.col} onPress={() => setSel(sel === i ? null : i)} activeOpacity={0.7}>
            <View style={st.colArea}>
              {hasCompare && <View style={[st.compareMark, { bottom: `${((d.compare || 0) / max) * 100}%` }]} />}
              <View style={[st.bar, { height: `${(d.value / max) * 100}%`, opacity: sel == null || sel === i ? 1 : 0.45 }]} />
            </View>
            <Text style={st.colLabel}>{i % every === 0 ? d.label : ' '}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

function Bars({ rows, format }) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  if (!rows.length || max <= 0) return <Empty title="Bu dönemde veri yok" />;
  return rows.map((r) => (
    <View key={r.label} style={{ marginBottom: 10 }}>
      <View style={st.barHead}>
        <Text style={st.barLabel} numberOfLines={1}>{r.label}</Text>
        <Text style={st.barValue}>{format(r.value)}{r.share != null ? `  · ${pctText(r.share)}` : ''}</Text>
      </View>
      <View style={st.track}><View style={[st.fill, { width: `${(r.value / max) * 100}%` }]} /></View>
    </View>
  ));
}

function reportHtml(d, title) {
  const k = d.kpis;
  const row = (l, x, f) => `<tr><td>${l}</td><td>${f(x.value)}</td><td>${f(x.previous)}</td><td>${x.changePercent == null ? '—' : `${n(x.changePercent) > 0 ? '+' : ''}${n(x.changePercent).toFixed(1)}%`}</td></tr>`;
  const list = (rows) => rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body{font-family:sans-serif;color:#0f172a;padding:16px}h1{font-size:18px;margin:0}h2{font-size:14px;margin:18px 0 6px}
table{width:100%;border-collapse:collapse;font-size:12px}td,th{border-bottom:1px solid #e2e8f0;padding:5px;text-align:left}th{color:#475569}
td:not(:first-child),th:not(:first-child){text-align:right}.m{color:#64748b;font-size:12px}</style></head><body>
<h1>GastroSync · Yönetim Raporu</h1><div class="m">${title} · karşılaştırma: ${fmtDay(d.previousFrom)}–${fmtDay(d.previousTo)}</div>
<h2>Temel göstergeler</h2><table><tr><th>Gösterge</th><th>Bu dönem</th><th>Önceki</th><th>Değişim</th></tr>
${row('Ciro (KDV dahil)', k.revenue, money)}${row('Brüt kâr', k.grossProfit, money)}${row('Food cost', k.foodCostPercent, pctText)}
${row('Adisyon', k.checks, num)}${row('Ortalama adisyon', k.avgCheck, money)}${row('Misafir', k.guests, num)}${row('Kişi başı harcama', k.perGuest, money)}
${row('Ort. masada kalış (dk)', k.avgStayMinutes, num)}</table>
<h2>En çok satan ürünler</h2><table><tr><th>Ürün</th><th>Adet</th><th>Ciro</th><th>Brüt kâr</th></tr>${list(d.products.map((p) => [p.productName, num(p.quantity), money(p.revenue), money(p.profit)]))}</table>
<h2>Kategori</h2><table><tr><th>Kategori</th><th>Ciro</th><th>Pay</th></tr>${list(d.categories.map((c) => [c.category, money(c.revenue), pctText(c.share)]))}</table>
<h2>Ödeme türleri</h2><table><tr><th>Tür</th><th>Tutar</th><th>Pay</th></tr>${list(d.payments.map((p) => [PAY_LABEL[p.method] || p.method, money(p.amount), pctText(p.share)]))}</table>
<h2>Personel</h2><table><tr><th>Personel</th><th>Adisyon</th><th>Ciro</th><th>Ort. adisyon</th></tr>${list(d.staff.map((s) => [s.name, s.checks, money(s.revenue), money(s.avgCheck)]))}</table>
<h2>Kayıp önleme</h2><table><tr><th>Kalem</th><th>Tutar</th></tr>${list([['İndirim', money(d.lossPrevention.discounts.value)], ['İkram', money(d.lossPrevention.comps.value)], ['İptal edilen kalem', money(d.lossPrevention.cancelledItemsAmount)], ['Toplam kayıp', money(d.lossPrevention.lossTotal)]])}</table>
</body></html>`;
}

/**
 * Yönetim panosu (mobil) — web panosuyla aynı veri: dönem seçici + önceki döneme göre karşılaştırma,
 * canlı operasyon, temel göstergeler, saatlik/günlük ciro, yoğun saatler, kategori/ödeme, ürün, personel, kayıp önleme, PDF rapor.
 */
export default function CommandCenterScreen({ onNavigate, allowedScreens = [], showToast }) {
  const [preset, setPreset] = React.useState('today');
  const [d, setD] = React.useState(null);
  const [error, setError] = React.useState(null);
  const [loading, setLoading] = React.useState(false);
  const p = PRESETS.find((x) => x.id === preset);

  const load = React.useCallback(async () => {
    const [from, to] = p.range();
    setLoading(true);
    const res = await apiDashboard(from, to);
    setLoading(false);
    if (res.success) { setD(res.data); setError(null); } else setError(res.message || 'Pano yüklenemedi');
  }, [p]);

  React.useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);

  const periodText = d ? (d.days === 1 ? fmtDay(d.from) : `${fmtDay(d.from)}–${fmtDay(d.to)}`) : '';

  const exportPdf = async () => {
    if (!d) return;
    try {
      const html = reportHtml(d, `${p.label} (${periodText})`);
      if (Platform.OS === 'web') {
        const w = window.open('', '_blank');
        if (w) { w.document.write(html); w.document.close(); setTimeout(() => w.print(), 250); }
      } else {
        await Print.printAsync({ html });
      }
    } catch (e) {
      if (!String(e?.message || '').toLowerCase().includes('cancel')) showToast?.(`⚠️ Rapor açılamadı: ${e?.message || e}`);
    }
  };

  // Yalnızca bu rolün açabildiği ekranlara gider (diğer kutular dokunulamaz)
  const go = (screen) => (onNavigate && allowedScreens.includes(screen) ? () => onNavigate(screen) : undefined);

  return (
    <View>
      <View style={st.presets}>
        {PRESETS.map((x) => <Chip key={x.id} label={x.label} active={preset === x.id} onPress={() => setPreset(x.id)} />)}
      </View>

      {error && !d ? (
        <Section><Text style={{ color: '#b91c1c' }}>{error}</Text><Chip label="Tekrar dene" onPress={load} /></Section>
      ) : !d ? (
        <Section><Text style={{ color: THEME.colors.textMuted }}>Pano hazırlanıyor…</Text></Section>
      ) : (
        <>
          <View style={st.liveBox}>
            <Text style={st.liveTitle}>● Şu an</Text>
            <View style={st.liveGrid}>
              <LiveTile icon="🪑" label="Masa doluluğu" value={`%${d.live.occupancyPercent}`} sub={`${d.live.openChecks}/${d.live.activeTables} masa`} onPress={go('pos')} />
              <LiveTile icon="👥" label="Oturan misafir" value={num(d.live.guestsSeated)} sub={`Açık ${moneyShort(d.live.openAmount)}`} onPress={go('pos')} />
              <LiveTile icon="🍳" label="Mutfak kuyruğu" value={num(d.live.kitchenQueue)} sub={`${d.live.readyToServe} servis bekliyor`} onPress={go('kitchen')} />
              <LiveTile icon="⏱" label="Geciken kalem" value={num(d.live.lateItems)} sub="15 dk üzeri" tone={d.live.lateItems ? 'danger' : null} onPress={go('kitchen')} />
              <LiveTile icon="🛡" label="Onay bekleyen" value={num(d.live.pendingApprovals)} sub="iptal · ikram · indirim" tone={d.live.pendingApprovals ? 'warning' : null} onPress={go('approvals')} />
              <LiveTile icon="📦" label="Kritik stok" value={num(d.live.criticalStock)} sub="minimumda / altında" tone={d.live.criticalStock ? 'warning' : null} onPress={go('inventory')} />
            </View>
          </View>

          <View style={st.periodRow}>
            <View style={{ flex: 1 }}>
              <Text style={st.periodTitle}>{p.label} ({periodText}) performansı</Text>
              <Text style={st.periodSub}>Karşılaştırma: {fmtDay(d.previousFrom)}{d.days > 1 ? `–${fmtDay(d.previousTo)}` : ''}{loading ? ' · güncelleniyor…' : ''}</Text>
            </View>
            <TouchableOpacity style={st.pdfBtn} onPress={exportPdf}><Text style={st.pdfText}>📄 PDF rapor</Text></TouchableOpacity>
          </View>

          <View style={st.kpiGrid}>
            <Kpi label="Ciro (KDV dahil)" k={d.kpis.revenue} format={moneyShort} />
            <Kpi label="Brüt kâr" k={d.kpis.grossProfit} format={moneyShort} />
            <Kpi label="Food cost" k={d.kpis.foodCostPercent} format={pctText} goodWhenUp={false} />
            <Kpi label="Adisyon" k={d.kpis.checks} format={num} />
            <Kpi label="Ortalama adisyon" k={d.kpis.avgCheck} format={moneyShort} />
            <Kpi label="Misafir" k={d.kpis.guests} format={num} />
            <Kpi label="Kişi başı harcama" k={d.kpis.perGuest} format={moneyShort} />
            <Kpi label="Ort. masada kalış" k={d.kpis.avgStayMinutes} format={(v) => `${num(v)} dk`} goodWhenUp={false} />
          </View>

          <Section title={d.trendUnit === 'HOUR' ? 'Saatlik ciro' : 'Günlük ciro'}>
            {d.trend.every((t) => !n(t.revenue) && !n(t.previousRevenue)) ? <Empty title="Bu dönemde satış yok" /> : (
              <Columns
                data={(d.trendUnit === 'HOUR' ? d.trend.filter((t, i) => i >= 8 || n(t.revenue) > 0) : d.trend).map((t) => ({
                  label: d.trendUnit === 'HOUR' ? t.key.slice(0, 2) : fmtDay(t.key),
                  tipTitle: d.trendUnit === 'HOUR' ? t.key : fmtDay(t.key),
                  value: n(t.revenue),
                  compare: d.trendUnit === 'HOUR' ? n(t.previousRevenue) : undefined,
                  tip: `${t.checks} adisyon`,
                }))}
                format={moneyShort} valueLabel={fmtDay(d.from)} compareLabel="önceki gün"
              />
            )}
          </Section>

          <Section title="Yoğun saatler">
            {d.hourly.every((h) => !h.checks) ? <Empty title="Bu dönemde adisyon yok" /> : (
              <Columns data={d.hourly.filter((h) => h.hour >= 8 || h.checks > 0).map((h) => ({
                label: String(h.hour).padStart(2, '0'), tipTitle: `${String(h.hour).padStart(2, '0')}:00`, value: h.checks, tip: moneyShort(h.revenue),
              }))} format={(v) => `${num(v)} adisyon`} />
            )}
          </Section>

          <Section title="Kategori dağılımı">
            <Bars rows={d.categories.map((c) => ({ label: c.category, value: n(c.revenue), share: c.share }))} format={moneyShort} />
          </Section>
          <Section title="Ödeme türleri">
            <Bars rows={d.payments.map((x) => ({ label: PAY_LABEL[x.method] || x.method, value: n(x.amount), share: x.share }))} format={moneyShort} />
          </Section>

          <Section title="En çok satan ürünler">
            {!d.products.length ? <Empty title="Bu dönemde satış yok" /> : d.products.slice(0, 6).map((x, i) => (
              <View key={x.productName} style={[st.row, i > 0 && st.rowBorder]}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={st.rowTitle} numberOfLines={1}>{x.productName}</Text>
                  <Text style={st.rowSub}>{num(x.quantity)} adet · kâr {moneyShort(x.profit)}</Text>
                </View>
                <Text style={st.rowValue}>{moneyShort(x.revenue)}</Text>
              </View>
            ))}
          </Section>

          <Section title="Personel performansı">
            {!d.staff.length ? <Empty title="Bu dönemde tahsilat yok" /> : d.staff.map((x, i) => (
              <View key={x.name} style={[st.row, i > 0 && st.rowBorder]}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={st.rowTitle} numberOfLines={1}>{x.name}</Text>
                  <Text style={st.rowSub}>{x.checks} adisyon · ort. {moneyShort(x.avgCheck)}</Text>
                </View>
                <Text style={st.rowValue}>{moneyShort(x.revenue)}</Text>
              </View>
            ))}
          </Section>

          <Section title="Kayıp önleme" right={<Badge label={`Cironun ${pctText(d.lossPrevention.lossPercentOfRevenue)}'i`} tone={n(d.lossPrevention.lossPercentOfRevenue) >= 5 ? 'danger' : n(d.lossPrevention.lossPercentOfRevenue) >= 2 ? 'warning' : 'success'} />}>
            <View style={st.kpiGrid}>
              <Kpi label="İndirim" k={d.lossPrevention.discounts} format={moneyShort} goodWhenUp={false} />
              <Kpi label="İkram" k={d.lossPrevention.comps} format={moneyShort} goodWhenUp={false} />
              <Kpi label="İptal edilen kalem" k={d.lossPrevention.cancelledItems} format={num} goodWhenUp={false} />
              <Kpi label="İptal edilen adisyon" k={d.lossPrevention.cancelledChecks} format={num} goodWhenUp={false} />
            </View>
            <Text style={st.rowSub}>Toplam kayıp {money(d.lossPrevention.lossTotal)} · her iptal, ikram ve indirim gerekçeli onaydan geçer.</Text>
          </Section>
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  presets: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 4 },
  liveBox: { backgroundColor: THEME.colors.primary || '#0a1f11', borderRadius: 14, padding: 12, marginBottom: 12 },
  liveTitle: { color: '#6ee7b7', fontWeight: '800', fontSize: 12.5, marginBottom: 8 },
  liveGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  live: { width: '48%', flexGrow: 1, backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', borderRadius: 10, padding: 10 },
  liveDanger: { borderColor: '#f87171', backgroundColor: 'rgba(248,113,113,0.18)' },
  liveWarn: { borderColor: '#fbbf24', backgroundColor: 'rgba(251,191,36,0.14)' },
  liveValue: { color: '#fff', fontWeight: '900', fontSize: 18 },
  liveLabel: { color: 'rgba(255,255,255,0.88)', fontSize: 12, marginTop: 2 },
  liveSub: { color: 'rgba(255,255,255,0.6)', fontSize: 11, marginTop: 2 },
  periodRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  periodTitle: { fontWeight: '900', fontSize: 15, color: THEME.colors.textPrimary },
  periodSub: { fontSize: 11.5, color: THEME.colors.textMuted, marginTop: 2 },
  pdfBtn: { borderWidth: 1, borderColor: THEME.colors.border, backgroundColor: '#fff', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  pdfText: { fontWeight: '800', fontSize: 12.5, color: THEME.colors.textPrimary },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  kpi: { width: '48%', flexGrow: 1, backgroundColor: '#fff', borderWidth: 1, borderColor: THEME.colors.border, borderRadius: 12, padding: 11 },
  kpiLabel: { fontSize: 11.5, color: THEME.colors.textSecondary },
  kpiValue: { fontSize: 18, fontWeight: '900', color: THEME.colors.textPrimary, marginVertical: 3 },
  kpiPrev: { fontSize: 10.5, color: THEME.colors.textMuted, marginTop: 3 },
  delta: { alignSelf: 'flex-start', fontSize: 11, fontWeight: '800', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1, overflow: 'hidden' },
  good: { color: '#047857', backgroundColor: '#dcfce7' },
  bad: { color: '#b91c1c', backgroundColor: '#fee2e2' },
  flat: { color: '#475569', backgroundColor: '#f1f5f9' },
  chartHead: { minHeight: 18, marginBottom: 4 },
  chartInfo: { fontSize: 12, fontWeight: '700', color: THEME.colors.textPrimary },
  legend: { flexDirection: 'row', alignItems: 'center', marginBottom: 6, gap: 6 },
  key: { width: 10, height: 10, borderRadius: 3 },
  keyLine: { width: 14, height: 2, borderRadius: 2, backgroundColor: COMPARE, marginLeft: 8 },
  legendText: { fontSize: 11, color: THEME.colors.textMuted },
  plot: { flexDirection: 'row', alignItems: 'flex-end', height: 150, borderBottomWidth: 1, borderBottomColor: '#cbd5e1' },
  col: { flex: 1, height: '100%', alignItems: 'center' },
  colArea: { flex: 1, width: '100%', justifyContent: 'flex-end', alignItems: 'center' },
  bar: { width: '62%', maxWidth: 18, backgroundColor: CHART, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  compareMark: { position: 'absolute', width: '80%', height: 2, borderRadius: 2, backgroundColor: COMPARE, zIndex: 2 },
  colLabel: { fontSize: 9.5, color: THEME.colors.textMuted, marginTop: 3, height: 14 },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  barLabel: { fontWeight: '700', fontSize: 13, flex: 1, marginRight: 8, color: THEME.colors.textPrimary },
  barValue: { fontSize: 12.5, color: THEME.colors.textSecondary },
  track: { height: 8, backgroundColor: '#e8eeea', borderRadius: 4, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: CHART, borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9 },
  rowBorder: { borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  rowTitle: { fontWeight: '800', fontSize: 13.5, color: THEME.colors.textPrimary },
  rowSub: { fontSize: 11.5, color: THEME.colors.textMuted, marginTop: 2 },
  rowValue: { fontWeight: '900', fontSize: 13.5, color: THEME.colors.textPrimary },
});
