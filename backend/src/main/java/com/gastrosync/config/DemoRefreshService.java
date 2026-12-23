package com.gastrosync.config;

import java.sql.Connection;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.locks.ReentrantLock;
import java.util.stream.Collectors;

import javax.sql.DataSource;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Canli demo verisi (yalnizca GASTROSYNC_SEED_DEMO_DATA=true iken).
 *
 * Demo restoranin her gun "yasiyor" gorunmesi icin:
 *  - Acilista ve her sabah: veri bayatsa (son odenmis adisyon dunden eskiyse, hic yoksa ya da ay degistiyse)
 *    islem tablolari bosaltilir ve son ~1,5 aylik gecmis bugune kadar yeniden uretilir. Kullanici hesaplari,
 *    oturumlar, masalar, yazicilar ve denetim kayitlari korunur.
 *  - Bayat degilse yalnizca gunluk bakim yapilir: dunun kasa sayimi, acik kalan demo masalari, azalan stok alimi.
 *  - Gun icinde her 15 dakikada bir, saati gelmis adisyonlar (satis + stok tuketimi) eklenir.
 * Boylece kullanicinin gun icinde yaptigi degisiklikler korunur; uzun aradan sonra demo kendini yeniler.
 *
 * GASTROSYNC_DEMO_REFRESH=false ile kapatilir. Gercek restoranda demo modu zaten kapali olmalidir.
 */
@Component
@EnableScheduling
public class DemoRefreshService {

    private static final Logger log = LoggerFactory.getLogger(DemoRefreshService.class);

    /** Yeniden uretimde KORUNAN tablolar (diger tum tablolar bosaltilir) */
    private static final Set<String> KEEP = Set.of("users", "refresh_tokens", "device_tokens", "dining_tables",
            "printers", "audit_logs", "business_profile", "flyway_schema_history");

    private final DemoHistorySeeder historySeeder;
    private final DataSeeder dataSeeder;
    private final JdbcTemplate jdbc;
    private final DataSource dataSource;
    private final boolean enabled;
    private final ReentrantLock lock = new ReentrantLock();
    private volatile boolean ready;

    public DemoRefreshService(DemoHistorySeeder historySeeder, DataSeeder dataSeeder, JdbcTemplate jdbc, DataSource dataSource,
                              @Value("${gastrosync.demo.refresh:true}") boolean refresh) {
        this.historySeeder = historySeeder;
        this.dataSeeder = dataSeeder;
        this.jdbc = jdbc;
        this.dataSource = dataSource;
        this.enabled = refresh && historySeeder.isEnabled();
    }

    @EventListener(ApplicationReadyEvent.class)
    public void onReady() {
        if (!enabled) return;
        Thread t = new Thread(() -> {
            morning();
            ready = true;
        }, "demo-refresh");
        t.setDaemon(true);
        t.start();
    }

    /** Her sabah (sunucu gece uyuduysa uyanista onReady ayni isi yapar) */
    @Scheduled(cron = "0 5 7 * * *", zone = "Europe/Istanbul")
    public void morning() {
        if (!enabled || !lock.tryLock()) return;
        try {
            if (isStale()) {
                regenerate();
            } else {
                historySeeder.dailyMaintenance();
            }
            int added = historySeeder.topUpToday();
            if (added > 0) log.info("Demo: bugune {} adisyon eklendi", added);
        } catch (RuntimeException ex) {
            log.error("Demo yenileme basarisiz", ex);
        } finally {
            lock.unlock();
        }
    }

    /** Gun icinde saati gelen adisyonlar */
    @Scheduled(initialDelay = 300_000, fixedDelay = 900_000)
    public void tick() {
        if (!enabled || !ready || !lock.tryLock()) return;
        try {
            if (isStale()) {
                regenerate();
            }
            historySeeder.topUpToday();
        } catch (RuntimeException ex) {
            log.warn("Demo gun ici guncelleme basarisiz: {}", ex.getMessage());
        } finally {
            lock.unlock();
        }
    }

    boolean isStale() {
        LocalDate last = historySeeder.lastPaidCheckDay();
        LocalDate today = LocalDate.now();
        if (last == null) return true;
        // Bir gunden uzun bosluk ya da yeni ay (aylik sabit giderler ve donem kapanisi yeniden kurulsun)
        return last.isBefore(today.minusDays(1)) || !YearMonth.from(last).equals(YearMonth.from(today));
    }

    private void regenerate() {
        if (!isPostgres()) {
            log.warn("Demo yenileme yalnizca PostgreSQL'de desteklenir; atlandi");
            return;
        }
        long started = System.currentTimeMillis();
        List<String> tables = jdbc.queryForList(
                "SELECT tablename FROM pg_tables WHERE schemaname = current_schema()", String.class);
        List<String> wipe = tables.stream().filter(t -> !KEEP.contains(t.toLowerCase(Locale.ROOT))).toList();
        if (!wipe.isEmpty()) {
            String list = wipe.stream().map(t -> "\"" + t.replace("\"", "") + "\"").collect(Collectors.joining(", "));
            jdbc.execute("TRUNCATE TABLE " + list + " RESTART IDENTITY CASCADE");
        }
        log.warn("Demo verisi yenileniyor: {} tablo bosaltildi", wipe.size());
        dataSeeder.seedCatalog();
        historySeeder.ensureDemoTables();
        historySeeder.seedIfNeeded();
        log.warn("Demo verisi yenilendi ({} sn)", (System.currentTimeMillis() - started) / 1000);
    }

    private boolean isPostgres() {
        try (Connection c = dataSource.getConnection()) {
            return c.getMetaData().getDatabaseProductName().toLowerCase(Locale.ROOT).contains("postgres");
        } catch (Exception ex) {
            return false;
        }
    }
}
