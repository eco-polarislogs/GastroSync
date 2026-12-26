import React, { useEffect, useRef, useState } from 'react'

/**
 * Hafif SVG grafikler (harici kütüphane yok). Kurallar: tek eksen, ince işaretler (sütun ≤ 24px,
 * 4px yuvarlak uç, tabandan büyür), 1px silik ızgara, seçici etiket, her işarette üzerine gelince ipucu.
 * Seri rengi --chart-1 (marka yeşili; durum renklerinden ayrı). Karşılaştırma serisi gri referans çizgisidir.
 */

const compact = (v) => {
  const n = Math.abs(v)
  if (n >= 1_000_000) return `${(v / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`
  if (n >= 10_000) return `${Math.round(v / 1000)}B`
  if (n >= 1000) return `${(v / 1000).toFixed(1).replace(/\.0$/, '')}B`
  return `${Math.round(v)}`
}

/** Temiz eksen adımları: 0 ve 4 aralık */
function niceMax(max) {
  if (max <= 0) return 1
  const exp = 10 ** Math.floor(Math.log10(max))
  const f = max / exp
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10
  return step * exp
}

function useWidth() {
  const ref = useRef(null)
  const [w, setW] = useState(600)
  useEffect(() => {
    if (!ref.current) return undefined
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.floor(e.contentRect.width))))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

/**
 * Sütun grafiği. data: [{ label, value, compare?, tip? }]. compare verilirse gri referans çizgisi + açıklama.
 * format: değer biçimleyici (ipucu ve en yüksek sütun etiketi için).
 */
export function ColumnChart({ data, format = String, height = 220, compareLabel, valueLabel = 'Bu dönem', labelEvery }) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState(null)
  const pad = { top: 22, right: 8, bottom: 26, left: 44 }
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom
  const hasCompare = data.some((d) => d.compare != null)
  const max = niceMax(Math.max(0, ...data.map((d) => Math.max(d.value, d.compare || 0))))
  const band = plotW / Math.max(1, data.length)
  const barW = Math.max(3, Math.min(24, band * 0.62))
  const y = (v) => pad.top + plotH - (v / max) * plotH
  const peak = data.reduce((best, d, i) => (d.value > (data[best]?.value ?? -1) ? i : best), 0)
  const every = labelEvery || Math.ceil(data.length / Math.max(1, Math.floor(plotW / 46)))
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max)

  return (
    <div className="gs-chart" ref={ref}>
      {hasCompare && (
        <div className="gs-chart-legend">
          <span><i className="gs-key gs-key--bar" />{valueLabel}</span>
          <span><i className="gs-key gs-key--line" />{compareLabel}</span>
        </div>
      )}
      <svg width={width} height={height} role="img" aria-label="Sütun grafiği">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className="gs-chart-grid" />
            <text x={pad.left - 6} y={y(t)} className="gs-chart-tick" textAnchor="end" dominantBaseline="middle">{compact(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = pad.left + band * i + band / 2
          const h = Math.max(0, plotH - (y(d.value) - pad.top))
          const r = Math.min(4, barW / 2, h)
          const x0 = cx - barW / 2
          const top = y(d.value)
          const path = h <= 0 ? '' : `M${x0},${top + h} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + barW - r} Q${x0 + barW},${top} ${x0 + barW},${top + r} V${top + h} Z`
          return (
            <g key={d.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={pad.left + band * i} y={pad.top} width={band} height={plotH} fill="transparent" />
              {path && <path d={path} className={`gs-chart-bar ${hover === i ? 'is-hover' : ''}`} />}
              {(i % every === 0) && <text x={cx} y={height - 8} className="gs-chart-tick" textAnchor="middle">{d.label}</text>}
              {i === peak && d.value > 0 && hover == null && (
                <text x={cx} y={top - 6} className="gs-chart-value" textAnchor="middle">{compact(d.value)}</text>
              )}
            </g>
          )
        })}
        {hasCompare && (
          <polyline className="gs-chart-compare" fill="none"
            points={data.map((d, i) => `${pad.left + band * i + band / 2},${y(d.compare || 0)}`).join(' ')} />
        )}
        <line x1={pad.left} x2={width - pad.right} y1={pad.top + plotH} y2={pad.top + plotH} className="gs-chart-axis" />
      </svg>
      {hover != null && data[hover] && (
        <div className="gs-chart-tip" style={{ left: Math.min(width - 170, Math.max(0, pad.left + band * hover + band / 2 - 80)) }}>
          <strong>{data[hover].tipTitle || data[hover].label}</strong>
          <span><i className="gs-key gs-key--bar" />{valueLabel}: {format(data[hover].value)}</span>
          {hasCompare && <span><i className="gs-key gs-key--line" />{compareLabel}: {format(data[hover].compare || 0)}</span>}
          {data[hover].tip && <span className="gs-muted">{data[hover].tip}</span>}
        </div>
      )}
    </div>
  )
}

/** Yatay çubuk listesi (kategori, ödeme türü gibi parça-bütün kırılımları). rows: [{ label, value, share, sub }] */
export function BarList({ rows, format = String, empty = 'Veri yok' }) {
  const max = Math.max(0, ...rows.map((r) => r.value))
  if (!rows.length || max <= 0) return <div className="gs-muted" style={{ padding: '12px 0' }}>{empty}</div>
  return (
    <ul className="gs-barlist">
      {rows.map((r) => (
        <li key={r.label} title={`${r.label}: ${format(r.value)}${r.share != null ? ` · %${Number(r.share).toFixed(1)}` : ''}`}>
          <div className="gs-barlist-head">
            <span className="gs-barlist-label">{r.label}</span>
            <span className="gs-barlist-value">{format(r.value)}{r.share != null && <span className="gs-muted"> · %{Number(r.share).toFixed(1)}</span>}</span>
          </div>
          <div className="gs-barlist-track"><div className="gs-barlist-fill" style={{ width: `${(r.value / max) * 100}%` }} /></div>
          {r.sub && <div className="gs-cell-sub">{r.sub}</div>}
        </li>
      ))}
    </ul>
  )
}
