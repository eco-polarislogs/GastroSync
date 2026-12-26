import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../i18n';
import {
  SELF_UPDATE_ENABLED, CURRENT_VERSION, checkForUpdate, downloadUpdate, installUpdate, cleanupOldApks,
} from '../services/selfUpdate';

const CHECK_EVERY_MS = 15 * 60 * 1000; // ön plana her dönüşte en fazla 15 dakikada bir denetle
const mb = (bytes) => `${(bytes / (1024 * 1024)).toFixed(0)} MB`;

/**
 * Yeni sürüm varsa ekranın üstünde ince bir bant gösterir: "Güncelle" → indir (ilerleme) → kurulum ekranı.
 * Uygulama açılışta ve ön plana döndüğünde denetler; "Sonra" bu oturum için gizler.
 */
export default function UpdateBanner() {
  const insets = useSafeAreaInsets();
  const [update, setUpdate] = useState(null);
  const [phase, setPhase] = useState('idle'); // idle | downloading | ready | error
  const [progress, setProgress] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const fileRef = useRef(null);
  const lastCheck = useRef(0);

  const check = useCallback(async () => {
    if (Date.now() - lastCheck.current < CHECK_EVERY_MS) return;
    lastCheck.current = Date.now();
    try {
      const u = await checkForUpdate();
      if (u) setUpdate((prev) => (prev && prev.code === u.code ? prev : u));
    } catch (_) {
      lastCheck.current = Date.now() - CHECK_EVERY_MS + 5 * 60 * 1000; // ağ yoksa 5 dk sonra tekrar dene
    }
  }, []);

  useEffect(() => {
    if (!SELF_UPDATE_ENABLED) return undefined;
    cleanupOldApks();
    check();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') check(); });
    return () => sub.remove();
  }, [check]);

  const install = async () => {
    try { await installUpdate(fileRef.current); } catch (_) { setPhase('error'); }
  };

  const start = async () => {
    if (phase === 'ready') { install(); return; }
    setPhase('downloading');
    setProgress(0);
    try {
      fileRef.current = await downloadUpdate(update, setProgress);
      setPhase('ready');
      await installUpdate(fileRef.current);
    } catch (_) {
      setPhase('error');
    }
  };

  if (!SELF_UPDATE_ENABLED || !update || dismissed) return null;

  const pct = Math.round(progress * 100);
  let title = `Yeni sürüm hazır: ${update.version}`;
  let sub = `Şu an ${CURRENT_VERSION} · ${mb(update.size)}`;
  if (phase === 'downloading') { title = 'Güncelleme indiriliyor…'; sub = `%${pct}`; }
  if (phase === 'ready') { title = 'Güncelleme indirildi'; sub = 'Kurulum ekranında "Güncelle"ye dokunun'; }
  if (phase === 'error') { title = 'Güncelleme tamamlanamadı'; sub = 'İnternet bağlantısını kontrol edip tekrar deneyin'; }

  return (
    <View style={[styles.wrap, { paddingTop: 8 + insets.top }]}>
      <View style={styles.row}>
        <View style={styles.textBox}>
          <Text style={styles.title} numberOfLines={1}>{title}</Text>
          <Text style={styles.sub} numberOfLines={1}>{sub}</Text>
        </View>
        {phase === 'downloading' ? (
          <ActivityIndicator color="#ffffff" />
        ) : (
          <>
            {phase !== 'ready' && (
              <TouchableOpacity onPress={() => setDismissed(true)} style={styles.later} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Text style={styles.laterTxt}>Sonra</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={start} style={styles.btn} activeOpacity={0.8}>
              <Text style={styles.btnTxt}>{phase === 'ready' ? 'Kur' : phase === 'error' ? 'Tekrar dene' : 'Güncelle'}</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
      {phase === 'downloading' && (
        <View style={styles.track}><View style={[styles.fill, { width: `${pct}%` }]} /></View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: '#047857', paddingHorizontal: 14, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  textBox: { flex: 1 },
  title: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  sub: { color: '#d1fae5', fontSize: 12, marginTop: 1 },
  later: { paddingHorizontal: 6, paddingVertical: 6 },
  laterTxt: { color: '#d1fae5', fontSize: 13, fontWeight: '700' },
  btn: { backgroundColor: '#ffffff', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 7 },
  btnTxt: { color: '#047857', fontSize: 13, fontWeight: '800' },
  track: { height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)', marginTop: 7, overflow: 'hidden' },
  fill: { height: 4, backgroundColor: '#ffffff' },
});
