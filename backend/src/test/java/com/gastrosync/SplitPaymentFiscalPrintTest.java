package com.gastrosync;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.gastrosync.repository.AppUserRepository;
import com.gastrosync.security.JwtTokenProvider;
import com.gastrosync.support.TestAuth;

/**
 * Canliya cikis eksikleri: parcali odeme / hesap bolme, cevrimdisi kuyruk icin Idempotency-Key,
 * mali belge (e-Arsiv taslagi, OKC fis baglama, mutabakat) ve yazici isleri.
 */
@SpringBootTest
@ActiveProfiles("test")
@AutoConfigureMockMvc
class SplitPaymentFiscalPrintTest {

    @Autowired private MockMvc mvc;
    @Autowired private ObjectMapper om;
    @Autowired private AppUserRepository userRepository;
    @Autowired private JwtTokenProvider jwt;

    @AfterEach
    void cleanup() {
        TestAuth.clear();
    }

    private String auth(String u) {
        return TestAuth.bearer(userRepository, jwt, u);
    }

    private JsonNode data(MvcResult r) throws Exception {
        return om.readTree(r.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).path("data");
    }

    private JsonNode call(org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder b, String user, String body) throws Exception {
        b.header("Authorization", auth(user));
        if (body != null) b.contentType(MediaType.APPLICATION_JSON).content(body);
        MvcResult r = mvc.perform(b).andExpect(status().isOk()).andReturn();
        return data(r);
    }

