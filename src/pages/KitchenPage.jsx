import React, { useMemo, useState } from 'react'
import { FiPlay, FiCheck, FiClock, FiUsers } from 'react-icons/fi'
import { useAuthStore, hasPermission } from '../store'
import { Card, Button, Loading, ErrorState, Notice, Badge, EmptyState } from '../components/ui'
import { usePosLiveUpdates, useKitchenBoard, useItemStatus, useCheckKitchenStatus } from '../hooks/usePosQuery'

const LATE_MINUTES = 15

/** Bir masanın fişindeki en geride kalan kalem, fişin aşamasını belirler */
const STAGES = {
  ORDERED: { title: 'Yeni sipariş', tone: 'warning', next: 'PREPARING', action: 'Masayı hazırlamaya başla', icon: FiPlay },
  PREPARING: { title: 'Hazırlanıyor', tone: 'info', next: 'READY', action: 'Masanın tümü hazır', icon: FiCheck },
  READY: { title: 'Servis bekliyor', tone: 'success', next: null },
}
const ITEM_NEXT = { ORDERED: 'PREPARING', PREPARING: 'READY' }
const ITEM_LABEL = { ORDERED: 'Yeni', PREPARING: 'Hazırlanıyor', READY: 'Hazır' }
const ITEM_TONE = { ORDERED: 'warning', PREPARING: 'info', READY: 'success' }

const stageOf = (items) => {
  if (items.some((i) => i.status === 'ORDERED')) return 'ORDERED'
  if (items.some((i) => i.status === 'PREPARING')) return 'PREPARING'
  return 'READY'
}

/** Kalemleri adisyona (masaya) göre tek fişte toplar; en uzun bekleyen masa önce gelir */
export function groupByTable(items) {
  const map = new Map()
  for (const i of items) {
    if (!map.has(i.checkId)) {
      map.set(i.checkId, { checkId: i.checkId, checkNo: i.checkNo, tableNumber: i.tableNumber, items: [], waitMinutes: 0 })
    }
    const t = map.get(i.checkId)
    t.items.push(i)
    t.waitMinutes = Math.max(t.waitMinutes, i.waitMinutes || 0)
  }
  return [...map.values()]
    .map((t) => ({
      ...t,
      stage: stageOf(t.items),
      // Aynı masada önce yemekler, sonra içecekler; aynı ürün tek satırda kalır
      items: [...t.items].sort((a, b) => Number(a.bar) - Number(b.bar) || String(a.addedAt).localeCompare(String(b.addedAt))),
      portions: t.items.reduce((s, i) => s + (Number(i.quantity) || 0), 0),
    }))
    .sort((a, b) => b.waitMinutes - a.waitMinutes)
}

/**
 * Mutfak ekranı. Kasiyerin girdiği siparişler masa bazlı tek fiş olarak düşer: aynı masanın tüm istekleri
 * bir kutuda görünür ve birlikte hazırlanıp birlikte servise çıkar (KDS "masa fişi" düzeni).
 * Şef tek dokunuşla masanın tamamını ilerletir; gerekirse tek kalemi ayrıca ilerletebilir. Müdür yalnızca izler.
 */
