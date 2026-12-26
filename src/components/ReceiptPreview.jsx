import React from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { FiPrinter, FiImage, FiSend } from 'react-icons/fi'
import { Modal, Button, Loading, ErrorState, Notice } from './ui'
import { printApi } from '../api'
import { usePrintCheck } from '../hooks/usePosQuery'
import { printReceipt, downloadReceiptPng } from '../utils/receipt'
import { notifyError } from '../utils/notify'

/** Termal fiş görünümü (ekranda) */
export function ReceiptPaper({ rows }) {
  return (
    <div className="gs-receipt" aria-label="Fiş görseli">
      {(rows || []).map((r, i) => {
        if (r.kind === 'rule') return <div key={i} className="gs-receipt-rule" />
        const cls = `${r.align === 'center' ? 'is-center' : ''} ${r.bold ? 'is-bold' : ''} ${r.big ? 'is-big' : ''}`
        if (r.kind === 'pair') return <div key={i} className={`gs-receipt-pair ${cls}`}><span>{r.text}</span><span>{r.right}</span></div>
        return <div key={i} className={cls}>{r.text}</div>
      })}
    </div>
  )
}

/**
 * Fiş görseli penceresi: POS yazıcısı olmasa da adisyon dökümü / bilgi fişi ekranda gösterilir,
 * tarayıcıdan yazdırılır (PDF kaydedilebilir) veya resim olarak indirilir. Yazıcı tanımlıysa ayrıca gönderilebilir.
 */
export default function ReceiptPreviewModal({ checkId, type = 'RECEIPT', onClose }) {
  const preview = useQuery({
    queryKey: ['receipt-preview', checkId, type],
    queryFn: () => printApi.preview(checkId, type),
    enabled: !!checkId,
  })
  const printM = usePrintCheck()
  if (!checkId) return null
  const data = preview.data
  const title = type === 'BILL' ? 'Adisyon dökümü' : 'Bilgi fişi'
  const safe = (fn) => () => { try { fn() } catch (e) { notifyError(e.message, 'Fiş') } }

  return createPortal(
    <Modal open onClose={onClose} title={`${title}${data?.checkNo ? ` · ${data.checkNo}` : ''}`} width={460}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Kapat</Button>
          {data?.printerReady && (
            <Button variant="ghost" loading={printM.isPending} onClick={() => printM.mutate({ checkId, type })}><FiSend /> Yazıcıya gönder</Button>
          )}
          <Button variant="secondary" disabled={!data} onClick={safe(() => downloadReceiptPng(data, `${data.checkNo}-${type === 'BILL' ? 'adisyon' : 'fis'}.png`))}>
            <FiImage /> Resim (PNG)
          </Button>
          <Button disabled={!data} onClick={safe(() => printReceipt(data))}><FiPrinter /> Yazdır / PDF</Button>
        </>
      )}>
      {preview.isLoading ? <Loading /> : preview.isError ? <ErrorState message={preview.error?.message} onRetry={preview.refetch} /> : (
        <>
          <ReceiptPaper rows={data.rows} />
          {!data.printerReady && (
            <Notice tone="info">Fiş yazıcısı tanımlı değil. Fişi normal yazıcıdan basabilir, PDF olarak kaydedebilir veya resim olarak indirip müşteriye gönderebilirsiniz.</Notice>
          )}
        </>
      )}
    </Modal>,
    document.body,
  )
}
