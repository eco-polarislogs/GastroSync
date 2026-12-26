import React, { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import * as XLSX from 'xlsx'
import {
  FiArrowUpRight, FiArrowDownRight, FiMinus, FiDownload, FiPrinter, FiUsers, FiClock, FiAlertTriangle,
  FiCheckCircle, FiPackage, FiShield, FiActivity, FiGrid, FiRefreshCw,
} from 'react-icons/fi'
import { Card, Button, Badge, DataTable, EmptyState, ErrorState, Loading } from '../../components/ui'
import { ColumnChart, BarList } from '../../components/charts'
import { analyticsApi } from '../../api'
import { money, pct, num, toNumber, todayIso, SALES_PAYMENT, formatDateTime } from '../../utils/format'
import { notifyError } from '../../utils/notify'

const PAY_LABEL = { ...SALES_PAYMENT, CREDIT_CARD: 'Kredi kartı', MEAL_CARD: 'Yemek kartı', CASH: 'Nakit', MIXED: 'Karışık', OTHER: 'Diğer' }
const iso = (d) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
  return z.toISOString().slice(0, 10)
}
const shift = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return iso(d) }

const PRESETS = [
  { id: 'today', label: 'Bugün', range: () => [todayIso(), todayIso()] },
  { id: 'yesterday', label: 'Dün', range: () => [shift(-1), shift(-1)] },
  { id: '7d', label: 'Son 7 gün', range: () => [shift(-6), todayIso()] },
  { id: '30d', label: 'Son 30 gün', range: () => [shift(-29), todayIso()] },
  { id: 'month', label: 'Bu ay', range: () => [`${todayIso().slice(0, 8)}01`, todayIso()] },
]

const fmtDay = (s) => { const [, m, d] = s.split('-'); return `${d}.${m}` }

/** Önceki döneme göre değişim rozeti: yön oku + işaretli yüzde; renk = yön × iyi/kötü */
function Delta({ change, goodWhenUp = true }) {
  if (change == null) return <span className="gs-delta gs-delta--flat"><FiMinus /> önceki dönem yok</span>
  const c = toNumber(change)
  if (Math.abs(c) < 0.05) return <span className="gs-delta gs-delta--flat"><FiMinus /> değişmedi</span>
  const up = c > 0
  const good = up === goodWhenUp
  const Icon = up ? FiArrowUpRight : FiArrowDownRight
  return <span className={`gs-delta ${good ? 'gs-delta--good' : 'gs-delta--bad'}`}><Icon /> {up ? '+' : '−'}%{Math.abs(c).toFixed(1)}</span>
}

function Kpi({ label, k, format, goodWhenUp = true, hint }) {
  if (!k) return null
  return (
    <div className="gs-kpi">
      <span className="gs-kpi-label">{label}</span>
      <strong className="gs-kpi-value">{format(k.value)}</strong>
      <div className="gs-kpi-foot">
        <Delta change={k.changePercent} goodWhenUp={goodWhenUp} />
        <span className="gs-muted">önceki: {format(k.previous)}</span>
      </div>
      {hint && <span className="gs-kpi-hint">{hint}</span>}
    </div>
  )
}

function LiveTile({ icon: Icon, label, value, sub, tone = 'neutral', onClick }) {
  return (
    <button type="button" className={`gs-live-tile gs-live-tile--${tone}`} onClick={onClick} disabled={!onClick}>
      <Icon className="gs-live-icon" aria-hidden />
      <span className="gs-live-value">{value}</span>
      <span className="gs-live-label">{label}</span>
      {sub && <span className="gs-live-sub">{sub}</span>}
    </button>
  )
}

