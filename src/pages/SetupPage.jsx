import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FiDownload, FiUpload, FiCheckCircle, FiCircle, FiAlertTriangle, FiArrowRight, FiGrid, FiRefreshCw } from 'react-icons/fi'
import { Card, Stat, StatGrid, Tabs, DataTable, Badge, Button, Field, Notice, Loading, ErrorState, EmptyState } from '../components/ui'
import { setupApi } from '../api'
import { downloadTemplate, parseWorkbook } from '../utils/setupExcel'
import { notifySuccess, notifyError } from '../utils/notify'
import { isBlank, isPhone, isTaxId, missingText } from '../utils/validation'

const STEP_LINKS = { profile: '#profile',  tables: '/pos', inventory: '/inventory', recipes: '/recipes', prices: '/pricing', users: '/users' }
const SHEET_TABS = [
  { id: 'items', label: 'Stok' },
  { id: 'recipes', label: 'Reçeteler' },
  { id: 'tables', label: 'Masalar' },
]
const STATUS = {
  CREATE: { tone: 'success', label: 'Eklenecek' },
  SKIP: { tone: 'neutral', label: 'Atlanacak' },
  ERROR: { tone: 'danger', label: 'Hatalı' },
}

const PROFILE_FIELDS = [
  { key: 'restaurantName', label: 'Restoran adı', required: true, max: 80, hint: 'Ekranlarda ve fiş başlığında görünür' },
  { key: 'companyTitle', label: 'Ticari ünvan', required: true, max: 200, hint: 'Vergi levhasındaki tam ünvan (fiş ve e-Arşiv için zorunlu)' },
  { key: 'taxId', label: 'VKN / TCKN', required: true, max: 14, hint: 'Şirket: 10 haneli VKN · şahıs işletmesi: 11 haneli TCKN', valid: isTaxId, invalid: 'VKN 10, TCKN 11 haneli olmalı' },
  { key: 'taxOffice', label: 'Vergi dairesi', required: true, max: 80 },
  { key: 'address', label: 'Adres', required: true, max: 250 },
  { key: 'city', label: 'Şehir', required: true, max: 60 },
  { key: 'phone', label: 'Telefon', required: true, max: 30, hint: 'Ör. 0212 555 12 34', valid: isPhone, invalid: 'Geçerli bir telefon numarası girin (10-13 hane)' },
  { key: 'receiptFooter', label: 'Fiş alt notu', max: 120, hint: 'Ör. "Afiyet olsun!"' },
]

/** İşletme bilgileri: her kurulum tek bir restorandır; bilgileri işletme sahibi (Yönetici) girer */
function BusinessProfileCard({ onSaved }) {
  const queryClient = useQueryClient()
  const profile = useQuery({ queryKey: ['business-profile'], queryFn: setupApi.profile })
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (profile.data && form == null) {
      setForm(Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, profile.data[f.key] || ''])))
    }
  }, [profile.data, form])
  if (profile.isLoading || !form) return <Card title="İşletme bilgileri"><Loading /></Card>
  if (profile.isError) return <Card title="İşletme bilgileri"><ErrorState message={profile.error?.message} onRetry={profile.refetch} /></Card>
  const p = profile.data
  const fieldError = (f) => {
    if (!f.required && isBlank(form[f.key])) return null
    if (f.required && isBlank(form[f.key])) return `${f.label} zorunludur`
    if (f.valid && !f.valid(form[f.key])) return f.invalid
    return null
  }
  const missing = PROFILE_FIELDS.filter((f) => fieldError(f)).map((f) => f.label)
  const save = async () => {
    setSaving(true)
    try {
      await setupApi.saveProfile(form)
      notifySuccess('İşletme bilgileri kaydedildi', 'Kurulum')
      queryClient.invalidateQueries({ queryKey: ['business-profile'] })
      onSaved?.()
    } catch (err) {
      notifyError(err.message, 'Kaydedilemedi')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div id="profile">
      <Card
        title="İşletme bilgileri"
        extra={p.saved ? <Badge tone={p.fiscalReady ? 'success' : 'warning'}>{p.fiscalReady ? 'Fiş / e-Arşiv hazır' : 'VKN / ünvan eksik'}</Badge> : <Badge tone="warning">Girilmedi</Badge>}
      >
        {!p.canEdit && <Notice tone="info">Bu bilgileri yalnızca işletme sahibi (Yönetici hesabı) değiştirebilir.</Notice>}
        <div className="gs-setup-profile">
          {PROFILE_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} required={f.required} hint={(!isBlank(form[f.key]) && fieldError(f)) || f.hint}>
              <input
                className="gs-input"
                value={form[f.key]}
                required={f.required}
                aria-invalid={!isBlank(form[f.key]) && !!fieldError(f)}
                maxLength={f.max}
                disabled={!p.canEdit}
                inputMode={f.key === 'taxId' ? 'numeric' : undefined}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              />
            </Field>
          ))}
        </div>
        {p.canEdit && missing.length > 0 && <Notice tone="warning">{missingText(missing)}</Notice>}
        {p.canEdit && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 12, flexWrap: 'wrap' }}>
            <span className="gs-muted">{p.updatedAt ? `Son değişiklik: ${p.updatedBy || ''} · ${new Date(p.updatedAt).toLocaleString('tr-TR')}` : 'Henüz kaydedilmedi'}</span>
            <Button loading={saving} disabled={missing.length > 0} onClick={save}><FiCheckCircle /> Kaydet</Button>
          </div>
        )}
      </Card>
    </div>
  )
}

