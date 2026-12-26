import React from 'react';
import { View, ScrollView, StyleSheet, Platform } from 'react-native';
import * as Print from 'expo-print';
import Modal from './SafeModal';
import { Text } from '../i18n';
import { apiPrintPreview, apiPrintCheck } from '../services/api';
import { Btn, s } from '../screens/mobileUi';

const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** 80 mm termal kâğıt görünümünde HTML (yazdırma / PDF kaydetme için) — web ile aynı düzen */
export function receiptHtml(preview) {
  const body = (preview?.rows || []).map((r) => {
    if (r.kind === 'rule') return '<div class="rule"></div>';
    const cls = [r.align === 'center' ? 'c' : '', r.bold ? 'b' : '', r.big ? 'big' : ''].join(' ');
    if (r.kind === 'pair') return `<div class="pair ${cls}"><span>${esc(r.text)}</span><span>${esc(r.right)}</span></div>`;
    return `<div class="${cls}">${esc(r.text)}</div>`;
  }).join('');
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${esc(preview?.checkNo || 'Fiş')}</title>
<style>@page { size: 80mm auto; margin: 4mm; } body { margin: 0; color: #111; font: 12px/1.45 "Courier New", monospace; white-space: pre-wrap; }
.paper { width: 72mm; margin: 0 auto; } .c { text-align: center; } .b { font-weight: 700; } .big { font-size: 16px; }
.pair { display: flex; justify-content: space-between; } .pair span:last-child { white-space: nowrap; padding-left: 8px; }
.rule { border-top: 1px dashed #111; margin: 6px 0; }</style></head><body><div class="paper">${body}</div></body></html>`;
}

/**
 * Fiş görseli (mobil): POS yazıcısı olmasa da adisyon dökümü / bilgi fişi ekranda gösterilir.
 * "Yazdır / PDF" telefonun yazdırma ekranını açar: oradan PDF olarak kaydedilir, paylaşılır
 * veya Wi-Fi yazıcıdan basılır. Fiş yazıcısı tanımlıysa ayrıca gönderilebilir.
 */
export default function ReceiptPreview({ checkId, type = 'RECEIPT', onClose, showToast }) {
  const [data, setData] = React.useState(null);
  const [error, setError] = React.useState(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    apiPrintPreview(checkId, type).then((res) => {
      if (!alive) return;
      if (res.success) setData(res.data); else setError(res.message || 'Fiş alınamadı');
    });
    return () => { alive = false; };
  }, [checkId, type]);

  const printOrPdf = async () => {
    if (!data) return;
    setBusy(true);
    try {
      if (Platform.OS === 'web') {
        const w = window.open('', '_blank');
        if (w) { w.document.write(receiptHtml(data)); w.document.close(); setTimeout(() => w.print(), 250); }
      } else {
        await Print.printAsync({ html: receiptHtml(data) });
      }
    } catch (e) {
      if (!String(e?.message || '').toLowerCase().includes('cancel')) showToast?.(`⚠️ Yazdırma açılamadı: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  };

  const toPrinter = async () => {
    setBusy(true);
    const res = await apiPrintCheck(checkId, type);
    setBusy(false);
    showToast?.(res.success ? '✓ Fiş yazıcıya gönderildi' : `❌ ${res.message}`);
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} transparent>
      <View style={st.overlay}>
        <View style={st.sheet}>
          <Text style={[s.cardTitle, { marginBottom: 8 }]}>{type === 'BILL' ? 'Adisyon dökümü' : 'Bilgi fişi'}{data?.checkNo ? ` · ${data.checkNo}` : ''}</Text>
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingVertical: 4 }}>
            {error ? <Text style={{ color: '#b91c1c' }}>{error}</Text> : !data ? <Text style={s.muted}>Fiş hazırlanıyor…</Text> : (
              <View style={st.paper}>
                {data.rows.map((r, i) => {
                  if (r.kind === 'rule') return <View key={i} style={st.rule} />;
                  const tx = [st.mono, r.bold && { fontWeight: '800' }, r.big && { fontSize: 16 }];
                  if (r.kind === 'pair') {
                    return (
                      <View key={i} style={st.pair}>
                        <Text style={[tx, { flex: 1, marginRight: 8 }]}>{r.text}</Text>
                        <Text style={tx}>{r.right}</Text>
                      </View>
                    );
                  }
                  return <Text key={i} style={[tx, r.align === 'center' && { textAlign: 'center' }]}>{r.text}</Text>;
                })}
              </View>
            )}
            {data && !data.printerReady && (
              <Text style={[s.muted, { marginTop: 8, textAlign: 'center' }]}>
                Fiş yazıcısı tanımlı değil. "Yazdır / PDF" ile PDF olarak kaydedip paylaşabilir veya telefonun bağlı olduğu yazıcıdan basabilirsiniz.
              </Text>
            )}
          </ScrollView>
          <View style={[s.row, { marginTop: 12, gap: 8 }]}>
            <Btn label="Kapat" variant="secondary" onPress={onClose} style={{ flex: 1 }} />
            {data?.printerReady && <Btn label="Yazıcıya" variant="secondary" disabled={busy} onPress={toPrinter} style={{ flex: 1 }} />}
            <Btn label="🖨 Yazdır / PDF" disabled={!data || busy} onPress={printOrPdf} style={{ flex: 1.4 }} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(7,25,14,0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#f1f5f9', borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, paddingBottom: 28, maxHeight: '92%' },
  paper: {
    backgroundColor: '#fff', alignSelf: 'center', width: '100%', maxWidth: 360, paddingHorizontal: 14, paddingVertical: 16,
    borderRadius: 4, borderWidth: 1, borderColor: '#e2e8f0',
  },
  mono: { fontFamily: Platform.select({ android: 'monospace', ios: 'Courier', default: 'monospace' }), fontSize: 12.5, color: '#111', lineHeight: 19 },
  pair: { flexDirection: 'row', justifyContent: 'space-between' },
  rule: { borderTopWidth: 1, borderStyle: 'dashed', borderColor: '#111', marginVertical: 6 },
});
