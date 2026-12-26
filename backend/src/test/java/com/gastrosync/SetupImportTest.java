package com.gastrosync;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import com.gastrosync.exception.BusinessRuleException;
import com.gastrosync.model.InventoryItem;
import com.gastrosync.model.Recipe;
import com.gastrosync.repository.AppUserRepository;
import com.gastrosync.repository.DiningTableRepository;
import com.gastrosync.repository.InventoryItemRepository;
import com.gastrosync.repository.RecipeRepository;
import com.gastrosync.security.JwtTokenProvider;
import com.gastrosync.service.BusinessProfileService;
import com.gastrosync.service.FiscalService;
import com.gastrosync.service.SetupService;
import org.springframework.http.MediaType;
import com.gastrosync.support.TestAuth;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class SetupImportTest {

    @Autowired SetupService setupService;
    @Autowired AppUserRepository userRepository;
    @Autowired InventoryItemRepository itemRepository;
    @Autowired RecipeRepository recipeRepository;
    @Autowired DiningTableRepository tableRepository;
    @Autowired MockMvc mvc;
    @Autowired JwtTokenProvider jwt;
    @Autowired BusinessProfileService businessProfileService;
    @Autowired FiscalService fiscalService;

    @AfterEach
    void cleanup() {
        TestAuth.clear();
    }

    private static Map<String, Object> payload(String suffix, boolean withError) {
        return Map.of(
                "items", List.of(
                        Map.of("name", "Kurulum Unu " + suffix, "category", "Kuru Gıda", "unit", "kg", "currentStock", 25,
                                "minStock", "5", "unitCost", "32,50", "supplier", "Değirmen A.Ş."),
                        Map.of("name", "Kurulum Sütü " + suffix, "category", "Süt Ürünleri", "unit", "LT", "currentStock", "12",
                                "minStock", 4, "unitCost", 38)),
                "recipes", List.of(
                        Map.of("name", "Kurulum Krep " + suffix, "category", "Tatlı", "salePrice", "180", "vatRate", 10,
                                "ingredient", "Kurulum Unu " + suffix, "quantity", 120, "ingredientUnit", "g"),
                        Map.of("name", "Kurulum Krep " + suffix, "ingredient", "Kurulum Sütü " + suffix, "quantity", "0,2"),
                        withError
                                ? Map.of("name", "Hatalı Tarif " + suffix, "salePrice", 90, "ingredient", "Olmayan Malzeme", "quantity", 1)
                                : Map.of("name", "Sütlü İçecek " + suffix, "category", "İçecek", "salePrice", 60,
                                         "ingredient", "Kurulum Sütü " + suffix, "quantity", 250, "ingredientUnit", "ml")),
                "tables", List.of(Map.of("number", 901, "area", "Bahçe", "capacity", 6), Map.of("number", 902)));
    }

    @Test
    @DisplayName("Onizleme yazmaz, hatali dosya hic aktarilmaz, dogru dosya tek seferde aktarilir")
    @SuppressWarnings("unchecked")
    void previewRejectThenImport() {
        TestAuth.as(userRepository, "manager");
        long itemsBefore = itemRepository.count();

        Map<String, Object> preview = setupService.importData(payload("A", true), true);
        assertEquals(1, preview.get("errorCount"));
        assertEquals(itemsBefore, itemRepository.count(), "Onizleme hicbir sey yazmaz");
        Map<String, Object> rows = (Map<String, Object>) preview.get("rows");
        Map<String, Object> bad = ((List<Map<String, Object>>) rows.get("recipes")).stream()
                .filter(r -> "ERROR".equals(r.get("status"))).findFirst().orElseThrow();
        assertTrue(String.valueOf(bad.get("detail")).contains("stokta yok"), "Hata nedeni anlasilir: " + bad.get("detail"));

        assertThrows(BusinessRuleException.class, () -> setupService.importData(payload("A", true), false));
        assertEquals(itemsBefore, itemRepository.count(), "Hatali dosyada yarim kurulum olmaz");

        Map<String, Object> done = setupService.importData(payload("A", false), false);
        assertEquals(Boolean.TRUE, done.get("imported"));
        assertEquals(itemsBefore + 2, itemRepository.count());
        InventoryItem flour = itemRepository.findAll().stream().filter(i -> i.getName().equals("Kurulum Unu A")).findFirst().orElseThrow();
        assertEquals(0, new BigDecimal("32.50").compareTo(flour.getUnitCost()), "Virgullu sayi okunur");
        assertEquals(0, new BigDecimal("25").compareTo(flour.getCurrentStock()), "Acilis stogu islenir");
        InventoryItem milk = itemRepository.findAll().stream().filter(i -> i.getName().equals("Kurulum Sütü A")).findFirst().orElseThrow();
        assertEquals("lt", milk.getUnit(), "Birim kucuk harfe cevrilir");

        Recipe crepe = recipeRepository.findAll().stream().filter(r -> r.getName().equals("Kurulum Krep A")).findFirst().orElseThrow();
        assertTrue(crepe.getIngredientsJson().contains("0.12"), "Gram -> kg cevrilir: " + crepe.getIngredientsJson());
        assertTrue(crepe.getIngredientsJson().contains("Kurulum Sütü A"), "Ayni adli satirlar tek recetede toplanir");
        assertTrue(Boolean.TRUE.equals(crepe.getPriceApproved()), "Mudur aktarirsa fiyat onayli");
        assertTrue(tableRepository.existsByNumber(901) && tableRepository.existsByNumber(902));

        // Tekrar aktarma: mevcutlar atlanir, hata yok
        Map<String, Object> again = setupService.importData(payload("A", false), true);
        assertEquals(0, again.get("errorCount"));
        Map<String, Object> summary = (Map<String, Object>) again.get("summary");
        assertEquals(2L, ((Map<String, Object>) summary.get("items")).get("skip"));
        assertEquals(0L, ((Map<String, Object>) summary.get("recipes")).get("create"));

        Map<String, Object> status = setupService.status();
        assertFalse(((List<?>) status.get("steps")).isEmpty());
    }

    @Test
    @DisplayName("Kurulum ekranina yalnizca Yonetici ve Mudur erisir")
    void onlyAdminAndManager() throws Exception {
        mvc.perform(get("/api/setup/status").header("Authorization", TestAuth.bearer(userRepository, jwt, "cashier")))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/setup/status").header("Authorization", TestAuth.bearer(userRepository, jwt, "admin")))
                .andExpect(status().isOk());
    }

    @Test
    @DisplayName("Isletme bilgilerini yalnizca sahibi (Yonetici) girer; fis ve e-Arsiv bu bilgiyi kullanir")
    void businessProfileOwnedByAdmin() throws Exception {
        String body = "{\"restaurantName\":\"Kebapçı Hasan\",\"companyTitle\":\"Hasan Gıda Ltd. Şti.\",\"taxId\":\"98765 43210\","
                + "\"taxOffice\":\"Kadıköy\",\"address\":\"Moda Cad. 5\",\"city\":\"İstanbul\",\"phone\":\"0216 555 12 34\","
                + "\"receiptFooter\":\"Yine bekleriz\"}";
        mvc.perform(put("/api/setup/business-profile").header("Authorization", TestAuth.bearer(userRepository, jwt, "manager"))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isForbidden());
        mvc.perform(put("/api/setup/business-profile").header("Authorization", TestAuth.bearer(userRepository, jwt, "admin"))
                        .contentType(MediaType.APPLICATION_JSON).content(body.replace("98765 43210", "12345")))
                .andExpect(status().isBadRequest());
        // Zorunlu alanlar: fiste bulunmasi gereken unvan, vergi dairesi, adres, telefon bos birakilamaz
        for (String missing : new String[]{"\"companyTitle\":\"Hasan Gıda Ltd. Şti.\"", "\"taxOffice\":\"Kadıköy\"",
                "\"address\":\"Moda Cad. 5\"", "\"phone\":\"0216 555 12 34\""}) {
            String key = missing.substring(0, missing.indexOf(':'));
            mvc.perform(put("/api/setup/business-profile").header("Authorization", TestAuth.bearer(userRepository, jwt, "admin"))
                            .contentType(MediaType.APPLICATION_JSON).content(body.replace(missing, key + ":\"  \"")))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(put("/api/setup/business-profile").header("Authorization", TestAuth.bearer(userRepository, jwt, "admin"))
                        .contentType(MediaType.APPLICATION_JSON).content(body.replace("0216 555 12 34", "12ab")))
                .andExpect(status().isBadRequest());
        mvc.perform(put("/api/setup/business-profile").header("Authorization", TestAuth.bearer(userRepository, jwt, "admin"))
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.taxId").value("9876543210"))
                .andExpect(jsonPath("$.data.saved").value(true));
        mvc.perform(get("/api/setup/business-profile").header("Authorization", TestAuth.bearer(userRepository, jwt, "cashier")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.displayName").value("Kebapçı Hasan"))
                .andExpect(jsonPath("$.data.canEdit").value(false));
        assertEquals("Yine bekleriz", businessProfileService.receiptFooter());
        assertEquals("9876543210", fiscalService.status().get("companyVkn"));
        assertEquals(Boolean.TRUE, fiscalService.status().get("companyConfigured"));
    }
}
