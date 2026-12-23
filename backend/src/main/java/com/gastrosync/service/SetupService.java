package com.gastrosync.service;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.gastrosync.dto.inventory.InventoryItemRequest;
import com.gastrosync.exception.BusinessRuleException;
import com.gastrosync.model.InventoryItem;
import com.gastrosync.model.Recipe;
import com.gastrosync.repository.AppUserRepository;
import com.gastrosync.repository.DiningTableRepository;
import com.gastrosync.repository.InventoryItemRepository;
import com.gastrosync.repository.RecipeRepository;
import com.gastrosync.security.CurrentUserService;
import com.gastrosync.security.Permissions;

/**
 * Kurulum sihirbazi: yeni bir restoranin stok kalemlerini, recetelerini ve masalarini tek seferde (Excel'den)
 * aktarir.
 *
 * - Once onizleme (dryRun): hicbir sey yazilmaz; her satir icin olusturulacak / atlanacak / hata bilgisi doner.
 * - Aktarma tek islemdir: bir satirda bile hata varsa hicbir kayit yazilmaz (yarim kurulum olmaz).
 * - Ayni isimli mevcut kayitlar DEGISTIRILMEZ, atlanir (stok miktari ve maliyet degisikligi kendi onay akisindan gecer).
 * - Kayitlar mevcut servislerden gecer: acilis stogu hareketi, denetim izi, canli ekran yenilemesi ve menu fiyati
 *   onay kurali (Mudur yetkisi yoksa receteler fiyat onayi bekler) aynen uygulanir.
 */
@Service
public class SetupService {

    public static final int MAX_ROWS = 2000;
    private static final Set<String> UNITS = Set.of("kg", "g", "lt", "l", "ml", "adet", "paket", "kutu", "şişe", "demet", "porsiyon");
    private static final Set<Integer> VAT = Set.of(0, 1, 10, 20);

    private final InventoryItemRepository itemRepository;
    private final RecipeRepository recipeRepository;
    private final DiningTableRepository tableRepository;
    private final AppUserRepository userRepository;
    private final InventoryService inventoryService;
    private final RecipeService recipeService;
    private final PosService posService;
    private final AuditService auditService;
    private final CurrentUserService currentUserService;
    private final ObjectMapper objectMapper;
    private final TransactionTemplate tx;
    private final boolean demoMode;
    private final BusinessProfileService businessProfile;

    public SetupService(InventoryItemRepository itemRepository, RecipeRepository recipeRepository,
                        DiningTableRepository tableRepository, AppUserRepository userRepository,
                        InventoryService inventoryService, RecipeService recipeService, PosService posService,
                        AuditService auditService, CurrentUserService currentUserService, ObjectMapper objectMapper,
                        PlatformTransactionManager transactionManager, BusinessProfileService businessProfile,
                        @Value("${gastrosync.seed.demo-data:false}") boolean demoMode) {
        this.itemRepository = itemRepository;
        this.recipeRepository = recipeRepository;
        this.tableRepository = tableRepository;
        this.userRepository = userRepository;
        this.inventoryService = inventoryService;
        this.recipeService = recipeService;
        this.posService = posService;
        this.auditService = auditService;
        this.currentUserService = currentUserService;
        this.objectMapper = objectMapper;
        this.tx = new TransactionTemplate(transactionManager);
        this.demoMode = demoMode;
        this.businessProfile = businessProfile;
    }

    // ── Durum ──────────────────────────────────────────────────

