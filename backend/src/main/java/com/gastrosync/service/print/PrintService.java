package com.gastrosync.service.print;

import java.io.OutputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import com.gastrosync.exception.BusinessRuleException;
import com.gastrosync.exception.ResourceNotFoundException;
import com.gastrosync.model.PrintJob;
import com.gastrosync.model.Printer;
import com.gastrosync.repository.PrintJobRepository;
import com.gastrosync.repository.PrinterRepository;
import com.gastrosync.security.AppRoles;
import com.gastrosync.security.CurrentUserService;
import com.gastrosync.service.AuditService;
import com.gastrosync.service.NotificationService;

/**
 * Yazdirma: mutfak / bar siparis fisi, adisyon dokumu, bilgi fisi.
 * DIRECT yazicilara sunucu arka planda ham TCP ile gonderir; BRIDGE yazicilarin isleri kuyrukta bekler ve
 * restorandaki yazici koprusu cihazi tarafindan alinip yerel agdaki yaziciya iletilir.
 * Yazdirma hatasi satisi / siparisi asla engellemez; kasiyer ve mudur bilgilendirilir, is yeniden denenebilir.
 */
@Service
public class PrintService {

    private static final Logger log = LoggerFactory.getLogger(PrintService.class);
    private static final DateTimeFormatter TS = DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm");

