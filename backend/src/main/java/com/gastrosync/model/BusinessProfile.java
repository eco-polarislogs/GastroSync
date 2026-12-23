package com.gastrosync.model;

import java.time.LocalDateTime;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/**
 * Isletme profili: restoranin kimlik bilgileri (tek satir, id = 1).
 * Isletme sahibi (Yonetici) uygulamadan girer; fis, e-Arsiv ve yazici ciktilari buradan okunur.
 * Her kurulum tek bir restorana aittir.
 */
@Entity
@Table(name = "business_profile")
public class BusinessProfile {

    public static final long SINGLETON_ID = 1L;

    @Id
    private Long id = SINGLETON_ID;

    @Column(name = "restaurant_name", length = 80)
    private String restaurantName;

    @Column(name = "company_title", length = 200)
    private String companyTitle;

    @Column(name = "tax_id", length = 11)
    private String taxId;

    @Column(name = "tax_office", length = 80)
    private String taxOffice;

    @Column(length = 250)
    private String address;

    @Column(length = 60)
    private String city;

    @Column(length = 30)
    private String phone;

    @Column(name = "receipt_footer", length = 120)
    private String receiptFooter;

    @Column(name = "updated_at")
    private LocalDateTime updatedAt;

    @Column(name = "updated_by", length = 120)
    private String updatedBy;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getRestaurantName() { return restaurantName; }
    public void setRestaurantName(String restaurantName) { this.restaurantName = restaurantName; }
    public String getCompanyTitle() { return companyTitle; }
    public void setCompanyTitle(String companyTitle) { this.companyTitle = companyTitle; }
    public String getTaxId() { return taxId; }
    public void setTaxId(String taxId) { this.taxId = taxId; }
    public String getTaxOffice() { return taxOffice; }
    public void setTaxOffice(String taxOffice) { this.taxOffice = taxOffice; }
    public String getAddress() { return address; }
    public void setAddress(String address) { this.address = address; }
    public String getCity() { return city; }
    public void setCity(String city) { this.city = city; }
    public String getPhone() { return phone; }
    public void setPhone(String phone) { this.phone = phone; }
    public String getReceiptFooter() { return receiptFooter; }
    public void setReceiptFooter(String receiptFooter) { this.receiptFooter = receiptFooter; }
    public LocalDateTime getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(LocalDateTime updatedAt) { this.updatedAt = updatedAt; }
    public String getUpdatedBy() { return updatedBy; }
    public void setUpdatedBy(String updatedBy) { this.updatedBy = updatedBy; }
}
