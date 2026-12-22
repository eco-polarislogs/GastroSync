import { useEffect, useState } from 'react';

/** İşlem `delayMs`'den uzun sürerse true döner (ör. sunucu uykudan uyanırken bilgi göstermek için) */
export default function useSlowHint(active, delayMs = 6000) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) { setSlow(false); return undefined; }
    const t = setTimeout(() => setSlow(true), delayMs);
    return () => clearTimeout(t);
  }, [active, delayMs]);
  return slow;
}

export const WAKE_HINT = 'Sunucu uyku modundan uyanıyor; bu ilk açılışta 1-2 dakika sürebilir. Lütfen bekleyin…';