/**
 * Kurulum sihirbazı: yeni bir restoranın masa, stok ve reçetelerini Excel'den tek seferde aktarır.
 * Akış: şablonu indir → doldur → yükle → önizleme (hiçbir şey yazılmaz) → içe aktar (hepsi ya da hiçbiri).
 */
export default function SetupPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const fileRef = useRef(null)
  const status = useQuery({ queryKey: ['setup-status'], queryFn: setupApi.status })
  const [file, setFile] = useState(null)
  const [parsed, setParsed] = useState(null)
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState('items')
  const [onlyErrors, setOnlyErrors] = useState(false)
  const [quick, setQuick] = useState({ from: 1, count: 10, area: 'Salon', capacity: 4 })

  const reset = () => {
    setFile(null); setParsed(null); setPreview(null); setOnlyErrors(false)
    if (fileRef.current) fileRef.current.value = ''
  }

  const runPreview = async (payload) => {
    const res = await setupApi.importData(payload, true)
    setPreview(res)
    const firstWithRows = SHEET_TABS.find((t) => (res.rows?.[t.id] || []).length > 0)
    if (firstWithRows) setTab(firstWithRows.id)
    if (res.errorCount > 0) setOnlyErrors(true)
    return res
  }

  const onFile = async (e) => {
    const f = e.target.files?.[0]
    if (!f) return
    setBusy(true)
    setPreview(null)
    try {
      const p = await parseWorkbook(f)
      const total = p.payload.items.length + p.payload.recipes.length + p.payload.tables.length
      if (total === 0) {
        notifyError(p.warnings[0] || 'Dosyada Stok, Reçeteler veya Masalar sayfası bulunamadı. Şablonu indirip onunla doldurun.', 'Dosya okunamadı')
        reset()
        return
      }
      setFile(f)
      setParsed(p)
      await runPreview(p.payload)
    } catch (err) {
      notifyError(err.message || 'Dosya okunamadı', 'Önizleme')
    } finally {
      setBusy(false)
    }
  }

  const commit = async () => {
    if (!parsed) return
    setBusy(true)
    try {
      const res = await setupApi.importData(parsed.payload, false)
      const s = res.summary
      notifySuccess(`${s.items.create} stok kalemi, ${s.recipes.create} reçete, ${s.tables.create} masa eklendi.`, 'Kurulum aktarıldı')
      reset()
      queryClient.invalidateQueries()
    } catch (err) {
      notifyError(err.message, 'Aktarılamadı')
      // Sunucu durumu değişmiş olabilir: önizlemeyi tazele
      try { await runPreview(parsed.payload) } catch { /* yok say */ }
    } finally {
      setBusy(false)
    }
  }

  const quickTables = async () => {
    const from = Number(quick.from), count = Number(quick.count), capacity = Number(quick.capacity)
    if (!from || !count || count > 200) { notifyError('Başlangıç numarası ve 1-200 arası adet girin', 'Masa'); return }
    const tables = Array.from({ length: count }, (_, i) => ({ number: from + i, area: quick.area, capacity, _row: i + 1 }))
    setBusy(true)
    try {
      const check = await setupApi.importData({ tables }, true)
      if (check.errorCount > 0) {
        setParsed({ payload: { items: [], recipes: [], tables }, sheets: ['Hızlı masa'], warnings: [] })
        setPreview(check); setTab('tables'); setOnlyErrors(true)
        notifyError('Bazı masa satırları hatalı; önizlemeye bakın', 'Masa')
        return
      }
      const res = await setupApi.importData({ tables }, false)
      notifySuccess(`${res.summary.tables.create} masa eklendi${res.summary.tables.skip ? `, ${res.summary.tables.skip} masa zaten vardı` : ''}.`, 'Masalar')
      queryClient.invalidateQueries()
    } catch (err) {
      notifyError(err.message, 'Masa')
    } finally {
      setBusy(false)
    }
  }

  const rows = useMemo(() => {
    const list = preview?.rows?.[tab] || []
    return onlyErrors ? list.filter((r) => r.status === 'ERROR') : list
  }, [preview, tab, onlyErrors])

  if (status.isLoading) return <Loading />
  if (status.isError) return <ErrorState message={status.error?.message} onRetry={status.refetch} />
  const st = status.data
  const s = preview?.summary
  const creates = s ? s.items.create + s.recipes.create + s.tables.create : 0

  return (
    <div className="gs-page gs-setup">
      {st.demoMode && (
        <Notice tone="warning">
          Bu sunucu <strong>demo modunda</strong>: örnek veriler bayatladığında kendiliğinden yeniden üretilir ve sizin aktardığınız kayıtlar
          da silinir. Gerçek restoran kurulumunu demo modu kapalı (<code>GASTROSYNC_SEED_DEMO_DATA=false</code>) bir sunucuda yapın.
        </Notice>
      )}

      <Card title="Kurulum adımları" extra={<Button variant="ghost" size="sm" onClick={() => status.refetch()}><FiRefreshCw /> Yenile</Button>}>
        <ol className="gs-setup-steps">
          {st.steps.map((step, i) => (
            <li key={step.id} className={step.done ? 'is-done' : ''}>
              <span className="gs-setup-step-icon">{step.done ? <FiCheckCircle /> : <FiCircle />}</span>
              <div className="gs-setup-step-text">
                <strong>{i + 1}. {step.title}</strong>
                <span className="gs-muted">{step.detail}</span>
              </div>
              {STEP_LINKS[step.id] && (
                <Button variant="secondary" size="sm" onClick={() => (STEP_LINKS[step.id].startsWith('#')
                  ? document.getElementById(STEP_LINKS[step.id].slice(1))?.scrollIntoView({ behavior: 'smooth' })
                  : navigate(STEP_LINKS[step.id]))}>Aç <FiArrowRight /></Button>
              )}
            </li>
          ))}
        </ol>
        {!st.canApprovePrices && st.recipes > st.pricedRecipes && (
          <Notice tone="info">Aktarılan reçetelerin satış fiyatını İşletme Müdürü <strong>Menü &amp; Maliyet</strong> ekranında onaylar; onaylanana kadar yemek kasada satılamaz.</Notice>
        )}
      </Card>

      <BusinessProfileCard onSaved={() => status.refetch()} />

      <div className="gs-grid-2">
        <Card title="1 · Şablonu indirin ve doldurun">
          <p className="gs-setup-p">
            Şablonda <strong>Stok</strong>, <strong>Reçeteler</strong> ve <strong>Masalar</strong> sayfaları ile örnek satırlar vardır.
            Reçetelerde her malzeme bir satırdır; aynı yemeğin diğer malzemelerinde reçete adını boş bırakabilirsiniz.
            Gramları <em>g</em>, sıvıları <em>ml</em> yazabilirsiniz, sistem stok birimine çevirir.
          </p>
          <Button onClick={downloadTemplate}><FiDownload /> Excel şablonunu indir</Button>
        </Card>

        <Card title="2 · Dosyayı yükleyin">
          <p className="gs-setup-p">
            Yüklediğiniz dosya önce <strong>önizlenir</strong>, hiçbir şey kaydedilmez. Hatalı satır varsa düzeltip yeniden yükleyin.
            Sistemde aynı isimle bulunan kayıtlar değiştirilmez, atlanır.
          </p>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" onChange={onFile} hidden />
          <Button variant="primary" loading={busy && !preview} onClick={() => fileRef.current?.click()}>
            <FiUpload /> {file ? 'Başka dosya seç' : 'Excel / CSV dosyası seç'}
          </Button>
          {file && <div className="gs-muted" style={{ marginTop: 8 }}>{file.name} · {parsed?.sheets.join(', ')}</div>}
          {parsed?.warnings?.map((w) => <Notice key={w} tone="warning">{w}</Notice>)}
        </Card>
      </div>

      {preview && (
        <Card
          title="3 · Önizleme"
          extra={(
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button variant="ghost" onClick={reset}>Vazgeç</Button>
              <Button variant="primary" loading={busy} disabled={preview.errorCount > 0 || creates === 0} onClick={commit}>
                <FiCheckCircle /> {creates} kaydı içe aktar
              </Button>
            </div>
          )}
        >
          <StatGrid>
            <Stat label="Stok kalemi" value={s.items.create} hint={`${s.items.skip} atlanacak · ${s.items.error} hatalı`} tone={s.items.error ? 'danger' : 'success'} />
            <Stat label="Reçete" value={s.recipes.create} hint={`${s.recipes.skip} atlanacak · ${s.recipes.error} hatalı`} tone={s.recipes.error ? 'danger' : 'success'} />
            <Stat label="Masa" value={s.tables.create} hint={`${s.tables.skip} atlanacak · ${s.tables.error} hatalı`} tone={s.tables.error ? 'danger' : 'success'} />
          </StatGrid>
          {preview.errorCount > 0 ? (
            <Notice tone="danger"><FiAlertTriangle /> {preview.errorCount} satır hatalı. Hepsi düzeltilmeden hiçbir kayıt yazılmaz; satır numaraları Excel'deki satırlardır.</Notice>
          ) : creates === 0 ? (
            <Notice tone="info">Eklenecek yeni kayıt yok; dosyadaki her şey sistemde zaten var.</Notice>
          ) : (
            <Notice tone="success">Dosya hatasız. "İçe aktar" ile tüm kayıtlar tek seferde eklenir.</Notice>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', margin: '12px 0' }}>
            <Tabs
              tabs={SHEET_TABS.map((t) => ({ ...t, count: (preview.rows?.[t.id] || []).filter((r) => r.status === 'ERROR').length || (preview.rows?.[t.id] || []).length }))}
              active={tab}
              onChange={setTab}
            />
            <label className="gs-muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} /> Yalnızca hatalılar
            </label>
          </div>
          <DataTable
            rowKey={(r) => `${r.row}-${r.name}`}
            rows={rows.map((r) => ({ ...r, id: `${r.row}-${r.name}-${r.status}` }))}
            empty={<EmptyState title={onlyErrors ? 'Bu sayfada hatalı satır yok' : 'Bu sayfada satır yok'} />}
            columns={[
              { key: 'row', title: 'Satır', width: 70, render: (r) => r.row },
              { key: 'name', title: 'Kayıt', render: (r) => r.name || '—' },
              { key: 'status', title: 'Durum', width: 110, render: (r) => <Badge tone={STATUS[r.status]?.tone}>{STATUS[r.status]?.label}</Badge> },
              { key: 'detail', title: 'Açıklama', render: (r) => <span style={r.status === 'ERROR' ? { color: 'var(--color-danger, #b91c1c)' } : undefined} className={r.status === 'ERROR' ? '' : 'gs-muted'}>{r.detail}</span> },
            ]}
          />
        </Card>
      )}

      <Card title="Hızlı masa oluştur" extra={<FiGrid />}>
        <p className="gs-setup-p">Excel'e gerek kalmadan sıralı masa ekleyin (ör. 1-10 Salon, 11-16 Bahçe). Var olan numaralar atlanır.</p>
        <div className="gs-setup-quick">
          <Field label="İlk masa no"><input className="gs-input" type="number" min="1" value={quick.from} onChange={(e) => setQuick({ ...quick, from: e.target.value })} /></Field>
          <Field label="Adet"><input className="gs-input" type="number" min="1" max="200" value={quick.count} onChange={(e) => setQuick({ ...quick, count: e.target.value })} /></Field>
          <Field label="Bölüm"><input className="gs-input" value={quick.area} maxLength={40} onChange={(e) => setQuick({ ...quick, area: e.target.value })} /></Field>
          <Field label="Kapasite"><input className="gs-input" type="number" min="1" max="30" value={quick.capacity} onChange={(e) => setQuick({ ...quick, capacity: e.target.value })} /></Field>
          <Button loading={busy} onClick={quickTables}>Masaları ekle</Button>
        </div>
      </Card>
    </div>
  )
}
