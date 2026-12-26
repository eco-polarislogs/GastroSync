package com.gastrosync.service;

import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.Map;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

import com.gastrosync.model.BusinessProfile;
import com.gastrosync.repository.BusinessProfileRepository;
import com.gastrosync.security.CurrentUserService;
import com.gastrosync.security.Permissions;

/**
 * Isletme profili. Kayit yoksa (yeni kurulum) sunucu ayarlarindaki degerler yalnizca BASLANGIC onerisi olarak
 * kullanilir; demo sunucusu bu yolla ornek bilgilerle acilir. Gercek restoranda isletme sahibi kendi bilgilerini
 * Kurulum ekranindan girer ve o andan itibaren yalnizca bu kayit gecerlidir.
 */
@Service
public class BusinessProfileService {

    private final BusinessProfileRepository repository;
    private final CurrentUserService currentUserService;
    private final AuditService auditService;
    private final NotificationService notificationService;
    private final BusinessProfile defaults;

    public BusinessProfileService(BusinessProfileRepository repository, CurrentUserService currentUserService,
                                  AuditService auditService, NotificationService notificationService,
                                  @Value("${gastrosync.restaurant.name:}") String name,
                                  @Value("${gastrosync.company.title:}") String title,
                                  @Value("${gastrosync.company.vkn:}") String vkn,
                                  @Value("${gastrosync.company.tax-office:}") String taxOffice,
                                  @Value("${gastrosync.company.address:}") String address,
                                  @Value("${gastrosync.company.city:}") String city,
                                  @Value("${gastrosync.restaurant.receipt-footer:Afiyet olsun!}") String footer) {
        this.repository = repository;
        this.currentUserService = currentUserService;
        this.auditService = auditService;
        this.notificationService = notificationService;
        BusinessProfile d = new BusinessProfile();
        d.setRestaurantName(blank(name));
        d.setCompanyTitle(blank(title));
        d.setTaxId(blank(vkn));
        d.setTaxOffice(blank(taxOffice));
        d.setAddress(blank(address));
        d.setCity(blank(city));
        d.setReceiptFooter(blank(footer));
        this.defaults = d;
    }

    /** Demo: ornek bilgilerle profil kaydi olustur (yoksa) */
    public void seedDemoProfile() {
        if (repository.existsById(BusinessProfile.SINGLETON_ID) || defaults.getRestaurantName() == null) return;
        BusinessProfile p = new BusinessProfile();
        p.setRestaurantName(defaults.getRestaurantName());
        p.setCompanyTitle(defaults.getCompanyTitle());
        p.setTaxId(defaults.getTaxId());
        p.setTaxOffice(defaults.getTaxOffice());
        p.setAddress(defaults.getAddress());
        p.setCity(defaults.getCity());
        p.setReceiptFooter(defaults.getReceiptFooter());
        p.setUpdatedAt(LocalDateTime.now());
        p.setUpdatedBy("Demo kurulumu");
        repository.save(p);
    }

    /** Gecerli profil (kayit yoksa baslangic degerleri; asla null degil) */
    public BusinessProfile current() {
        return repository.findById(BusinessProfile.SINGLETON_ID).orElse(defaults);
    }

    /** Restoranin ekranlarda ve fislerde gorunen adi */
    public String displayName() {
        BusinessProfile p = current();
        if (p.getRestaurantName() != null) return p.getRestaurantName();
        if (p.getCompanyTitle() != null) return p.getCompanyTitle();
        return "GastroSync Restoran";
    }

    public String receiptFooter() {
        String f = current().getReceiptFooter();
        return f != null ? f : "Afiyet olsun!";
    }

    /** e-Arsiv icin unvan + gecerli VKN/TCKN girilmis mi */
    public boolean fiscalReady() {
        BusinessProfile p = current();
        return p.getCompanyTitle() != null && p.getTaxId() != null && p.getTaxId().matches("^[0-9]{10,11}$");
    }

    /** Sahibi bilgileri kaydetti mi (kurulum adimi) */
    public boolean savedByOwner() {
        return repository.existsById(BusinessProfile.SINGLETON_ID);
    }

