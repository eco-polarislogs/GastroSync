import * as XLSX from 'xlsx'

/**
 * Kurulum sihirbazı Excel şablonu ve okuyucusu.
 * Sayfa ve sütun adları Türkçedir; okurken büyük/küçük harf, Türkçe karakter ve "*" işaretleri önemsenmez.
 * Sunucu her satırı ayrıca doğrular (backend: SetupService); burada yalnızca dosya → satır dönüşümü yapılır.
 */

export const SHEETS = {
  items: {
    title: 'Stok',
    columns: [
      { key: 'name', label: 'Ad *', aliases: ['ad', 'urun', 'urun adi', 'stok adi', 'malzeme', 'name'] },
      { key: 'category', label: 'Kategori *', aliases: ['kategori', 'grup', 'category'] },
      { key: 'unit', label: 'Birim *', aliases: ['birim', 'olcu', 'unit'] },
      { key: 'unitCost', label: 'Birim Maliyet (₺) *', aliases: ['birim maliyet', 'maliyet', 'alis fiyati', 'fiyat', 'unit cost'] },
      { key: 'currentStock', label: 'Mevcut Stok', aliases: ['mevcut stok', 'stok', 'miktar', 'acilis stogu', 'current stock'] },
      { key: 'minStock', label: 'Minimum Stok', aliases: ['minimum stok', 'min stok', 'kritik stok', 'min stock'] },
      { key: 'supplier', label: 'Tedarikçi', aliases: ['tedarikci', 'firma', 'supplier'] },
      { key: 'barcode', label: 'Barkod', aliases: ['barkod', 'barcode'] },
    ],
    examples: [
      ['Dana Kıyma', 'Et', 'kg', 520, 10, 3, 'Et Dünyası', ''],
      ['Domates', 'Sebze', 'kg', 38, 15, 5, 'Hal', ''],
      ['Süt', 'Süt Ürünleri', 'lt', 36, 20, 6, 'Sütçü Baba', ''],
      ['Yumurta', 'Kahvaltılık', 'adet', 6.5, 180, 60, 'Çiftlik', ''],
      ['Lavaş', 'Fırın', 'adet', 8, 100, 30, 'Fırıncı', ''],
    ],
  },
  recipes: {
    title: 'Reçeteler',
    columns: [
      { key: 'name', label: 'Reçete Adı *', aliases: ['recete adi', 'recete', 'yemek', 'urun', 'menu', 'name'] },
      { key: 'category', label: 'Kategori', aliases: ['kategori', 'category'] },
      { key: 'salePrice', label: 'Satış Fiyatı (₺, KDV dahil) *', aliases: ['satis fiyati', 'fiyat', 'menu fiyati', 'price'] },
      { key: 'vatRate', label: 'KDV %', aliases: ['kdv', 'kdv orani', 'vat'] },
      { key: 'portions', label: 'Porsiyon', aliases: ['porsiyon', 'porsiyon sayisi', 'portions'] },
      { key: 'description', label: 'Açıklama', aliases: ['aciklama', 'description'] },
      { key: 'ingredient', label: 'Malzeme *', aliases: ['malzeme', 'malzeme adi', 'stok kalemi', 'ingredient'] },
      { key: 'quantity', label: 'Miktar *', aliases: ['miktar', 'gramaj', 'quantity'] },
      { key: 'ingredientUnit', label: 'Malzeme Birimi', aliases: ['malzeme birimi', 'birim', 'unit'] },
    ],
    examples: [
      ['Izgara Köfte', 'Ana Yemek', 320, 10, 1, '4 adet köfte, közlenmiş domates', 'Dana Kıyma', 180, 'g'],
      ['', '', '', '', '', '', 'Domates', 120, 'g'],
      ['', '', '', '', '', '', 'Lavaş', 1, 'adet'],
      ['Menemen', 'Kahvaltı', 160, 10, 1, '', 'Yumurta', 3, 'adet'],
      ['', '', '', '', '', '', 'Domates', 200, 'g'],
      ['Sütlaç', 'Tatlı', 140, 10, 1, '', 'Süt', 250, 'ml'],
    ],
  },
  tables: {
    title: 'Masalar',
    columns: [
      { key: 'number', label: 'Masa No *', aliases: ['masa no', 'masa', 'numara', 'no', 'number'] },
      { key: 'area', label: 'Bölüm', aliases: ['bolum', 'alan', 'salon', 'area'] },
      { key: 'capacity', label: 'Kapasite (kişi)', aliases: ['kapasite', 'kisi', 'capacity'] },
    ],
    examples: [[1, 'Salon', 4], [2, 'Salon', 4], [3, 'Salon', 2], [10, 'Bahçe', 6], [20, 'Teras', 8]],
  },
}

