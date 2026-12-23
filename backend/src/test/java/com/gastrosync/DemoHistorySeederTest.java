package com.gastrosync;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;

import com.gastrosync.config.DemoHistorySeeder;
import com.gastrosync.model.Expense;
import com.gastrosync.model.TableCheck;
import com.gastrosync.repository.AppUserRepository;
import com.gastrosync.repository.CashClosingRepository;
import com.gastrosync.repository.DiningTableRepository;
import com.gastrosync.repository.ExpenseRepository;
import com.gastrosync.repository.SalesRecordRepository;
import com.gastrosync.repository.TableCheckRepository;
import com.gastrosync.service.PricingService;
import com.gastrosync.support.TestAuth;

/** Zengin demo gecmisi, gun ici canli adisyon ve gunluk bakim uctan uca calisir; fiyat uyarilari tutarlidir */
@SpringBootTest
@ActiveProfiles("test")
@TestPropertySource(properties = {
        "spring.datasource.url=jdbc:h2:mem:gastrosync_demo;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1",
        "gastrosync.seed.demo-history=true",
        "gastrosync.demo.refresh=false"})
class DemoHistorySeederTest {

    @Autowired DemoHistorySeeder seeder;
    @Autowired TableCheckRepository checkRepository;
    @Autowired SalesRecordRepository salesRepository;
    @Autowired ExpenseRepository expenseRepository;
    @Autowired CashClosingRepository cashClosingRepository;
    @Autowired DiningTableRepository tableRepository;
    @Autowired AppUserRepository userRepository;
    @Autowired PricingService pricingService;

    @AfterEach
    void cleanup() {
        TestAuth.clear();
    }

    @Test
    @DisplayName("Demo gecmisi uretilir, bugun canli doldurulur, fiyat uyarilari tutarli")
    @SuppressWarnings("unchecked")
    void demoHistoryEndToEnd() {
        seeder.seedIfNeeded();

        LocalDate yesterday = LocalDate.now().minusDays(1);
        assertEquals(yesterday, seeder.lastPaidCheckDay(), "Gecmis dune kadar uretilir");
        assertTrue(checkRepository.count() > 500, "Yeterli adisyon: " + checkRepository.count());
        assertTrue(salesRepository.count() > 1000, "Yeterli satis satiri");
        assertEquals(20, tableRepository.count(), "20 masa");
        assertTrue(cashClosingRepository.count() > 20, "Gunluk kasa sayimlari");

        List<Expense> expenses = expenseRepository.findAll();
        assertTrue(expenses.stream().anyMatch(e -> Boolean.TRUE.equals(e.getSentToAdvisor()) && !e.isFinalized()
                        && !Expense.STATUS_REJECTED.equals(e.getStatus())),
                "Mali musavirin deftere isleyecegi kayitlar bekliyor");
        assertTrue(expenses.stream().anyMatch(Expense::isFinalized), "Deftere islenmis kayitlar var");
        assertTrue(expenses.stream().anyMatch(e -> Expense.STATUS_PENDING.equals(e.getStatus())), "Onay bekleyen gider var");

        // Gun ici: tekrar cagrida ayni adisyonlar yeniden yazilmaz
        seeder.topUpToday();
        long afterFirst = checkRepository.count();
        seeder.topUpToday();
        assertTrue(checkRepository.count() - afterFirst <= 3, "Gun ici doldurma tekrarlanmaz");
        seeder.dailyMaintenance();
        assertTrue(checkRepository.findByStatus(TableCheck.OPEN).stream()
                .allMatch(c -> !c.getOpenedAt().toLocalDate().isBefore(LocalDate.now())), "Dunden acik masa kalmaz");

        // Fiyat uyarilari: "zarar" yalnizca satis fiyati basabasin altindaysa
        TestAuth.as(userRepository, "admin");
        Map<String, Object> analysis = pricingService.menuPricing(30);
        Map<String, Object> summary = (Map<String, Object>) analysis.get("summary");
        assertNotNull(summary.get("overheadRatioPercent"), "Yeterli satis verisiyle genel gider orani hesaplanir");
        List<Map<String, Object>> recipes = (List<Map<String, Object>>) analysis.get("recipes");
        for (Map<String, Object> r : recipes) {
            if (!"LOSS".equals(r.get("priceAction"))) continue;
            BigDecimal sale = (BigDecimal) r.get("salePrice");
            BigDecimal breakEven = (BigDecimal) r.get("breakEvenPrice");
            assertTrue(sale.compareTo(breakEven) < 0, r.get("name") + " zarar gorunuyor ama basabasin ustunde");
        }
        long losses = recipes.stream().filter(r -> "LOSS".equals(r.get("priceAction"))).count();
        assertTrue(losses <= recipes.size() / 4, "Demo menude zarar eden urun az olmali: " + losses + "/" + recipes.size());
    }
}