    public Map<String, Object> view() {
        BusinessProfile p = current();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("restaurantName", p.getRestaurantName());
        m.put("displayName", displayName());
        m.put("companyTitle", p.getCompanyTitle());
        m.put("taxId", p.getTaxId());
        m.put("taxOffice", p.getTaxOffice());
        m.put("address", p.getAddress());
        m.put("city", p.getCity());
        m.put("phone", p.getPhone());
        m.put("receiptFooter", p.getReceiptFooter());
        m.put("fiscalReady", fiscalReady());
        m.put("saved", savedByOwner());
        m.put("updatedAt", p.getUpdatedAt());
        m.put("updatedBy", p.getUpdatedBy());
        m.put("canEdit", currentUserService.can(Permissions.P.BUSINESS_PROFILE_EDIT));
        return m;
    }

    public Map<String, Object> update(Map<String, Object> body) {
        if (!currentUserService.can(Permissions.P.BUSINESS_PROFILE_EDIT)) {
            throw new AccessDeniedException("Isletme bilgilerini yalnizca isletme sahibi (Yonetici) degistirebilir");
        }
        BusinessProfile p = repository.findById(BusinessProfile.SINGLETON_ID).orElseGet(BusinessProfile::new);
        // Zorunlu alanlar: VUK 230 / e-Arsiv geregi fiste bulunmasi gereken kimlik bilgileri
        String name = required(body, "restaurantName", "Restoran adı", 80);
        String title = required(body, "companyTitle", "Ticari ünvan", 200);
        String taxId = required(body, "taxId", "VKN / TCKN", 14).replaceAll("\\s", "");
        if (!taxId.matches("^[0-9]{10}$") && !taxId.matches("^[0-9]{11}$")) {
            throw new IllegalArgumentException("VKN 10 haneli, şahıs işletmesinde TCKN 11 haneli olmalıdır");
        }
        String taxOffice = required(body, "taxOffice", "Vergi dairesi", 80);
        String address = required(body, "address", "Adres", 250);
        String city = required(body, "city", "Şehir", 60);
        String phone = required(body, "phone", "Telefon", 30);
        String phoneDigits = phone.replaceAll("[^0-9]", "");
        if (!phone.matches("^[0-9+()\\s-]+$") || phoneDigits.length() < 10 || phoneDigits.length() > 13) {
            throw new IllegalArgumentException("Geçerli bir telefon numarası giriniz (ör. 0212 555 12 34)");
        }
        String before = summary(p);
        p.setRestaurantName(name);
        p.setCompanyTitle(title);
        p.setTaxId(taxId);
        p.setTaxOffice(taxOffice);
        p.setAddress(address);
        p.setCity(city);
        p.setPhone(phone);
        p.setReceiptFooter(optional(body, "receiptFooter", "Fiş alt notu", 120));
        p.setUpdatedAt(LocalDateTime.now());
        p.setUpdatedBy(currentUserService.displayName());
        repository.save(p);
        auditService.log("BUSINESS_PROFILE_UPDATED", "SETTINGS", BusinessProfile.SINGLETON_ID, before, summary(p),
                "Isletme bilgileri guncellendi");
        notificationService.publish("/topic/business-profile", Map.of("type", "UPDATED"));
        return view();
    }

    private static String summary(BusinessProfile p) {
        return (p.getRestaurantName() == null ? "-" : p.getRestaurantName()) + " | " + (p.getTaxId() == null ? "-" : p.getTaxId());
    }

    private static String required(Map<String, Object> body, String key, String label, int max) {
        String v = optional(body, key, label, max);
        if (v == null) throw new IllegalArgumentException(label + " zorunludur");
        return v;
    }

    private static String optional(Map<String, Object> body, String key, String label, int max) {
        Object o = body.get(key);
        String v = o == null ? null : blank(o.toString());
        if (v != null && v.length() > max) throw new IllegalArgumentException(label + " en fazla " + max + " karakter olabilir");
        return v;
    }

    private static String blank(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }
}
