/**
 * Ortak zorunlu alan / biçim kontrolleri. Sunucu aynı kuralları ayrıca uygular;
 * bu yardımcılar kullanıcıya kaydetmeden önce neyin eksik olduğunu gösterir.
 */
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export const isBlank = (v) => v == null || String(v).trim() === ''

export const isEmail = (v) => !isBlank(v) && String(v).trim().length <= 120 && EMAIL_RE.test(String(v).trim())

/** Türkiye sabit / cep: 10-13 hane; +, boşluk, tire, parantez serbest */
export const isPhone = (v) => {
  if (isBlank(v)) return false
  const s = String(v).trim()
  if (!/^[0-9+()\s-]+$/.test(s)) return false
  const digits = s.replace(/\D/g, '').length
  return digits >= 10 && digits <= 13
}

/** VKN 10 hane, şahıs işletmesinde TCKN 11 hane */
export const isTaxId = (v) => /^[0-9]{10,11}$/.test(String(v || '').replace(/\s/g, ''))

export const isPositive = (v) => !isBlank(v) && Number.isFinite(Number(v)) && Number(v) > 0
export const isNonNegative = (v) => !isBlank(v) && Number.isFinite(Number(v)) && Number(v) >= 0

/** Boş zorunlu alanların etiketlerini döndürür: [['Ad', value], ...] */
export const missingLabels = (pairs) => pairs.filter(([, ok]) => !ok).map(([label]) => label)

export const missingText = (labels) => (labels.length ? `Eksik / hatalı zorunlu alan: ${labels.join(', ')}` : '')