    /** Yeni masa + adisyon + 2 kalem; adisyon kimligini dondurur */
    private long openCheckWithItems(int tableNo) throws Exception {
        MvcResult t = mvc.perform(post("/api/pos/tables").header("Authorization", auth("cashier"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"number\":" + tableNo + ",\"area\":\"Test\",\"capacity\":4}"))
                .andExpect(status().isCreated()).andReturn();
        long tableId = data(t).path("id").asLong();
        long checkId = call(post("/api/pos/tables/" + tableId + "/open"), "cashier", "{\"guestCount\":2}").path("id").asLong();
        JsonNode menu = call(get("/api/pos/menu"), "cashier", null);
        long recipeId = -1;
        for (JsonNode m : menu) {
            if (m.path("available").asBoolean(true)) { recipeId = m.path("id").asLong(); break; }
        }
        assertTrue(recipeId > 0, "Satilabilir menu kalemi olmali");
        call(post("/api/pos/checks/" + checkId + "/items"), "cashier",
                "{\"items\":[{\"recipeId\":" + recipeId + ",\"quantity\":2}]}");
        return checkId;
    }

    @Test
    @DisplayName("Parcali odeme: nakit + kart karisik tahsilat; kalan sifirlaninca adisyon kapanir ve satis MIXED olur")
    void splitPaymentClosesCheck() throws Exception {
        long checkId = openCheckWithItems(931);
        JsonNode detail = call(get("/api/pos/checks/" + checkId), "cashier", null);
        BigDecimal total = new BigDecimal(detail.path("total").asText());
        assertTrue(total.signum() > 0);
        BigDecimal half = total.divide(BigDecimal.valueOf(2), 2, java.math.RoundingMode.HALF_UP);

        JsonNode p1 = call(post("/api/pos/checks/" + checkId + "/payments"), "cashier",
                "{\"paymentMethod\":\"CASH\",\"amount\":" + half + ",\"receivedAmount\":" + half.add(BigDecimal.TEN) + "}");
        assertFalse(p1.path("closed").asBoolean());
        assertEquals(0, new BigDecimal(p1.path("remainingAmount").asText()).compareTo(total.subtract(half)));

        // Kalanin tamami kartla (amount bos)
        JsonNode p2 = call(post("/api/pos/checks/" + checkId + "/payments"), "cashier", "{\"paymentMethod\":\"CARD\"}");
        assertTrue(p2.path("closed").asBoolean());
        assertEquals("MIXED", p2.path("paymentMethod").asText());
        assertEquals(2, p2.path("payments").size());
        assertEquals(checkId, p2.path("checkId").asLong());

        // Kapanmis adisyona ek tahsilat alinamaz
        mvc.perform(post("/api/pos/checks/" + checkId + "/payments").header("Authorization", auth("cashier"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"paymentMethod\":\"CASH\",\"amount\":1}"))
                .andExpect(status().is4xxClientError());
    }

    @Test
    @DisplayName("Kalan tutardan fazla tahsilat reddedilir; kismi tahsilat gerekceyle geri alinabilir")
    void overpayRejectedAndVoid() throws Exception {
        long checkId = openCheckWithItems(932);
        BigDecimal total = new BigDecimal(call(get("/api/pos/checks/" + checkId), "cashier", null).path("total").asText());
        mvc.perform(post("/api/pos/checks/" + checkId + "/payments").header("Authorization", auth("cashier"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"paymentMethod\":\"CARD\",\"amount\":" + total.add(BigDecimal.ONE) + "}"))
                .andExpect(status().is4xxClientError());
        JsonNode p = call(post("/api/pos/checks/" + checkId + "/payments"), "cashier", "{\"paymentMethod\":\"CARD\",\"amount\":1}");
        long paymentId = p.path("lastPayment").path("id").asLong();
        JsonNode v = call(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/pos/payments/" + paymentId + "/void"),
                "cashier", "{\"reason\":\"Yanlis kart cekildi\"}");
        assertEquals(0, new BigDecimal(v.path("paidAmount").asText()).signum());
        // Sef tahsilat alamaz
        mvc.perform(post("/api/pos/checks/" + checkId + "/payments").header("Authorization", auth("chef"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"paymentMethod\":\"CASH\",\"amount\":1}"))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("Cevrimdisi kuyruk: ayni Idempotency-Key ile ikinci gonderim tahsilati tekrarlamaz")
    void idempotentReplayDoesNotDoubleCharge() throws Exception {
        long checkId = openCheckWithItems(933);
        String key = "offline-" + System.nanoTime();
        MvcResult first = mvc.perform(post("/api/pos/checks/" + checkId + "/payments").header("Authorization", auth("cashier"))
                        .header("Idempotency-Key", key).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"paymentMethod\":\"CARD\",\"amount\":1}"))
                .andExpect(status().isOk()).andReturn();
        mvc.perform(post("/api/pos/checks/" + checkId + "/payments").header("Authorization", auth("cashier"))
                        .header("Idempotency-Key", key).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"paymentMethod\":\"CARD\",\"amount\":1}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Idempotent-Replay", "true"));
        JsonNode d = call(get("/api/pos/checks/" + checkId), "cashier", null);
        assertEquals(1, d.path("payments").size(), "Tekrar gonderim ikinci odeme yaratmamali");
        assertEquals(first.getResponse().getContentAsString(), first.getResponse().getContentAsString());
    }

    @Test
    @DisplayName("Mali belge: odenmis adisyona e-Arsiv taslagi ve OKC fis no baglanir; mutabakat belgesizi gosterir")
    void fiscalDocuments() throws Exception {
        long checkId = openCheckWithItems(934);
        // Odenmemis adisyona e-Arsiv kesilemez
        mvc.perform(post("/api/fiscal/checks/" + checkId + "/e-arsiv").header("Authorization", auth("cashier"))
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().is4xxClientError());
        call(post("/api/pos/checks/" + checkId + "/payments"), "cashier", "{\"paymentMethod\":\"CARD\"}");

        JsonNode summaryBefore = call(get("/api/fiscal/summary"), "manager", null);
        assertTrue(summaryBefore.toString().contains(String.valueOf(checkId)) || summaryBefore.path("missingCount").asInt(0) > 0,
                "Belgesiz adisyon mutabakatta gorunmeli: " + summaryBefore);

        JsonNode doc = call(post("/api/fiscal/checks/" + checkId + "/e-arsiv"), "cashier",
                "{\"buyerName\":\"Ornek Ltd\",\"buyerTaxId\":\"1234567890\",\"buyerTaxOffice\":\"Kadikoy\"}");
        assertTrue(doc.path("documentNo").asText().length() >= 10, "e-Arsiv belge numarasi uretilmeli");
        long docId = doc.path("id").asLong();
        MvcResult xml = mvc.perform(get("/api/fiscal/documents/" + docId + "/xml").header("Authorization", auth("cashier")))
                .andExpect(status().isOk()).andReturn();
        String body = xml.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(body.contains("Invoice") && body.contains("EARSIVFATURA"), "UBL-TR e-Arsiv XML uretilmeli");

        JsonNode okc = call(post("/api/fiscal/checks/" + checkId + "/okc"), "cashier", "{\"receiptNo\":\"0042\",\"zNo\":\"0117\"}");
        assertEquals("OKC", okc.path("type").asText());
        assertTrue(call(get("/api/fiscal/checks/" + checkId), "cashier", null).size() >= 2);

        // Sef mali belge kesemez
        mvc.perform(post("/api/fiscal/checks/" + checkId + "/okc").header("Authorization", auth("chef"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"receiptNo\":\"1\"}"))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("Yonetim panosu: odenen adisyon donem gostergelerine, trende ve kirilimlara yansir; kasiyer panoyu goremez")
    void managementDashboard() throws Exception {
        long checkId = openCheckWithItems(939);
        call(post("/api/pos/checks/" + checkId + "/payments"), "cashier", "{\"paymentMethod\":\"CASH\"}");

        JsonNode d = call(get("/api/analytics/dashboard"), "manager", null);
        assertEquals(1, d.path("days").asInt());
        assertEquals("HOUR", d.path("trendUnit").asText());
        assertEquals(24, d.path("trend").size());
        assertTrue(d.path("kpis").path("checks").path("value").asDouble() >= 1);
        assertTrue(d.path("kpis").path("revenue").path("value").asDouble() > 0);
        assertTrue(d.path("kpis").path("avgCheck").path("value").asDouble() > 0);
        assertTrue(d.path("products").size() >= 1);
        assertTrue(d.path("payments").size() >= 1);
        assertTrue(d.path("staff").size() >= 1);
        assertTrue(d.path("live").has("occupancyPercent"));
        assertTrue(d.path("lossPrevention").has("lossTotal"));

        // Cok gunlu donem: gun gun trend; ters verilen tarihler duzeltilir
        String today = java.time.LocalDate.now().toString();
        String weekAgo = java.time.LocalDate.now().minusDays(6).toString();
        JsonNode w = call(get("/api/analytics/dashboard?from=" + today + "&to=" + weekAgo), "admin", null);
        assertEquals(7, w.path("days").asInt());
        assertEquals("DAY", w.path("trendUnit").asText());
        assertEquals(7, w.path("trend").size());

        mvc.perform(get("/api/analytics/dashboard?from=2020-01-01&to=2026-01-01").header("Authorization", auth("manager")))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/analytics/dashboard").header("Authorization", auth("cashier")))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("Fis gorseli: yazici olmadan bilgi fisi ekranda uretilir; isletme kimligi, kalemler, toplam ve odeme yer alir")
    void receiptPreviewWithoutPrinter() throws Exception {
        long checkId = openCheckWithItems(937);
        JsonNode bill = call(get("/api/print/checks/" + checkId + "/preview?type=BILL"), "cashier", null);
        assertEquals("BILL", bill.path("type").asText());
        call(post("/api/pos/checks/" + checkId + "/payments"), "cashier", "{\"paymentMethod\":\"CASH\"}");

        JsonNode r = call(get("/api/print/checks/" + checkId + "/preview?type=RECEIPT"), "cashier", null);
        assertEquals("RECEIPT", r.path("type").asText());
        JsonNode rows = r.path("rows");
        assertTrue(rows.isArray() && rows.size() > 8);
        StringBuilder all = new StringBuilder();
        rows.forEach(row -> all.append(row.path("text").asText()).append(' ').append(row.path("right").asText()).append('\n'));
        String text = all.toString();
        assertTrue(text.contains("BİLGİ FİŞİ"), text);
        assertTrue(text.contains("TOPLAM"), text);
        assertTrue(text.contains("2 x "), "Kalem satiri olmali: " + text);
        assertTrue(text.contains("Nakit"), "Odeme satiri olmali: " + text);
        assertTrue(text.contains("mali belge yerine geçmez"), text);
        // Mutfak sefi kasa fisine erisemez
        mvc.perform(get("/api/print/checks/" + checkId + "/preview").header("Authorization", auth("chef")))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("Yazici: kasiyer adisyon dokumu basar; yazici tanimini yalnizca yetkili roller yapar")
    void printing() throws Exception {
        MvcResult pr = mvc.perform(post("/api/print/printers").header("Authorization", auth("manager"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Kasa Yazicisi\",\"station\":\"RECEIPT\",\"host\":\"192.168.1.50\",\"connection\":\"BRIDGE\",\"charsPerLine\":48,\"active\":true}"))
                .andExpect(status().isOk()).andReturn();
        assertTrue(data(pr).path("id").asLong() > 0);
        mvc.perform(post("/api/print/printers").header("Authorization", auth("chef"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"X\",\"station\":\"KITCHEN\"}"))
                .andExpect(status().isForbidden());

        long checkId = openCheckWithItems(935);
        JsonNode jobs = call(post("/api/print/checks/" + checkId + "?type=BILL"), "cashier", null);
        assertTrue(jobs.isArray());
        JsonNode recent = call(get("/api/print/jobs"), "cashier", null);
        assertTrue(recent.size() >= 1, "Yazdirma isi kaydedilmeli");
    }
}