    private final PrinterRepository printerRepository;
    private final PrintJobRepository jobRepository;
    private final NotificationService notificationService;
    private final AuditService auditService;
    private final CurrentUserService currentUserService;
    private final com.gastrosync.service.BusinessProfileService businessProfile;
    private final ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "gastrosync-print");
        t.setDaemon(true);
        return t;
    });

    public PrintService(PrinterRepository printerRepository, PrintJobRepository jobRepository,
                        NotificationService notificationService, AuditService auditService,
                        CurrentUserService currentUserService,
                        com.gastrosync.service.BusinessProfileService businessProfile) {
        this.printerRepository = printerRepository;
        this.jobRepository = jobRepository;
        this.notificationService = notificationService;
        this.auditService = auditService;
        this.currentUserService = currentUserService;
        this.businessProfile = businessProfile;
    }

    // ── Yazici tanimlari ───────────────────────────────────────

    public List<Printer> printers() {
        return printerRepository.findAllByOrderByStationAscNameAsc();
    }

    public Printer save(Long id, Map<String, Object> body) {
        Printer p = id == null ? new Printer() : printerRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Yazici bulunamadi: " + id));
        String name = str(body.get("name"));
        if (name == null || name.length() > 60) throw new IllegalArgumentException("Yazici adi zorunlu (en fazla 60 karakter)");
        String station = upper(body.get("station"), Printer.KITCHEN);
        if (!List.of(Printer.KITCHEN, Printer.BAR, Printer.RECEIPT).contains(station)) {
            throw new IllegalArgumentException("Istasyon KITCHEN, BAR veya RECEIPT olmalidir");
        }
        String host = str(body.get("host"));
        if (host == null || !host.matches("^[A-Za-z0-9.\\-]{1,120}$")) throw new IllegalArgumentException("Yazici IP / ana makine adi gecersiz");
        int port = body.get("port") == null || str(body.get("port")) == null ? 9100 : Integer.parseInt(str(body.get("port")));
        if (port < 1 || port > 65535) throw new IllegalArgumentException("Port 1-65535 arasinda olmalidir");
        String conn = upper(body.get("connection"), Printer.DIRECT);
        if (!List.of(Printer.DIRECT, Printer.BRIDGE).contains(conn)) throw new IllegalArgumentException("Baglanti DIRECT veya BRIDGE olmalidir");
        int cpl = body.get("charsPerLine") == null || str(body.get("charsPerLine")) == null ? 48 : Integer.parseInt(str(body.get("charsPerLine")));
        if (cpl != 32 && cpl != 42 && cpl != 48) throw new IllegalArgumentException("Satir genisligi 32 (58 mm), 42 veya 48 (80 mm) olmalidir");
        p.setName(name);
        p.setStation(station);
        p.setHost(host);
        p.setPort(port);
        p.setConnection(conn);
        p.setCharsPerLine(cpl);
        p.setActive(body.get("active") == null || Boolean.parseBoolean(String.valueOf(body.get("active"))));
        Printer saved = printerRepository.save(p);
        auditService.log(id == null ? "PRINTER_CREATED" : "PRINTER_UPDATED", "PRINTER", saved.getId(), null, null,
                saved.getName() + " | " + saved.getStation() + " | " + saved.getHost() + ":" + saved.getPort() + " | " + saved.getConnection());
        return saved;
    }

    public void delete(Long id) {
        Printer p = printerRepository.findById(id).orElseThrow(() -> new ResourceNotFoundException("Yazici bulunamadi: " + id));
        printerRepository.delete(p);
        auditService.log("PRINTER_DELETED", "PRINTER", id, null, null, p.getName());
    }

    public PrintJob testPrint(Long printerId) {
        Printer p = printerRepository.findById(printerId).orElseThrow(() -> new ResourceNotFoundException("Yazici bulunamadi: " + printerId));
        EscPos e = new EscPos(p.getCharsPerLine());
        e.center().bold(true).big(true).line("TEST").big(false).bold(false)
                .line(businessProfile.displayName()).line(p.getName() + " · " + stationLabel(p.getStation()))
                .line(LocalDateTime.now().format(TS)).left().rule()
                .line("Turkce karakter: ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç").pair("Sol", "Sag").rule().cut();
        return enqueue(p, "TEST", "Test baskisi", e.bytes());
    }

    // ── Is olusturma ───────────────────────────────────────────

    /** Siparis girildiginde mutfak / bar fisleri (aktif istasyon yazicisi yoksa hicbir sey yapmaz). */
    public void kitchenTickets(String checkNo, Integer tableNumber, String waiter, List<TicketLine> lines) {
        if (lines == null || lines.isEmpty()) return;
        try {
            Map<String, List<TicketLine>> byStation = new LinkedHashMap<>();
            for (TicketLine l : lines) byStation.computeIfAbsent(l.beverage() ? Printer.BAR : Printer.KITCHEN, k -> new ArrayList<>()).add(l);
            byStation.forEach((station, list) -> {
                List<Printer> targets = printerRepository.findByStationAndActiveTrue(station);
                // Bar yazicisi yoksa icecekler mutfak yazicisina duser
                if (targets.isEmpty() && Printer.BAR.equals(station)) targets = printerRepository.findByStationAndActiveTrue(Printer.KITCHEN);
                for (Printer p : targets) {
                    EscPos e = new EscPos(p.getCharsPerLine());
                    e.center().bold(true).big(true).line(stationLabel(station).toUpperCase(Locale.forLanguageTag("tr")))
                            .line("MASA " + tableNumber).big(false).bold(false)
                            .line(checkNo + " · " + LocalDateTime.now().format(TS))
                            .line("Garson/Kasiyer: " + (waiter == null ? "-" : waiter)).left().rule();
                    for (TicketLine l : list) {
                        e.bold(true).big(true).wrap(l.quantity() + " x " + l.name(), null).big(false).bold(false);
                        if (l.note() != null && !l.note().isBlank()) e.wrap("NOT: " + l.note(), "   ");
                    }
                    e.rule().cut();
                    enqueue(p, "KITCHEN_TICKET", "Masa " + tableNumber + " · " + stationLabel(station), e.bytes());
                }
            });
        } catch (RuntimeException ex) {
            log.warn("Mutfak fisi olusturulamadi: {}", ex.getMessage());
        }
    }

    /** Fis satiri: yazici (ESC/POS) ve ekran gorseli ayni modelden uretilir, ikisi birebir aynidir */
    public record ReceiptRow(String kind, String text, String right, String align, boolean bold, boolean big) {
        static ReceiptRow center(String t) { return new ReceiptRow("text", t, null, "center", false, false); }
        static ReceiptRow title(String t) { return new ReceiptRow("text", t, null, "center", true, true); }
        static ReceiptRow strong(String t) { return new ReceiptRow("text", t, null, "center", true, false); }
        static ReceiptRow left(String t) { return new ReceiptRow("text", t, null, "left", false, false); }
        static ReceiptRow pair(String l, String r) { return new ReceiptRow("pair", l, r, "left", false, false); }
        static ReceiptRow total(String l, String r) { return new ReceiptRow("pair", l, r, "left", true, true); }
        static ReceiptRow boldPair(String l, String r) { return new ReceiptRow("pair", l, r, "left", true, false); }
        static ReceiptRow rule() { return new ReceiptRow("rule", null, null, "left", false, false); }
    }

    /**
     * Adisyon dokumu (BILL, odeme oncesi) veya bilgi fisi (RECEIPT, odeme sonrasi) satirlari.
     * Basliktaki isletme kimligi (unvan, adres, vergi dairesi, VKN) Kurulum > Isletme bilgilerinden okunur.
     * check: PosService.checkDetail ciktisi.
     */
    @SuppressWarnings("unchecked")
    public List<ReceiptRow> receiptRows(Map<String, Object> check, String type) {
        boolean receipt = "RECEIPT".equals(type);
        com.gastrosync.model.BusinessProfile bp = businessProfile.current();
        String name = businessProfile.displayName();
        List<ReceiptRow> rows = new ArrayList<>();
        rows.add(ReceiptRow.title(name));
        if (str(bp.getCompanyTitle()) != null && !bp.getCompanyTitle().equals(name)) rows.add(ReceiptRow.center(bp.getCompanyTitle()));
        String addr = String.join(" ", java.util.stream.Stream.of(str(bp.getAddress()), str(bp.getCity()))
                .filter(java.util.Objects::nonNull).toList());
        if (!addr.isBlank()) rows.add(ReceiptRow.center(addr));
        if (str(bp.getPhone()) != null) rows.add(ReceiptRow.center("Tel: " + bp.getPhone()));
        if (str(bp.getTaxId()) != null) {
            rows.add(ReceiptRow.center((str(bp.getTaxOffice()) != null ? bp.getTaxOffice() + " V.D. · " : "")
                    + (bp.getTaxId().length() == 11 ? "TCKN: " : "VKN: ") + bp.getTaxId()));
        }
        rows.add(ReceiptRow.rule());
        rows.add(ReceiptRow.strong(receipt ? "BİLGİ FİŞİ" : "ADİSYON DÖKÜMÜ"));
        Object when = check.get("closedAt");
        String stamp = when instanceof LocalDateTime t ? t.format(TS) : LocalDateTime.now().format(TS);
        rows.add(ReceiptRow.pair("Tarih", stamp));
        rows.add(ReceiptRow.pair("Adisyon", String.valueOf(check.get("checkNo"))));
        rows.add(ReceiptRow.pair("Masa", check.get("tableNumber")
                + (check.get("guestCount") != null ? " · " + check.get("guestCount") + " kişi" : "")));
        String closedBy = str(check.get("closedBy"));
        String staff = closedBy != null ? closedBy : str(check.get("openedBy"));
        if (staff != null) rows.add(ReceiptRow.pair(closedBy != null ? "Kasiyer" : "Garson", staff));
        rows.add(ReceiptRow.rule());
        List<Object> items = (List<Object>) check.getOrDefault("items", List.of());
        for (Object o : items) {
            Map<String, Object> it = asMap(o);
            if (it == null) continue;
            if ("CANCELLED".equals(String.valueOf(it.get("status")))) continue;
            boolean comp = Boolean.TRUE.equals(it.get("comp"));
            int qty = it.get("quantity") instanceof Number n ? n.intValue() : 1;
            rows.add(ReceiptRow.pair(qty + " x " + it.get("productName"), comp ? "İKRAM" : money(it.get("lineTotal"))));
            if (qty > 1 && it.get("unitPrice") != null) rows.add(ReceiptRow.left("    @ " + money(it.get("unitPrice"))));
        }
        rows.add(ReceiptRow.rule());
        BigDecimal discount = dec(check.get("discountAmount"));
        if (discount.signum() > 0) {
            rows.add(ReceiptRow.pair("Ara toplam", money(check.get("subtotal"))));
            rows.add(ReceiptRow.pair("İndirim", "-" + money(discount)));
        }
        rows.add(ReceiptRow.total("TOPLAM", money(check.get("total"))));
        if (check.get("vatAmount") != null) rows.add(ReceiptRow.pair("Toplam KDV (dahil)", money(check.get("vatAmount"))));
        List<Object> pays = (List<Object>) check.getOrDefault("payments", List.of());
        if (!pays.isEmpty()) {
            rows.add(ReceiptRow.rule());
            for (Object o : pays) {
                Map<String, Object> pm = asMap(o);
                if (pm == null || Boolean.TRUE.equals(pm.get("voided"))) continue;
                rows.add(ReceiptRow.pair(methodLabel(String.valueOf(pm.get("method")))
                        + (pm.get("label") != null ? " (" + pm.get("label") + ")" : ""), money(pm.get("amount"))));
                if (pm.get("changeAmount") != null && dec(pm.get("changeAmount")).signum() > 0) {
                    rows.add(ReceiptRow.pair("  Para üstü", money(pm.get("changeAmount"))));
                }
            }
            BigDecimal remaining = dec(check.get("remainingAmount"));
            if (remaining.signum() > 0) rows.add(ReceiptRow.boldPair("KALAN", money(remaining)));
        }
        rows.add(ReceiptRow.rule());
        rows.add(ReceiptRow.center(receipt
                ? "Bu belge bilgi amaçlıdır; mali belge yerine geçmez. Mali belgeniz ayrıca verilir."
                : "Ödeme öncesi bilgilendirmedir; mali belge yerine geçmez."));
        rows.add(ReceiptRow.center(businessProfile.receiptFooter()));
        return rows;
    }

    /** Ekran gorseli: yazici olmadan fisi gostermek, yazdirmak (PDF) veya resim olarak kaydetmek icin */
    public Map<String, Object> receiptPreview(Map<String, Object> check, String type) {
        String t = "RECEIPT".equals(type) ? "RECEIPT" : "BILL";
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("type", t);
        m.put("checkId", check.get("id"));
        m.put("checkNo", check.get("checkNo"));
        m.put("tableNumber", check.get("tableNumber"));
        m.put("width", 42);
        m.put("rows", receiptRows(check, t));
        m.put("printerReady", !printerRepository.findByStationAndActiveTrue(Printer.RECEIPT).isEmpty());
        return m;
    }

    private static void render(EscPos e, List<ReceiptRow> rows) {
        for (ReceiptRow r : rows) {
            if ("rule".equals(r.kind())) { e.left().rule(); continue; }
            if ("center".equals(r.align())) e.center(); else e.left();
            if (r.bold()) e.bold(true);
            if (r.big()) e.big(true);
            if ("pair".equals(r.kind())) e.pair(r.text(), r.right()); else e.wrap(r.text(), null);
            if (r.big()) e.big(false);
            if (r.bold()) e.bold(false);
        }
        e.left();
    }

    /** Adisyon dokumu / bilgi fisini tanimli kasa yazicilarina gonderir (ayni satirlar ekranda da gosterilir) */
    public List<PrintJob> printCheck(Map<String, Object> check, String type) {
        List<Printer> targets = printerRepository.findByStationAndActiveTrue(Printer.RECEIPT);
        if (targets.isEmpty()) throw new BusinessRuleException("Aktif kasa (RECEIPT) yazicisi tanimli degil. Fis gorselini "
                + "'Fisi goruntule' ile acip yazdirabilir veya PDF / resim olarak kaydedebilirsiniz.");
        boolean receipt = "RECEIPT".equals(type);
        List<ReceiptRow> rows = receiptRows(check, type);
        List<PrintJob> jobs = new ArrayList<>();
        for (Printer p : targets) {
            EscPos e = new EscPos(p.getCharsPerLine());
            render(e, rows);
            e.cut();
            jobs.add(enqueue(p, receipt ? "RECEIPT" : "BILL", "Masa " + check.get("tableNumber") + " · " + (receipt ? "Fis" : "Adisyon"), e.bytes()));
        }
        return jobs;
    }

    private PrintJob enqueue(Printer p, String type, String title, byte[] bytes) {
        PrintJob j = new PrintJob();
        j.setPrinterId(p.getId());
        j.setPrinterName(p.getName());
        j.setConnection(p.getConnection());
        j.setHost(p.getHost());
        j.setPort(p.getPort());
        j.setType(type);
        j.setTitle(title);
        j.setPayload(Base64.getEncoder().encodeToString(bytes));
        j.setCreatedAt(LocalDateTime.now());
        j.setCreatedBy(safeUser());
        PrintJob saved = jobRepository.save(j);
        if (Printer.DIRECT.equals(p.getConnection())) {
            Long id = saved.getId();
            executor.submit(() -> sendDirect(id));
        } else {
            notificationService.publish("/topic/print", Map.of("type", "JOB", "id", saved.getId()));
        }
        return saved;
    }

    private void sendDirect(Long jobId) {
        PrintJob j = jobRepository.findById(jobId).orElse(null);
        if (j == null) return;
        j.setAttempts(j.getAttempts() + 1);
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(j.getHost(), j.getPort()), 3000);
            s.setSoTimeout(5000);
            OutputStream os = s.getOutputStream();
            os.write(Base64.getDecoder().decode(j.getPayload()));
            os.flush();
            j.setStatus(PrintJob.PRINTED);
            j.setPrintedAt(LocalDateTime.now());
            j.setPrintedBy("sunucu");
            j.setError(null);
        } catch (Exception ex) {
            j.setStatus(PrintJob.FAILED);
            j.setError(trim(ex.getClass().getSimpleName() + ": " + ex.getMessage()));
            notifyFailure(j);
        }
        jobRepository.save(j);
    }

    // ── Kuyruk (yazici koprusu) ────────────────────────────────

    public List<PrintJob> pendingBridgeJobs() {
        return jobRepository.findTop20ByConnectionAndStatusOrderByCreatedAtAsc(Printer.BRIDGE, PrintJob.PENDING);
    }

    public PrintJob reportBridgeResult(Long jobId, boolean ok, String error) {
        PrintJob j = jobRepository.findById(jobId).orElseThrow(() -> new ResourceNotFoundException("Yazdirma isi bulunamadi: " + jobId));
        j.setAttempts(j.getAttempts() + 1);
        if (ok) {
            j.setStatus(PrintJob.PRINTED);
            j.setPrintedAt(LocalDateTime.now());
            j.setPrintedBy(safeUser());
            j.setError(null);
        } else {
            j.setStatus(PrintJob.FAILED);
            j.setError(trim(error));
            notifyFailure(j);
        }
        return jobRepository.save(j);
    }

    public List<PrintJob> recentJobs() {
        return jobRepository.findTop50ByOrderByCreatedAtDesc();
    }

    public PrintJob retry(Long jobId) {
        PrintJob j = jobRepository.findById(jobId).orElseThrow(() -> new ResourceNotFoundException("Yazdirma isi bulunamadi: " + jobId));
        j.setStatus(PrintJob.PENDING);
        j.setError(null);
        PrintJob saved = jobRepository.save(j);
        if (Printer.DIRECT.equals(j.getConnection())) executor.submit(() -> sendDirect(jobId));
        else notificationService.publish("/topic/print", Map.of("type", "JOB", "id", jobId));
        return saved;
    }

    private void notifyFailure(PrintJob j) {
        try {
            notificationService.notify(List.of(AppRoles.CASHIER, AppRoles.MANAGER),
                    "Yaziciya Ulasilamadi: " + j.getPrinterName(),
                    String.format("'%s' baskisi %s (%s:%d) yazicisina gonderilemedi: %s. Yazici acik ve agda mi? Ayarlar > Yazicilar'dan yeniden deneyin.",
                            j.getTitle(), j.getPrinterName(), j.getHost(), j.getPort(), j.getError()),
                    "Sistem", "PRINT_FAILED", j.getId(), "/pos", "WARNING");
        } catch (RuntimeException e) {
            log.warn("Yazdirma hatasi bildirilemedi: {}", e.getMessage());
        }
    }

    // ── Yardimcilar ────────────────────────────────────────────

    public record TicketLine(String name, int quantity, String note, boolean beverage) {}

    private String safeUser() {
        try { return currentUserService.require().displayName(); } catch (RuntimeException e) { return "Sistem"; }
    }

    private static String stationLabel(String s) {
        return switch (s) { case Printer.BAR -> "Bar"; case Printer.RECEIPT -> "Kasa"; default -> "Mutfak"; };
    }

    private static String methodLabel(String m) {
        return switch (m) { case "CASH" -> "Nakit"; case "MEAL_CARD" -> "Yemek karti"; case "CREDIT_CARD" -> "Kredi karti"; default -> m; };
    }

    private static String money(Object v) {
        DecimalFormat f = new DecimalFormat("#,##0.00", DecimalFormatSymbols.getInstance(Locale.forLanguageTag("tr")));
        return f.format(dec(v).setScale(2, RoundingMode.HALF_UP)) + " TL";
    }

    private static BigDecimal dec(Object v) {
        if (v == null) return BigDecimal.ZERO;
        if (v instanceof BigDecimal b) return b;
        try { return new BigDecimal(String.valueOf(v)); } catch (NumberFormatException e) { return BigDecimal.ZERO; }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object o) {
        if (o instanceof Map<?, ?> m) return (Map<String, Object>) m;
        if (o instanceof com.gastrosync.model.CheckItem ci) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("productName", ci.getProductName());
            m.put("quantity", ci.getQuantity());
            m.put("lineTotal", ci.getLineTotal());
            m.put("unitPrice", ci.getUnitPrice());
            m.put("status", ci.getStatus());
            m.put("comp", ci.isComp());
            return m;
        }
        return null;
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = String.valueOf(o).trim();
        return s.isEmpty() ? null : s;
    }

    private static String upper(Object o, String def) {
        String s = str(o);
        return s == null ? def : s.toUpperCase(Locale.ROOT);
    }

    private static String trim(String s) {
        if (s == null) return null;
        return s.length() > 290 ? s.substring(0, 290) : s;
    }
}