/** Panonun tüm tablolarını tek Excel dosyasında (sekme sekme) dışa aktarır */
function exportWorkbook(d) {
  const k = d.kpis
  const wb = XLSX.utils.book_new()
  const sheet = (rows, name) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Bilgi: 'Veri yok' }]), name)
  const kpiRow = (label, x) => ({ Gösterge: label, 'Bu dönem': toNumber(x.value), 'Önceki dönem': toNumber(x.previous), 'Değişim %': x.changePercent == null ? '' : toNumber(x.changePercent) })
  sheet([
    kpiRow('Ciro (KDV dahil)', k.revenue), kpiRow('Net satış', k.netRevenue), kpiRow('Brüt kâr', k.grossProfit),
    kpiRow('Food cost %', k.foodCostPercent), kpiRow('Adisyon', k.checks), kpiRow('Misafir', k.guests),
    kpiRow('Ortalama adisyon', k.avgCheck), kpiRow('Kişi başı harcama', k.perGuest), kpiRow('Ortalama masada kalış (dk)', k.avgStayMinutes),
    kpiRow('Satılan ürün adedi', k.itemsSold),
  ], 'Özet')
  sheet(d.trend.map((t) => ({ [d.trendUnit === 'HOUR' ? 'Saat' : 'Gün']: t.key, Ciro: toNumber(t.revenue), Adisyon: t.checks })), 'Trend')
  sheet(d.categories.map((c) => ({ Kategori: c.category, Adet: c.quantity, Ciro: toNumber(c.revenue), 'Pay %': toNumber(c.share) })), 'Kategoriler')
  sheet(d.products.map((p) => ({ Ürün: p.productName, Kategori: p.category, Adet: p.quantity, Ciro: toNumber(p.revenue), SMM: toNumber(p.cost), 'Brüt kâr': toNumber(p.profit) })), 'Ürünler')
  sheet(d.staff.map((s) => ({ Personel: s.name, Adisyon: s.checks, Ciro: toNumber(s.revenue), 'Ort. adisyon': toNumber(s.avgCheck), İndirim: toNumber(s.discounts) })), 'Personel')
  sheet(d.payments.map((p) => ({ 'Ödeme türü': PAY_LABEL[p.method] || p.method, Tutar: toNumber(p.amount), 'Pay %': toNumber(p.share) })), 'Ödemeler')
  sheet(d.tables.map((t) => ({ Masa: t.tableNumber, Adisyon: t.checks, Ciro: toNumber(t.revenue), 'Ort. kalış (dk)': toNumber(t.avgStayMinutes) })), 'Masalar')
  const l = d.lossPrevention
  sheet([
    { Kalem: 'İndirim', Tutar: toNumber(l.discounts.value) }, { Kalem: 'İkram', Tutar: toNumber(l.comps.value) },
    { Kalem: 'İptal edilen kalem tutarı', Tutar: toNumber(l.cancelledItemsAmount) }, { Kalem: 'İptal edilen kalem adedi', Tutar: toNumber(l.cancelledItems.value) },
    { Kalem: 'İptal edilen adisyon', Tutar: toNumber(l.cancelledChecks.value) }, { Kalem: 'Satış iptali', Tutar: toNumber(l.voidedSales.value) },
    { Kalem: 'Toplam kayıp', Tutar: toNumber(l.lossTotal) },
  ], 'Kayıp önleme')
  XLSX.writeFile(wb, `GastroSync_Yonetim_Raporu_${d.from}_${d.to}.xlsx`)
}

/**
 * Yönetim panosu — komuta merkezi. Sektördeki yönetim panellerinin standart düzeni:
 * dönem seçici + önceki döneme göre karşılaştırma, canlı operasyon şeridi, temel göstergeler,
 * trend ve yoğun saatler, kategori/ödeme kırılımı, ürün ve personel performansı, kayıp önleme, rapor dışa aktarma.
 */