    /** Kurulum kontrol listesi: hangi adimlar tamam */
    public Map<String, Object> status() {
        long items = itemRepository.count();
        long recipes = recipeRepository.count();
        long tables = tableRepository.count();
        long users = userRepository.count();
        long priced = recipeRepository.findAll().stream().filter(r -> Boolean.TRUE.equals(r.getPriceApproved())).count();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("demoMode", demoMode);
        out.put("inventoryItems", items);
        out.put("recipes", recipes);
        out.put("pricedRecipes", priced);
        out.put("tables", tables);
        out.put("users", users);
        out.put("canApprovePrices", currentUserService.can(Permissions.P.MENU_PRICE_SET));
        List<Map<String, Object>> steps = new ArrayList<>();
        boolean profile = businessProfile.savedByOwner();
        steps.add(step("profile", "İşletme bilgileri", profile,
                profile ? businessProfile.displayName() + (businessProfile.fiscalReady() ? " · VKN girildi" : " · VKN eksik") : "Restoran adı, ünvan, VKN, adres"));
        steps.add(step("tables", "Masalar", tables > 0, tables + " masa"));
        steps.add(step("inventory", "Stok kalemleri", items > 0, items + " kalem"));
        steps.add(step("recipes", "Reçeteler", recipes > 0, recipes + " reçete"));
        steps.add(step("prices", "Menü fiyat onayı", recipes > 0 && priced == recipes, priced + " / " + recipes + " onaylı"));
        steps.add(step("users", "Personel hesapları", users > 1, users + " hesap"));
        out.put("steps", steps);
        out.put("complete", steps.stream().allMatch(s -> Boolean.TRUE.equals(s.get("done"))));
        return out;
    }

