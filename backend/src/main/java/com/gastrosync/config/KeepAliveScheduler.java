package com.gastrosync.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.LocalTime;
import java.time.ZoneId;

/**
 * Bulut uyku engelleyici.
 *
 * Render ucretsiz planinda sunucu 15 dk disaridan istek almazsa uyur ve ilk istekte 1-2 dk icinde
 * uyanir; bu sure mobil uygulamada "sunucu yanit vermedi" hatasina yol acar. Bu bilesen calisma
 * saatlerinde her 10 dakikada bir sunucunun KENDI herkese acik adresine (Render vekil sunucusu
 * uzerinden) hafif bir istek atar; boylece sunucu uyumaz.
 *
 * - Adres yoksa (yerel gelistirme, ozel sunucu) hicbir sey yapmaz.
 * - /actuator/health/liveness veritabanina dokunmaz: Neon veritabani bosta uyuyabilir, kota harcanmaz.
 * - Gece saatlerinde ping atilmaz: ucretsiz planin aylik 750 saatlik kotasi korunur.
 *   Sabah ilk uyandirmayi depodaki GitHub Actions is akisi (.github/workflows/keep-alive.yml) yapar.
 */
@Component
@EnableScheduling
public class KeepAliveScheduler {

    private static final Logger log = LoggerFactory.getLogger(KeepAliveScheduler.class);
    private static final ZoneId ZONE = ZoneId.of("Europe/Istanbul");

    private final String baseUrl;
    private final int startHour;
    private final int endHour;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    public KeepAliveScheduler(@Value("${gastrosync.keepalive.enabled:}") String enabledSetting,
                              @Value("${gastrosync.seed.demo-data:false}") boolean demoMode,
                              @Value("${gastrosync.keepalive.url:}") String baseUrl,
                              @Value("${gastrosync.keepalive.start-hour:6}") int startHour,
                              @Value("${gastrosync.keepalive.end-hour:5}") int endHour) {
        // Acikca ayarlanmadiysa: gercek restoranda acik, DEMO sunucusunda kapali (demo yalnizca acildiginda uyanir;
        // ayni Render hesabindaki gercek restoran sunucusu aylik 750 saatlik ucretsiz kotayi kullanabilsin)
        boolean enabled = enabledSetting == null || enabledSetting.isBlank() ? !demoMode : Boolean.parseBoolean(enabledSetting.trim());
        if (!enabled && demoMode) log.info("Uyku engelleyici demo sunucusunda kapali (GASTROSYNC_KEEPALIVE_ENABLED=true ile acilir)");
        this.baseUrl = !enabled || baseUrl == null ? "" : baseUrl.trim().replaceAll("/+$", "");
        this.startHour = startHour;
        this.endHour = endHour;
        if (!this.baseUrl.isEmpty()) {
            log.info("Uyku engelleyici etkin: {} ({}:00-{}:00 Istanbul)", this.baseUrl, startHour, endHour);
        }
    }

    /** Calisma saati icinde mi? Bitis baslangictan kucukse aralik gece yarisini asar. */
    static boolean isActiveHour(int hour, int start, int end) {
        if (start == end) return true;
        return start < end ? hour >= start && hour < end : hour >= start || hour < end;
    }

    @Scheduled(initialDelay = 60_000, fixedDelay = 600_000)
    public void ping() {
        if (baseUrl.isEmpty() || !isActiveHour(LocalTime.now(ZONE).getHour(), startHour, endHour)) return;
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(baseUrl + "/actuator/health/liveness"))
                    .timeout(Duration.ofSeconds(20)).GET().build();
            HttpResponse<Void> res = http.send(req, HttpResponse.BodyHandlers.discarding());
            if (res.statusCode() >= 400) log.warn("Uyku engelleyici yaniti: HTTP {}", res.statusCode());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (Exception e) {
            log.warn("Uyku engelleyici istegi basarisiz: {}", e.getMessage());
        }
    }
}