export default function KitchenPage() {
  const user = useAuthStore((s) => s.user)
  const canOperate = hasPermission(user, 'KITCHEN_OPERATE')
  const [station, setStation] = useState('all')
  const [stage, setStage] = useState('all')
  const { data, isLoading, error, refetch } = useKitchenBoard()
  const itemM = useItemStatus()
  const tableM = useCheckKitchenStatus()
  usePosLiveUpdates()

  const tickets = useMemo(
    () => groupByTable((data || []).filter((i) => station === 'all' || (station === 'bar' ? i.bar : !i.bar))),
    [data, station],
  )

  if (isLoading) return <Loading />
  if (error) return <ErrorState message={error.message} onRetry={refetch} />

  const count = (s) => tickets.filter((t) => t.stage === s).length
  const visible = tickets.filter((t) => stage === 'all' || t.stage === stage)
  const busyCheck = tableM.isPending ? tableM.variables?.checkId : null

  return (
    <div className="gs-page animate-fade-in">
      {!canOperate && <Notice tone="info">Mutfak ekranını izliyorsunuz; hazırlama durumunu Mutfak Şefi günceller.</Notice>}
      <div className="gs-filterbar">
        {[['all', 'Tümü'], ['kitchen', 'Mutfak'], ['bar', 'Bar / İçecek']].map(([id, label]) => (
          <Button key={id} size="sm" variant={station === id ? 'primary' : 'secondary'} onClick={() => setStation(id)}>{label}</Button>
        ))}
        <span className="gs-muted">{tickets.length} masa · canlı</span>
      </div>
      <div className="gs-filterbar">
        {[['all', `Tüm masalar · ${tickets.length}`], ...Object.entries(STAGES).map(([k, v]) => [k, `${v.title} · ${count(k)}`])].map(([id, label]) => (
          <Button key={id} size="sm" variant={stage === id ? 'primary' : 'ghost'} onClick={() => setStage(id)}>{label}</Button>
        ))}
      </div>

      {visible.length === 0 && <Card><EmptyState title="Bekleyen masa yok" description="Yeni sipariş geldiğinde masa fişi burada belirir." /></Card>}

      <div className="kds-tables">
        {visible.map((t) => {
          const st = STAGES[t.stage]
          const late = t.waitMinutes >= LATE_MINUTES && t.stage !== 'READY'
          const Icon = st.icon
          const fresh = t.stage !== 'ORDERED' && t.items.some((i) => i.status === 'ORDERED')
          return (
            <article key={t.checkId} className={`kds-table kds-table--${t.stage.toLowerCase()} ${late ? 'kds-table--late' : ''}`}>
              <header className="kds-table-head">
                <div>
                  <strong className="kds-table-no">Masa {t.tableNumber}</strong>
                  <div className="gs-cell-sub">{t.checkNo}</div>
                </div>
                <div className="kds-table-meta">
                  <Badge tone={st.tone}>{st.title}</Badge>
                  <span className={late ? 'kds-late' : 'gs-muted'}><FiClock /> {t.waitMinutes} dk{late ? ' · gecikti' : ''}</span>
                </div>
              </header>
              <div className="gs-cell-sub"><FiUsers /> {t.items.length} kalem · {t.portions} porsiyon{fresh ? ' · yeni eklenen var' : ''}</div>
              <ul className="kds-table-items">
                {t.items.map((i) => (
                  <li key={i.id} className={`kds-item kds-item--${i.status.toLowerCase()}`}>
                    <span className="kds-qty">{i.quantity}×</span>
                    <span className="kds-name">
                      {i.productName}
                      {i.bar && <span className="gs-muted"> · içecek</span>}
                      {i.note && <span className="kds-note">Not: {i.note}</span>}
                    </span>
                    {canOperate && ITEM_NEXT[i.status] ? (
                      <button type="button" className="kds-item-btn" title="Yalnızca bu kalemi ilerlet"
                        disabled={itemM.isPending} onClick={() => itemM.mutate({ itemId: i.id, status: ITEM_NEXT[i.status] })}>
                        <Badge tone={ITEM_TONE[i.status]}>{ITEM_LABEL[i.status]}</Badge>
                      </button>
                    ) : <Badge tone={ITEM_TONE[i.status]}>{ITEM_LABEL[i.status]}</Badge>}
                  </li>
                ))}
              </ul>
              {canOperate && st.next && (
                <Button loading={busyCheck === t.checkId}
                  onClick={() => tableM.mutate({ checkId: t.checkId, status: st.next, itemIds: t.items.map((i) => i.id) })}>
                  <Icon /> {st.action}
                </Button>
              )}
              {t.stage === 'READY' && <div className="gs-cell-sub">Masanın tamamı hazır — kasiyer birlikte servis eder.</div>}
            </article>
          )
        })}
      </div>
      <Card>
        <p className="gs-muted" style={{ margin: 0 }}>
          Aynı masanın siparişi tek fişte toplanır ve birlikte servise çıkar. {LATE_MINUTES} dakikayı aşan masalar kırmızı işaretlenir.
          Kalem rozetine dokunarak tek kalemi ayrıca ilerletebilirsiniz. İptal kararı İşletme Müdürüne aittir.
        </p>
      </Card>
    </div>
  )
}