    private static Map<String, Object> step(String id, String title, boolean done, String detail) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("title", title);
        m.put("done", done);
        m.put("detail", detail);
        return m;
    }

    // ── Aktarma ────────────────────────────────────────────────

    /**
     * @param payload {items:[...], recipes:[...], tables:[...]}
     * @param dryRun  true: yalnizca dogrula ve rapor ver
     */
    public Map<String, Object> importData(Map<String, Object> payload, boolean dryRun) {
        List<Map<String, Object>> items = rows(payload.get("items"));
        List<Map<String, Object>> recipes = rows(payload.get("recipes"));
        List<Map<String, Object>> tables = rows(payload.get("tables"));
        if (items.size() + recipes.size() + tables.size() == 0) {
            throw new IllegalArgumentException("Aktarılacak satır bulunamadı. Şablondaki sayfaları doldurup tekrar yükleyin.");
        }
        if (items.size() + recipes.size() + tables.size() > MAX_ROWS) {
            throw new IllegalArgumentException("Tek seferde en fazla " + MAX_ROWS + " satır aktarılabilir");
        }

        Report report = new Report();
        List<InventoryItemRequest> newItems = validateItems(items, report);
        List<Recipe> newRecipes = validateRecipes(recipes, newItems, report);
        List<int[]> newTables = new ArrayList<>();
        List<String> newTableAreas = new ArrayList<>();
        validateTables(tables, newTables, newTableAreas, report);

        Map<String, Object> out = report.toMap();
        out.put("dryRun", dryRun);
        if (dryRun) return out;
        if (report.errorCount() > 0) {
            throw new BusinessRuleException("Dosyada " + report.errorCount()
                    + " hatalı satır var; hiçbir kayıt yazılmadı. Önizlemedeki hataları düzeltip tekrar yükleyin.");
        }
        tx.executeWithoutResult(s -> {
            for (int i = 0; i < newTables.size(); i++) {
                posService.createTable(newTables.get(i)[0], newTableAreas.get(i), newTables.get(i)[1]);
            }
            for (InventoryItemRequest r : newItems) inventoryService.createItem(r);
            for (Recipe r : newRecipes) recipeService.createRecipe(r);
            auditService.log("SETUP_IMPORT", "SETUP", null, null, null,
                    String.format("Kurulum aktarimi: %d stok kalemi, %d recete, %d masa", newItems.size(), newRecipes.size(), newTables.size()));
        });
        out.put("imported", true);
        return out;
    }

    private List<InventoryItemRequest> validateItems(List<Map<String, Object>> rows, Report report) {
        List<InventoryItemRequest> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        Set<String> barcodes = new HashSet<>();
        for (int i = 0; i < rows.size(); i++) {
            Map<String, Object> r = rows.get(i);
            int row = rowNo(r, i);
            String name = text(r, "name");
            List<String> errs = new ArrayList<>();
            if (name == null) { report.error("items", row, null, "Ad boş olamaz"); continue; }
            String key = name.toLowerCase(Locale.ROOT);
            if (!seen.add(key)) { report.error("items", row, name, "Dosyada aynı isimde ikinci satır var"); continue; }
            if (itemRepository.existsByNameIgnoreCase(name)) { report.skip("items", row, name, "Sistemde zaten var, değiştirilmedi"); continue; }
            String category = text(r, "category");
            if (category == null) errs.add("Kategori boş olamaz");
            String unit = text(r, "unit");
            if (unit == null) errs.add("Birim boş olamaz (kg, lt, adet...)");
            else {
                unit = unit.toLowerCase(Locale.forLanguageTag("tr"));
                if (!UNITS.contains(unit)) errs.add("Birim tanınmadı: " + unit + " (kg, g, lt, ml, adet, paket, kutu, şişe, demet, porsiyon)");
            }
            BigDecimal stock = number(r, "currentStock", errs, "Mevcut stok");
            BigDecimal min = number(r, "minStock", errs, "Minimum stok");
            BigDecimal cost = number(r, "unitCost", errs, "Birim maliyet");
            if (cost == null || cost.signum() == 0) errs.add("Birim maliyet 0'dan büyük olmalı (reçete maliyeti bununla hesaplanır)");
            String barcode = text(r, "barcode");
            if (barcode != null && (!barcodes.add(barcode) || itemRepository.existsByBarcode(barcode))) errs.add("Barkod başka bir kaleme ait: " + barcode);
            if (name.length() > 150) errs.add("Ad en fazla 150 karakter");
            if (!errs.isEmpty()) { report.error("items", row, name, String.join("; ", errs)); continue; }
            InventoryItemRequest req = new InventoryItemRequest();
            req.setName(name);
            req.setCategory(category);
            req.setUnit(unit);
            req.setCurrentStock(stock);
            req.setMinStock(min);
            req.setUnitCost(cost);
            req.setSupplier(text(r, "supplier"));
            req.setBarcode(barcode);
            out.add(req);
            report.create("items", row, name, unit + (stock != null && stock.signum() > 0 ? " · açılış " + stock.stripTrailingZeros().toPlainString() : ""));
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private List<Recipe> validateRecipes(List<Map<String, Object>> rows, List<InventoryItemRequest> newItems, Report report) {
        Map<String, String> knownItems = new HashMap<>();
        for (InventoryItem i : itemRepository.findAll()) knownItems.put(i.getName().toLowerCase(Locale.ROOT), i.getUnit());
        for (InventoryItemRequest i : newItems) knownItems.put(i.getName().toLowerCase(Locale.ROOT), i.getUnit());
        // Receteler Excel'de malzeme basina bir satirdir: ayni ada sahip satirlar tek recetede toplanir
        Map<String, List<Integer>> rowsByName = new LinkedHashMap<>();
        Map<String, Map<String, Object>> headByName = new LinkedHashMap<>();
        Map<String, List<Map<String, Object>>> ingByName = new LinkedHashMap<>();
        for (int i = 0; i < rows.size(); i++) {
            Map<String, Object> r = rows.get(i);
            String name = text(r, "name");
            if (name == null) { report.error("recipes", rowNo(r, i), null, "Reçete adı boş olamaz"); continue; }
            String key = name.toLowerCase(Locale.ROOT);
            rowsByName.computeIfAbsent(key, k -> new ArrayList<>()).add(rowNo(r, i));
            headByName.putIfAbsent(key, r);
            Object nested = r.get("ingredients");
            if (nested instanceof List<?> list) {
                for (Object o : list) if (o instanceof Map<?, ?> m) ingByName.computeIfAbsent(key, k -> new ArrayList<>()).add((Map<String, Object>) m);
            } else if (text(r, "ingredient") != null) {
                Map<String, Object> ing = new LinkedHashMap<>();
                ing.put("name", text(r, "ingredient"));
                ing.put("quantity", r.get("quantity"));
                ing.put("unit", r.get("ingredientUnit"));
                ingByName.computeIfAbsent(key, k -> new ArrayList<>()).add(ing);
            }
        }
        List<Recipe> out = new ArrayList<>();
        for (Map.Entry<String, Map<String, Object>> e : headByName.entrySet()) {
            Map<String, Object> head = e.getValue();
            int row = rowsByName.get(e.getKey()).get(0);
            String name = text(head, "name");
            if (recipeRepository.existsByNameIgnoreCase(name)) { report.skip("recipes", row, name, "Sistemde zaten var, değiştirilmedi"); continue; }
            List<String> errs = new ArrayList<>();
            BigDecimal price = number(head, "salePrice", errs, "Satış fiyatı");
            if (price == null || price.signum() <= 0) errs.add("Satış fiyatı 0'dan büyük olmalı");
            BigDecimal vat = number(head, "vatRate", errs, "KDV");
            if (vat != null && (!VAT.contains(vat.intValue()) || vat.stripTrailingZeros().scale() > 0)) errs.add("KDV 0, 1, 10 veya 20 olmalı");
            BigDecimal portions = number(head, "portions", errs, "Porsiyon");
            if (portions != null && (portions.intValue() < 1 || portions.intValue() > 500)) errs.add("Porsiyon 1-500 arası olmalı");
            List<Map<String, Object>> ings = ingByName.getOrDefault(e.getKey(), List.of());
            if (ings.isEmpty()) errs.add("En az bir malzeme satırı gerekli (malzeme adı + miktar)");
            List<Map<String, Object>> clean = new ArrayList<>();
            Set<String> seenIng = new HashSet<>();
            for (Map<String, Object> ing : ings) {
                String in = text(ing, "name");
                if (in == null) { errs.add("Malzeme adı boş"); continue; }
                String unit = knownItems.get(in.toLowerCase(Locale.ROOT));
                if (unit == null) { errs.add("'" + in + "' stokta yok (önce Stok sayfasına ekleyin)"); continue; }
                if (!seenIng.add(in.toLowerCase(Locale.ROOT))) { errs.add("'" + in + "' iki kez yazılmış"); continue; }
                BigDecimal q = number(ing, "quantity", errs, "'" + in + "' miktarı");
                if (q == null || q.signum() <= 0) { errs.add("'" + in + "' miktarı 0'dan büyük olmalı (" + unit + " cinsinden)"); continue; }
                String given = text(ing, "unit");
                if (given != null && "g".equalsIgnoreCase(given) && "kg".equals(unit)) q = q.movePointLeft(3);
                else if (given != null && "ml".equalsIgnoreCase(given) && ("lt".equals(unit) || "l".equals(unit))) q = q.movePointLeft(3);
                else if (given != null && !given.equalsIgnoreCase(unit)) { errs.add("'" + in + "' birimi " + given + ", stok birimi " + unit); continue; }
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("name", in);
                m.put("quantity", q);
                m.put("unit", unit);
                clean.add(m);
            }
            if (!errs.isEmpty()) { report.error("recipes", row, name, String.join("; ", errs)); continue; }
            Recipe r = new Recipe();
            r.setName(name);
            r.setCategory(text(head, "category") != null ? text(head, "category") : "Ana Yemek");
            r.setSalePrice(price);
            r.setVatRate(vat);
            r.setPortions(portions != null ? portions.intValue() : 1);
            r.setDescription(text(head, "description"));
            try {
                r.setIngredientsJson(objectMapper.writeValueAsString(clean));
            } catch (JsonProcessingException ex) {
                throw new IllegalStateException(ex);
            }
            out.add(r);
            report.create("recipes", row, name, clean.size() + " malzeme · " + price.stripTrailingZeros().toPlainString() + " ₺");
        }
        return out;
    }

    private void validateTables(List<Map<String, Object>> rows, List<int[]> out, List<String> areas, Report report) {
        Set<Integer> seen = new HashSet<>();
        for (int i = 0; i < rows.size(); i++) {
            Map<String, Object> r = rows.get(i);
            int row = rowNo(r, i);
            List<String> errs = new ArrayList<>();
            BigDecimal num = number(r, "number", errs, "Masa no");
            if (num == null) { report.error("tables", row, null, errs.isEmpty() ? "Masa numarası boş olamaz" : String.join("; ", errs)); continue; }
            int n = num.intValue();
            String label = "Masa " + n;
            if (n < 1 || n > 999) { report.error("tables", row, label, "Masa numarası 1-999 arası olmalı"); continue; }
            if (!seen.add(n)) { report.error("tables", row, label, "Dosyada aynı numara iki kez var"); continue; }
            if (tableRepository.existsByNumber(n)) { report.skip("tables", row, label, "Sistemde zaten var"); continue; }
            BigDecimal cap = number(r, "capacity", errs, "Kapasite");
            int c = cap == null ? 4 : cap.intValue();
            if (c < 1 || c > 30) errs.add("Kapasite 1-30 kişi olmalı");
            String area = text(r, "area");
            if (area != null && area.length() > 40) errs.add("Bölüm adı en fazla 40 karakter");
            if (!errs.isEmpty()) { report.error("tables", row, label, String.join("; ", errs)); continue; }
            out.add(new int[] {n, c});
            areas.add(area);
            report.create("tables", row, label, (area != null ? area : "Salon") + " · " + c + " kişilik");
        }
    }

    // ── Yardimcilar ────────────────────────────────────────────

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> rows(Object o) {
        if (!(o instanceof List<?> list)) return List.of();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object x : list) if (x instanceof Map<?, ?> m) out.add((Map<String, Object>) m);
        return out;
    }

    private static int rowNo(Map<String, Object> r, int index) {
        Object v = r.get("_row");
        if (v instanceof Number n) return n.intValue();
        return index + 2; // Excel'de 1. satir basliktir
    }

    private static String text(Map<String, Object> r, String key) {
        Object v = r.get(key);
        if (v == null) return null;
        String s = v.toString().trim();
        return s.isEmpty() ? null : s;
    }

    /** Sayi: Excel'den sayi ya da "1.250,50" / "1250.5" bicimli metin gelebilir */
    static BigDecimal number(Map<String, Object> r, String key, List<String> errs, String label) {
        Object v = r.get(key);
        if (v == null) return null;
        if (v instanceof Number n) {
            BigDecimal d = new BigDecimal(n.toString());
            if (d.signum() < 0) { errs.add(label + " negatif olamaz"); return null; }
            return d;
        }
        String s = v.toString().trim().replace("₺", "").replace("TL", "").replace("%", "").replace(" ", "");
        if (s.isEmpty()) return null;
        if (s.contains(",")) s = s.replace(".", "").replace(",", ".");
        try {
            BigDecimal d = new BigDecimal(s);
            if (d.signum() < 0) { errs.add(label + " negatif olamaz"); return null; }
            return d;
        } catch (NumberFormatException ex) {
            errs.add(label + " sayı değil: " + v);
            return null;
        }
    }

    /** Satir bazli rapor */
    static final class Report {
        private final Map<String, List<Map<String, Object>>> rows = new LinkedHashMap<>();
        private int errors;

        Report() {
            rows.put("items", new ArrayList<>());
            rows.put("recipes", new ArrayList<>());
            rows.put("tables", new ArrayList<>());
        }

        void create(String sheet, int row, String name, String detail) { add(sheet, row, name, "CREATE", detail); }
        void skip(String sheet, int row, String name, String detail) { add(sheet, row, name, "SKIP", detail); }
        void error(String sheet, int row, String name, String detail) { errors++; add(sheet, row, name, "ERROR", detail); }
        int errorCount() { return errors; }

        private void add(String sheet, int row, String name, String status, String detail) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("row", row);
            m.put("name", name);
            m.put("status", status);
            m.put("detail", detail);
            rows.get(sheet).add(m);
        }

        Map<String, Object> toMap() {
            Map<String, Object> out = new LinkedHashMap<>();
            Map<String, Object> summary = new LinkedHashMap<>();
            for (Map.Entry<String, List<Map<String, Object>>> e : rows.entrySet()) {
                Map<String, Long> c = new LinkedHashMap<>();
                for (String st : List.of("CREATE", "SKIP", "ERROR")) {
                    c.put(st.toLowerCase(Locale.ROOT), e.getValue().stream().filter(x -> st.equals(x.get("status"))).count());
                }
                summary.put(e.getKey(), c);
            }
            out.put("summary", summary);
            out.put("errorCount", errors);
            out.put("rows", rows);
            return out;
        }
    }
}
