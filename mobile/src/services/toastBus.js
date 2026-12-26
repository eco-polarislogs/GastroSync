// Ekranın altındaki bildirim (snackbar) mesajını açık pencerelere de iletir.
// React Native Modal ana ağacın üstünde çizildiği için ana ekrandaki snackbar pencere açıkken görünmez;
// örneğin bir formda "Zorunlu alan eksik" uyarısı formun arkasında kalırdı. SafeModal bu kanalı dinler.
import React from 'react';

let current = '';
const listeners = new Set();

export function publishToast(msg) {
  current = msg || '';
  listeners.forEach((l) => { try { l(current); } catch (_) { /* yoksay */ } });
}

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const read = () => current;

export function useToastMessage() {
  return React.useSyncExternalStore(subscribe, read, read);
}