const GUIDE = [
  ['GastroSync kurulum şablonu — nasıl doldurulur?'],
  [''],
  ['1. "Stok" sayfası: restoranda kullandığınız her malzeme bir satırdır. Birim: kg, g, lt, ml, adet, paket, kutu, şişe, demet, porsiyon.'],
  ['   Birim maliyet, o birimin KDV hariç alış fiyatıdır (ör. 1 kg kıyma 520 ₺). Reçete maliyetleri bununla hesaplanır.'],
  ['   Mevcut stok açılış miktarıdır; stok hareketlerine "Açılış stoğu" olarak işlenir.'],
  ['2. "Reçeteler" sayfası: her malzeme bir satırdır. Aynı yemeğin diğer malzemelerinde "Reçete Adı" boş bırakılabilir;'],
  ['   boş satırlar üstteki reçeteye eklenir. Malzeme adı Stok sayfasındakiyle (ya da sistemdekiyle) aynı olmalıdır.'],
  ['   Miktar 1 porsiyon içindir. Malzeme Birimi boşsa stok birimi kabul edilir; g → kg ve ml → lt otomatik çevrilir.'],
  ['3. "Masalar" sayfası: masa numarası, bölüm (Salon, Bahçe, Teras...) ve kişi kapasitesi.'],
  [''],
  ['Örnek satırları silip kendi verinizi yazın. Kullanmadığınız sayfayı boş bırakabilirsiniz.'],
  ['Yükledikten sonra önce önizleme gösterilir; hatalı satır varsa hiçbir kayıt yazılmaz. Sistemde aynı isimle var olan kayıtlar değiştirilmez.'],
]

/** Örnekli şablonu indirir */
export function downloadTemplate() {
  const wb = XLSX.utils.book_new()
  const guide = XLSX.utils.aoa_to_sheet(GUIDE)
  guide['!cols'] = [{ wch: 120 }]
  XLSX.utils.book_append_sheet(wb, guide, 'Nasıl Doldurulur')
  for (const def of Object.values(SHEETS)) {
    const ws = XLSX.utils.aoa_to_sheet([def.columns.map((c) => c.label), ...def.examples])
    ws['!cols'] = def.columns.map((c) => ({ wch: Math.max(12, c.label.length + 2) }))
    XLSX.utils.book_append_sheet(wb, ws, def.title)
  }
  XLSX.writeFile(wb, 'GastroSync-kurulum-sablonu.xlsx')
}

/** Başlık/metin karşılaştırması için sadeleştirme */
export function normalize(s) {
  return String(s ?? '')
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function findSheet(wb, def, key) {
  const wanted = [normalize(def.title), normalize(key), key === 'items' ? 'stoklar' : key === 'recipes' ? 'receteler' : 'masa']
  return wb.SheetNames.find((n) => wanted.includes(normalize(n)))
    || wb.SheetNames.find((n) => wanted.some((w) => normalize(n).startsWith(w.slice(0, 4))))
}

function columnMap(headerRow, def) {
  const map = {}
  headerRow.forEach((h, idx) => {
    const n = normalize(h)
    if (!n) return
    const col = def.columns.find((c) => normalize(c.label) === n)
      || def.columns.find((c) => c.aliases.includes(n))
      || def.columns.find((c) => c.aliases.some((a) => n.startsWith(a)))
    if (col && map[col.key] == null) map[col.key] = idx
  })
  return map
}

/**
 * Excel/CSV dosyasını sunucuya gönderilecek yapıya çevirir.
 * @returns {{ payload: {items, recipes, tables}, sheets: string[], warnings: string[] }}
 */
export async function parseWorkbook(file) {
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: 'array' })
  const payload = { items: [], recipes: [], tables: [] }
  const found = []
  const warnings = []
  for (const [key, def] of Object.entries(SHEETS)) {
    let sheetName = findSheet(wb, def, key)
    // Tek sayfalık CSV: sütunlarına bakıp hangi sayfa olduğunu tahmin et
    if (!sheetName && wb.SheetNames.length === 1) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' })
      const map = columnMap(rows[0] || [], def)
      const required = def.columns.filter((c) => c.label.includes('*')).map((c) => c.key)
      if (required.every((k) => map[k] != null)) sheetName = wb.SheetNames[0]
    }
    if (!sheetName) continue
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '', raw: true })
    if (rows.length < 2) continue
    const map = columnMap(rows[0], def)
    const missing = def.columns.filter((c) => c.label.includes('*') && map[c.key] == null).map((c) => c.label.replace(' *', ''))
    if (missing.length) {
      warnings.push(`"${sheetName}" sayfasında sütun bulunamadı: ${missing.join(', ')}`)
      continue
    }
    found.push(sheetName)
    let lastRecipe = null
    rows.slice(1).forEach((r, i) => {
      const obj = { _row: i + 2 }
      let filled = false
      for (const [field, idx] of Object.entries(map)) {
        const v = r[idx]
        if (v === '' || v == null) continue
        obj[field] = typeof v === 'string' ? v.trim() : v
        if (obj[field] !== '') filled = true
      }
      if (!filled) return
      if (key === 'recipes') {
        if (obj.name) lastRecipe = obj.name
        else if (lastRecipe) obj.name = lastRecipe
      }
      payload[key].push(obj)
    })
  }
  return { payload, sheets: found, warnings }
}