export default function CommandCenter() {
  const navigate = useNavigate()
  const [preset, setPreset] = useState('today')
  const [custom, setCustom] = useState({ from: shift(-6), to: todayIso() })
  const [from, to] = preset === 'custom' ? [custom.from, custom.to] : PRESETS.find((p) => p.id === preset).range()
  const q = useQuery({
    queryKey: ['dashboard', from, to],
    queryFn: () => analyticsApi.dashboard(from, to),
    refetchInterval: 60_000,
    placeholderData: (prev) => prev,
  })
  const d = q.data

  const trend = useMemo(() => (d?.trend || []).map((t) => ({
    label: d.trendUnit === 'HOUR' ? t.key.slice(0, 2) : fmtDay(t.key),
    tipTitle: d.trendUnit === 'HOUR' ? t.key : fmtDay(t.key),
    value: toNumber(t.revenue),
    compare: d.trendUnit === 'HOUR' ? toNumber(t.previousRevenue) : undefined,
    tip: `${t.checks} adisyon`,
  })), [d])
  const hourly = useMemo(() => (d?.hourly || []).filter((h) => h.hour >= 8 || h.checks > 0).map((h) => ({
    label: String(h.hour).padStart(2, '0'), tipTitle: `${String(h.hour).padStart(2, '0')}:00 – ${String(h.hour + 1).padStart(2, '0')}:00`,
    value: h.checks, tip: money(h.revenue),
  })), [d])
  const peakHour = useMemo(() => (d?.hourly || []).reduce((b, h) => (h.checks > (b?.checks || 0) ? h : b), null), [d])

  if (q.isLoading) return <Card><Loading /></Card>
  if (q.isError) return <ErrorState message={q.error?.message} onRetry={q.refetch} />

  const k = d.kpis
  const live = d.live
  const loss = d.lossPrevention
  const periodText = d.days === 1 ? fmtDay(d.from) : `${fmtDay(d.from)} – ${fmtDay(d.to)}`
  const prevText = d.days === 1 ? fmtDay(d.previousFrom) : `${fmtDay(d.previousFrom)} – ${fmtDay(d.previousTo)}`

  return (
    <div className="gs-cc">
      <div className="gs-cc-toolbar">
        <div className="gs-cc-presets" role="group" aria-label="Dönem">
          {PRESETS.map((p) => (
            <Button key={p.id} size="sm" variant={preset === p.id ? 'primary' : 'secondary'} onClick={() => setPreset(p.id)}>{p.label}</Button>
          ))}
          <Button size="sm" variant={preset === 'custom' ? 'primary' : 'secondary'} onClick={() => setPreset('custom')}>Özel</Button>
          {preset === 'custom' && (
            <span className="gs-cc-range">
              <input className="gs-input" type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} aria-label="Başlangıç" />
              <span className="gs-muted">–</span>
              <input className="gs-input" type="date" value={custom.to} min={custom.from} max={todayIso()} onChange={(e) => setCustom({ ...custom, to: e.target.value })} aria-label="Bitiş" />
            </span>
          )}
        </div>
        <div className="gs-cc-actions">
          <span className="gs-muted gs-cc-stamp">{q.isFetching ? 'Güncelleniyor…' : `Güncellendi ${formatDateTime(d.generatedAt)}`}</span>
          <Button size="sm" variant="ghost" title="Yenile" onClick={() => q.refetch()}><FiRefreshCw /></Button>
          <Button size="sm" variant="secondary" onClick={() => { try { exportWorkbook(d) } catch (e) { notifyError(e.message, 'Rapor') } }}><FiDownload /> Excel rapor</Button>
          <Button size="sm" variant="secondary" onClick={() => window.print()}><FiPrinter /> Yazdır / PDF</Button>
        </div>
      </div>

      <div className="gs-print-only gs-cc-print-head">
        <strong>GastroSync · Yönetim Raporu</strong> · {periodText} (karşılaştırma: {prevText})
      </div>

      <section className="gs-live" aria-label="Canlı operasyon">
        <div className="gs-live-title"><span className="gs-live-dot" /> Şu an</div>
        <div className="gs-live-grid">
          <LiveTile icon={FiGrid} label="Masa doluluğu" value={`%${live.occupancyPercent}`} sub={`${live.openChecks}/${live.activeTables} masa`} onClick={() => navigate('/pos')} />
          <LiveTile icon={FiUsers} label="Oturan misafir" value={num(live.guestsSeated)} sub={`Açık hesap ${money(live.openAmount)}`} onClick={() => navigate('/pos')} />
          <LiveTile icon={FiActivity} label="Mutfak kuyruğu" value={num(live.kitchenQueue)} sub={`${live.readyToServe} servis bekliyor`} onClick={() => navigate('/kitchen')} />
          <LiveTile icon={FiClock} label="Geciken kalem" value={num(live.lateItems)} sub="15 dk üzeri" tone={live.lateItems ? 'danger' : 'good'} onClick={() => navigate('/kitchen')} />
          <LiveTile icon={FiShield} label="Onay bekleyen" value={num(live.pendingApprovals)} sub="iptal · ikram · indirim" tone={live.pendingApprovals ? 'warning' : 'good'} onClick={() => navigate('/approvals')} />
          <LiveTile icon={FiPackage} label="Kritik stok" value={num(live.criticalStock)} sub="minimumda / altında" tone={live.criticalStock ? 'warning' : 'good'} onClick={() => navigate('/inventory')} />
        </div>
      </section>

      <div className="gs-cc-period">
        <h3>{preset === 'custom' ? periodText : `${PRESETS.find((p) => p.id === preset).label} (${periodText})`} performansı</h3>
        <span className="gs-muted">Karşılaştırma: önceki eşit dönem ({prevText})</span>
      </div>
      <div className="gs-kpi-grid">
        <Kpi label="Ciro (KDV dahil)" k={k.revenue} format={money} />
        <Kpi label="Brüt kâr" k={k.grossProfit} format={money} hint="Net satış − satılan malın maliyeti" />
        <Kpi label="Food cost" k={k.foodCostPercent} format={pct} goodWhenUp={false} hint="Hedef %28–32" />
        <Kpi label="Adisyon" k={k.checks} format={num} />
        <Kpi label="Ortalama adisyon" k={k.avgCheck} format={money} />
        <Kpi label="Misafir" k={k.guests} format={num} />
        <Kpi label="Kişi başı harcama" k={k.perGuest} format={money} />
        <Kpi label="Ort. masada kalış" k={k.avgStayMinutes} format={(v) => `${num(v)} dk`} goodWhenUp={false} hint="Kısa süre = daha hızlı masa devri" />
      </div>

      <div className="gs-grid-2 gs-cc-charts">
        <Card title={d.trendUnit === 'HOUR' ? 'Saatlik ciro' : 'Günlük ciro'} extra={<span className="gs-muted">KDV dahil</span>}>
          {trend.every((t) => !t.value && !t.compare) ? <EmptyState title="Bu dönemde satış yok" /> : (
            <ColumnChart data={trend} format={money} valueLabel={fmtDay(d.from)} compareLabel={`Önceki gün (${fmtDay(d.previousFrom)})`} />
          )}
        </Card>
        <Card title="Yoğun saatler" extra={peakHour?.checks ? <Badge tone="info">En yoğun {String(peakHour.hour).padStart(2, '0')}:00</Badge> : null}>
          {hourly.every((h) => !h.value) ? <EmptyState title="Bu dönemde adisyon yok" /> : (
            <ColumnChart data={hourly} format={(v) => `${num(v)} adisyon`} valueLabel="Kapanan adisyon" labelEvery={2} />
          )}
          <p className="gs-muted gs-cc-note">Personel vardiyası ve hazırlık planı için: adisyonların kapandığı saate göre dağılım.</p>
        </Card>
      </div>

      <div className="gs-grid-2">
        <Card title="Kategori dağılımı">
          <BarList rows={d.categories.map((c) => ({ label: c.category, value: toNumber(c.revenue), share: c.share, sub: `${num(c.quantity)} adet` }))} format={money} empty="Bu dönemde satış yok" />
        </Card>
        <Card title="Ödeme türleri">
          <BarList rows={d.payments.map((p) => ({ label: PAY_LABEL[p.method] || p.method, value: toNumber(p.amount), share: p.share }))} format={money} empty="Bu dönemde tahsilat yok" />
        </Card>
      </div>

      <div className="gs-grid-2">
        <Card title="En çok satan ürünler" extra={<Button size="sm" variant="ghost" onClick={() => navigate('/pricing')}>Menü analizi <FiArrowUpRight /></Button>}>
          {!d.products.length ? <EmptyState title="Bu dönemde satış yok" /> : (
            <DataTable
              rowKey="productName"
              rows={d.products}
              columns={[
                { key: 'productName', title: 'Ürün', render: (p) => <div><div className="gs-cell-title">{p.productName}</div><div className="gs-cell-sub">{p.category}</div></div> },
                { key: 'quantity', title: 'Adet', align: 'right', render: (p) => num(p.quantity) },
                { key: 'revenue', title: 'Ciro', align: 'right', render: (p) => money(p.revenue) },
                {
                  key: 'profit', title: 'Brüt kâr', align: 'right',
                  render: (p) => {
                    const net = toNumber(p.revenue)
                    const m = net > 0 ? (toNumber(p.profit) / net) * 100 : 0
                    return <span>{money(p.profit)} <span className="gs-cell-sub">%{m.toFixed(0)}</span></span>
                  },
                },
              ]}
            />
          )}
        </Card>
        <Card title="Personel performansı">
          {!d.staff.length ? <EmptyState title="Bu dönemde tahsilat yok" /> : (
            <DataTable
              rowKey="name"
              rows={d.staff}
              columns={[
                { key: 'name', title: 'Personel', render: (s) => <span className="gs-cell-title">{s.name}</span> },
                { key: 'checks', title: 'Adisyon', align: 'right' },
                { key: 'revenue', title: 'Ciro', align: 'right', render: (s) => money(s.revenue) },
                { key: 'avgCheck', title: 'Ort. adisyon', align: 'right', render: (s) => money(s.avgCheck) },
                { key: 'discounts', title: 'İndirim', align: 'right', render: (s) => (toNumber(s.discounts) > 0 ? money(s.discounts) : '—') },
              ]}
            />
          )}
        </Card>
      </div>

      <div className="gs-grid-2">
        <Card title="Kayıp önleme" extra={<Badge tone={toNumber(loss.lossPercentOfRevenue) >= 5 ? 'danger' : toNumber(loss.lossPercentOfRevenue) >= 2 ? 'warning' : 'success'}>
          {toNumber(loss.lossPercentOfRevenue) >= 2 ? <FiAlertTriangle /> : <FiCheckCircle />} Cironun %{toNumber(loss.lossPercentOfRevenue).toFixed(1)}'i
        </Badge>}>
          <div className="gs-loss-grid">
            <Kpi label="İndirim" k={loss.discounts} format={money} goodWhenUp={false} />
            <Kpi label="İkram" k={loss.comps} format={money} goodWhenUp={false} />
            <Kpi label="İptal edilen kalem" k={loss.cancelledItems} format={num} goodWhenUp={false} hint={`Tutar ${money(loss.cancelledItemsAmount)}`} />
            <Kpi label="İptal edilen adisyon" k={loss.cancelledChecks} format={num} goodWhenUp={false} />
          </div>
          <p className="gs-muted gs-cc-note">Toplam kayıp {money(loss.lossTotal)}. Her iptal, ikram ve indirim gerekçeli onaydan geçer; ayrıntı Denetim izinde.</p>
        </Card>
        <Card title="Masa performansı">
          {!d.tables.length ? <EmptyState title="Bu dönemde kapanan masa yok" /> : (
            <DataTable
              rowKey="tableNumber"
              rows={d.tables}
              columns={[
                { key: 'tableNumber', title: 'Masa', render: (t) => <span className="gs-cell-title">Masa {t.tableNumber}</span> },
                { key: 'checks', title: 'Devir', align: 'right' },
                { key: 'revenue', title: 'Ciro', align: 'right', render: (t) => money(t.revenue) },
                { key: 'avgStayMinutes', title: 'Ort. kalış', align: 'right', render: (t) => `${num(t.avgStayMinutes)} dk` },
              ]}
            />
          )}
        </Card>
      </div>
    </div>
  )
}
