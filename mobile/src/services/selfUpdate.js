// Uygulama içi güncelleme (yalnızca doğrudan dağıtılan APK için; Google Play sürümünde kapalıdır).
//
// GitHub Releases'teki son sürümün etiketi (mobil-v<sürüm>-<versionCode>) okunur. versionCode cihazdakinden
// büyükse APK önbelleğe indirilir ve Android'in kurulum ekranı açılır. Kurulumu kullanıcı onaylar; APK aynı
// imza anahtarıyla imzalandığı için uygulama verileri ve oturum korunur.
//
// EXPO_PUBLIC_SELF_UPDATE=1 derleme sırasında JS paketine gömülür; Play (AAB) derlemesinde tanımlanmaz ve
// orada REQUEST_INSTALL_PACKAGES izni de bulunmaz (Play politikası).
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import appJson from '../../app.json';

const REPO = 'eco-polarislogs/GastroSync';
const LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const APK_NAME = 'GastroSync.apk';

export const SELF_UPDATE_ENABLED = Platform.OS === 'android' && process.env.EXPO_PUBLIC_SELF_UPDATE === '1';
export const CURRENT_VERSION = appJson.expo.version;
export const CURRENT_CODE = Number(appJson.expo.android.versionCode) || 0;

const parseTag = (tag) => {
  const m = /^mobil-v(.+)-(\d+)$/.exec(tag || '');
  return m ? { version: m[1], code: Number(m[2]) } : null;
};

/** Yeni sürüm varsa { version, code, url, size, notes } döner; yoksa null. */
export async function checkForUpdate() {
  if (!SELF_UPDATE_ENABLED) return null;
  // Zaman damgası: GitHub'ın ~60 sn'lik önbelleği yeni yayınlanan sürümü gizlemesin
  const res = await fetch(`${LATEST_URL}?t=${Date.now()}`, { headers: { Accept: 'application/vnd.github+json', 'Cache-Control': 'no-cache' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rel = await res.json();
  const info = parseTag(rel.tag_name);
  if (!info || info.code <= CURRENT_CODE) return null;
  const asset = (rel.assets || []).find((a) => a.name === APK_NAME);
  if (!asset) return null;
  return { ...info, url: asset.browser_download_url, size: asset.size || 0, notes: rel.body || '' };
}

const apkPath = (code) => `${FileSystem.cacheDirectory}GastroSync-${code}.apk`;

/** APK'yı indirir; onProgress(0..1). Önceden tam inmiş dosya varsa yeniden indirmez. */
export async function downloadUpdate(update, onProgress) {
  const target = apkPath(update.code);
  const existing = await FileSystem.getInfoAsync(target);
  if (existing.exists && update.size && existing.size === update.size) {
    onProgress?.(1);
    return target;
  }
  if (existing.exists) await FileSystem.deleteAsync(target, { idempotent: true });
  const task = FileSystem.createDownloadResumable(update.url, target, {}, ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
    const total = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : update.size;
    if (total > 0) onProgress?.(Math.min(1, totalBytesWritten / total));
  });
  const result = await task.downloadAsync();
  if (!result || result.status !== 200) {
    await FileSystem.deleteAsync(target, { idempotent: true });
    throw new Error(`HTTP ${result?.status ?? '?'}`);
  }
  const info = await FileSystem.getInfoAsync(target);
  if (update.size && info.size !== update.size) {
    await FileSystem.deleteAsync(target, { idempotent: true });
    throw new Error('incomplete');
  }
  return target;
}

/** Android kurulum ekranını açar. İlk seferde sistem "bilinmeyen uygulamaları yükle" iznini sorar. */
export async function installUpdate(fileUri) {
  const contentUri = await FileSystem.getContentUriAsync(fileUri);
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: contentUri,
    type: 'application/vnd.android.package-archive',
    flags: 1 | 0x10000000, // FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK
  });
}

/** Eski sürümlerden kalan APK dosyalarını temizler (yer kaplamasın). */
export async function cleanupOldApks() {
  if (!SELF_UPDATE_ENABLED || !FileSystem.cacheDirectory) return;
  try {
    const files = await FileSystem.readDirectoryAsync(FileSystem.cacheDirectory);
    await Promise.all(files
      .filter((f) => /^GastroSync-(\d+)\.apk$/.test(f) && Number(f.match(/\d+/)[0]) <= CURRENT_CODE)
      .map((f) => FileSystem.deleteAsync(FileSystem.cacheDirectory + f, { idempotent: true })));
  } catch (_) { /* önemli değil */ }
}
