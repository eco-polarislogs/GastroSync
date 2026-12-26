package com.gastrosync.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.gastrosync.model.ApprovalRequest;
import com.gastrosync.model.CheckItem;
import com.gastrosync.model.CheckPayment;
import com.gastrosync.model.SalesRecord;
import com.gastrosync.model.TableCheck;
import com.gastrosync.repository.ApprovalRequestRepository;
import com.gastrosync.repository.CheckItemRepository;
import com.gastrosync.repository.CheckPaymentRepository;
import com.gastrosync.repository.DiningTableRepository;
import com.gastrosync.repository.InventoryItemRepository;
import com.gastrosync.repository.SalesRecordRepository;
import com.gastrosync.repository.TableCheckRepository;

/**
 * Yonetim panosu (komuta merkezi): secilen donemin performansi ve bir onceki esit uzunluktaki donemle karsilastirma.
 * Sektordeki yonetim panellerinin (POS analitigi) standart gostergeleri: ciro, adisyon, kisi, ortalama adisyon,
 * kisi basi harcama, masada kalis suresi, food cost, brut kar; gunluk/saatlik trend; kategori, urun, odeme,
 * personel ve masa kirilimi; kayip onleme (iptal, ikram, indirim); canli operasyon ve aksiyon gerektiren uyarilar.
 */
@Service
@Transactional(readOnly = true)
public class DashboardService {

    private static final int LATE_MINUTES = 15;
    private static final Set<String> KITCHEN_WAITING = Set.of(CheckItem.ORDERED, CheckItem.PREPARING);

    private final TableCheckRepository checkRepository;
    private final CheckItemRepository itemRepository;
    private final CheckPaymentRepository paymentRepository;
    private final SalesRecordRepository salesRepository;
    private final DiningTableRepository tableRepository;
    private final InventoryItemRepository inventoryRepository;
    private final ApprovalRequestRepository approvalRepository;

    public DashboardService(TableCheckRepository checkRepository, CheckItemRepository itemRepository,
                            CheckPaymentRepository paymentRepository, SalesRecordRepository salesRepository,
                            DiningTableRepository tableRepository, InventoryItemRepository inventoryRepository,
                            ApprovalRequestRepository approvalRepository) {
        this.checkRepository = checkRepository;
        this.itemRepository = itemRepository;
        this.paymentRepository = paymentRepository;
        this.salesRepository = salesRepository;
        this.tableRepository = tableRepository;
        this.inventoryRepository = inventoryRepository;
        this.approvalRepository = approvalRepository;
    }

    public Map<String, Object> dashboard(LocalDate rawFrom, LocalDate rawTo) {
        LocalDate to = rawTo == null ? LocalDate.now() : rawTo;
        LocalDate from = rawFrom == null ? to : rawFrom;
        if (from.isAfter(to)) { LocalDate t = from; from = to; to = t; }
        if (ChronoUnit.DAYS.between(from, to) > 366) {
            throw new IllegalArgumentException("Pano en fazla 1 yillik donem icin hazirlanir");
        }
        long days = ChronoUnit.DAYS.between(from, to) + 1;
        LocalDate prevTo = from.minusDays(1);
        LocalDate prevFrom = prevTo.minusDays(days - 1);

        Period cur = load(from, to);
        Period prev = load(prevFrom, prevTo);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("from", from);
        out.put("to", to);
        out.put("days", days);
        out.put("previousFrom", prevFrom);
        out.put("previousTo", prevTo);
        out.put("kpis", kpis(cur, prev));
        out.put("trend", days == 1 ? hourlyTrend(cur, prev) : dailyTrend(cur, from, to));
        out.put("trendUnit", days == 1 ? "HOUR" : "DAY");
        out.put("hourly", hourly(cur));
        out.put("weekdays", weekdays(cur));
        out.put("categories", categories(cur));
        out.put("products", products(cur));
        out.put("payments", payments(cur));
        out.put("staff", staff(cur));
        out.put("tables", tables(cur));
        out.put("lossPrevention", loss(cur, prev));
        out.put("live", live());
        out.put("generatedAt", LocalDateTime.now());
        return out;
    }

    // ── Veri yukleme ───────────────────────────────────────────

    private record Period(List<TableCheck> paid, List<TableCheck> cancelled, List<CheckItem> items,
                          List<CheckPayment> payments, List<SalesRecord> sales, List<SalesRecord> voided) {}

    private Period load(LocalDate from, LocalDate to) {
        LocalDateTime a = from.atStartOfDay();
        LocalDateTime b = to.plusDays(1).atStartOfDay().minusNanos(1);
        List<TableCheck> paid = checkRepository.findByStatusAndClosedAtBetween(TableCheck.PAID, a, b);
        List<TableCheck> cancelled = checkRepository.findByStatusAndClosedAtBetween(TableCheck.CANCELLED, a, b);
        List<CheckItem> items = paid.isEmpty() ? List.of()
                : itemRepository.findByCheckIdIn(paid.stream().map(TableCheck::getId).toList());
        List<CheckPayment> payments = paid.isEmpty() ? List.of()
                : paymentRepository.findByCheckNoInAndVoidedFalse(paid.stream().map(TableCheck::getCheckNo).toList());
        List<SalesRecord> all = salesRepository.findBySoldAtBetweenOrderBySoldAtDesc(a, b);
        List<SalesRecord> sales = all.stream().filter(s -> SalesRecord.STATUS_COMPLETED.equals(s.getStatus())).toList();
        List<SalesRecord> voided = all.stream().filter(s -> SalesRecord.STATUS_VOIDED.equals(s.getStatus())).toList();
        return new Period(paid, cancelled, items, payments, sales, voided);
    }

    // ── Gostergeler ────────────────────────────────────────────

    private Map<String, Object> kpis(Period c, Period p) {
        Map<String, Object> k = new LinkedHashMap<>();
        k.put("revenue", kpi(revenue(c), revenue(p)));
        k.put("netRevenue", kpi(netRevenue(c), netRevenue(p)));
        k.put("checks", kpi(BigDecimal.valueOf(c.paid().size()), BigDecimal.valueOf(p.paid().size())));
        k.put("guests", kpi(BigDecimal.valueOf(guests(c)), BigDecimal.valueOf(guests(p))));
        k.put("avgCheck", kpi(div(revenue(c), c.paid().size()), div(revenue(p), p.paid().size())));
        k.put("perGuest", kpi(div(revenue(c), guests(c)), div(revenue(p), guests(p))));
        k.put("avgStayMinutes", kpi(avgStay(c), avgStay(p)));
        k.put("grossProfit", kpi(netRevenue(c).subtract(cost(c)), netRevenue(p).subtract(cost(p))));
        k.put("foodCostPercent", kpi(foodCost(c), foodCost(p)));
        k.put("itemsSold", kpi(BigDecimal.valueOf(soldQty(c)), BigDecimal.valueOf(soldQty(p))));
        return k;
    }

    private static Map<String, Object> kpi(BigDecimal value, BigDecimal previous) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("value", value.setScale(2, RoundingMode.HALF_UP));
        m.put("previous", previous.setScale(2, RoundingMode.HALF_UP));
        m.put("changePercent", previous.signum() == 0 ? null
                : value.subtract(previous).multiply(BigDecimal.valueOf(100)).divide(previous.abs(), 1, RoundingMode.HALF_UP));
        return m;
    }

    private static BigDecimal revenue(Period p) { return sum(p.paid(), TableCheck::getTotalAmount); }
    private static BigDecimal netRevenue(Period p) { return revenue(p).subtract(sum(p.paid(), TableCheck::getVatAmount)); }
    private static BigDecimal cost(Period p) { return sum(p.sales(), SalesRecord::getTotalCost); }
    private static long guests(Period p) { return p.paid().stream().mapToLong(c -> c.getGuestCount() == null ? 1 : c.getGuestCount()).sum(); }

    private static long soldQty(Period p) {
        return p.items().stream().filter(i -> i.isActive() && !i.isComp()).mapToLong(i -> i.getQuantity() == null ? 0 : i.getQuantity()).sum();
    }

    private static BigDecimal foodCost(Period p) {
        BigDecimal net = netRevenue(p);
        return net.signum() == 0 ? BigDecimal.ZERO : cost(p).multiply(BigDecimal.valueOf(100)).divide(net, 1, RoundingMode.HALF_UP);
    }

    private static BigDecimal avgStay(Period p) {
        List<Long> mins = p.paid().stream().filter(c -> c.getOpenedAt() != null && c.getClosedAt() != null)
                .map(c -> Duration.between(c.getOpenedAt(), c.getClosedAt()).toMinutes()).filter(m -> m >= 0 && m < 24 * 60).toList();
        return mins.isEmpty() ? BigDecimal.ZERO : BigDecimal.valueOf(mins.stream().mapToLong(Long::longValue).average().orElse(0)).setScale(0, RoundingMode.HALF_UP);
    }

    // ── Trend ─────────────────────────────────────────────────

    private List<Map<String, Object>> dailyTrend(Period c, LocalDate from, LocalDate to) {
        Map<LocalDate, List<TableCheck>> byDay = c.paid().stream().collect(Collectors.groupingBy(x -> x.getClosedAt().toLocalDate()));
        List<Map<String, Object>> out = new ArrayList<>();
        for (LocalDate d = from; !d.isAfter(to); d = d.plusDays(1)) {
            List<TableCheck> list = byDay.getOrDefault(d, List.of());
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("key", d.toString());
            m.put("revenue", sum(list, TableCheck::getTotalAmount));
            m.put("checks", list.size());
            m.put("guests", list.stream().mapToInt(x -> x.getGuestCount() == null ? 1 : x.getGuestCount()).sum());
            out.add(m);
        }
        return out;
    }

    /** Tek gun seciliyse saat saat; onceki gunun ayni saati karsilastirma icin verilir */
    private List<Map<String, Object>> hourlyTrend(Period c, Period p) {
        Map<Integer, BigDecimal> prev = byHour(p.paid());
        Map<Integer, List<TableCheck>> cur = c.paid().stream().collect(Collectors.groupingBy(x -> x.getClosedAt().getHour()));
        List<Map<String, Object>> out = new ArrayList<>();
        for (int h = 0; h < 24; h++) {
            List<TableCheck> list = cur.getOrDefault(h, List.of());
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("key", String.format("%02d:00", h));
            m.put("revenue", sum(list, TableCheck::getTotalAmount));
            m.put("checks", list.size());
            m.put("previousRevenue", prev.getOrDefault(h, BigDecimal.ZERO));
            out.add(m);
        }
        return out;
    }

    private static Map<Integer, BigDecimal> byHour(List<TableCheck> list) {
        Map<Integer, BigDecimal> m = new HashMap<>();
        for (TableCheck t : list) m.merge(t.getClosedAt().getHour(), nz(t.getTotalAmount()), BigDecimal::add);
        return m;
    }

    /** Yogun saatler: adisyonun kapandigi saate gore ciro ve adisyon sayisi (personel planlamasi icin) */
    private List<Map<String, Object>> hourly(Period c) {
        Map<Integer, List<TableCheck>> byHour = c.paid().stream().collect(Collectors.groupingBy(x -> x.getClosedAt().getHour()));
        List<Map<String, Object>> out = new ArrayList<>();
        for (int h = 0; h < 24; h++) {
            List<TableCheck> list = byHour.getOrDefault(h, List.of());
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("hour", h);
            m.put("revenue", sum(list, TableCheck::getTotalAmount));
            m.put("checks", list.size());
            out.add(m);
        }
        return out;
    }

    private List<Map<String, Object>> weekdays(Period c) {
        String[] names = {"Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"};
        Map<Integer, List<TableCheck>> byDow = c.paid().stream().collect(Collectors.groupingBy(x -> x.getClosedAt().getDayOfWeek().getValue()));
        List<Map<String, Object>> out = new ArrayList<>();
        for (int d = 1; d <= 7; d++) {
            List<TableCheck> list = byDow.getOrDefault(d, List.of());
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("day", names[d - 1]);
            m.put("revenue", sum(list, TableCheck::getTotalAmount));
            m.put("checks", list.size());
            out.add(m);
        }
        return out;
    }

    // ── Kirilimlar ────────────────────────────────────────────

    private List<Map<String, Object>> categories(Period c) {
        Map<String, List<CheckItem>> by = c.items().stream().filter(i -> i.isActive() && !i.isComp())
                .collect(Collectors.groupingBy(i -> i.getCategory() == null || i.getCategory().isBlank() ? "Diğer" : i.getCategory()));
        BigDecimal total = by.values().stream().flatMap(List::stream).map(i -> nz(i.getLineTotal())).reduce(BigDecimal.ZERO, BigDecimal::add);
        return by.entrySet().stream().map(e -> {
            BigDecimal rev = sum(e.getValue(), CheckItem::getLineTotal);
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("category", e.getKey());
            m.put("revenue", rev);
            m.put("quantity", e.getValue().stream().mapToInt(i -> i.getQuantity() == null ? 0 : i.getQuantity()).sum());
            m.put("share", pctOf(rev, total));
            return m;
        }).sorted(byRevenue()).toList();
    }

    private List<Map<String, Object>> products(Period c) {
        Map<String, BigDecimal> costByProduct = new HashMap<>();
        for (SalesRecord s : c.sales()) costByProduct.merge(s.getProductName(), s.getTotalCost(), BigDecimal::add);
        Map<String, List<CheckItem>> by = c.items().stream().filter(i -> i.isActive() && !i.isComp())
                .collect(Collectors.groupingBy(CheckItem::getProductName));
        return by.entrySet().stream().map(e -> {
            BigDecimal rev = sum(e.getValue(), CheckItem::getLineTotal);
            BigDecimal cost = costByProduct.getOrDefault(e.getKey(), BigDecimal.ZERO);
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("productName", e.getKey());
            m.put("category", e.getValue().get(0).getCategory());
            m.put("quantity", e.getValue().stream().mapToInt(i -> i.getQuantity() == null ? 0 : i.getQuantity()).sum());
            m.put("revenue", rev);
            m.put("cost", cost);
            m.put("profit", rev.subtract(cost));
            return m;
        }).sorted(byRevenue()).limit(10).toList();
    }

    private List<Map<String, Object>> payments(Period c) {
        Map<String, BigDecimal> by = new LinkedHashMap<>();
        Set<String> withPayments = c.payments().stream().map(CheckPayment::getCheckNo).collect(Collectors.toSet());
        for (CheckPayment p : c.payments()) by.merge(normalizeMethod(p.getMethod()), nz(p.getAmount()), BigDecimal::add);
        // Parcali odeme kaydi olmayan eski adisyonlar: adisyonun odeme turu
        for (TableCheck t : c.paid()) {
            if (!withPayments.contains(t.getCheckNo())) by.merge(normalizeMethod(t.getPaymentMethod()), nz(t.getTotalAmount()), BigDecimal::add);
        }
        BigDecimal total = by.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add);
        return by.entrySet().stream().map(e -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("method", e.getKey());
            m.put("amount", e.getValue());
            m.put("share", pctOf(e.getValue(), total));
            return m;
        }).sorted(Comparator.comparing((Map<String, Object> m) -> (BigDecimal) m.get("amount")).reversed()).toList();
    }

    private static String normalizeMethod(String m) {
        if (m == null) return "OTHER";
        return switch (m.toUpperCase()) { case "CARD" -> "CREDIT_CARD"; default -> m.toUpperCase(); };
    }

    private List<Map<String, Object>> staff(Period c) {
        Map<String, List<TableCheck>> by = c.paid().stream()
                .collect(Collectors.groupingBy(t -> t.getClosedBy() != null ? t.getClosedBy() : t.getOpenedBy() != null ? t.getOpenedBy() : "—"));
        return by.entrySet().stream().map(e -> {
            BigDecimal rev = sum(e.getValue(), TableCheck::getTotalAmount);
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("name", e.getKey());
            m.put("checks", e.getValue().size());
            m.put("revenue", rev);
            m.put("avgCheck", div(rev, e.getValue().size()));
            m.put("discounts", sum(e.getValue(), TableCheck::getDiscountAmount));
            return m;
        }).sorted(byRevenue()).toList();
    }

    private List<Map<String, Object>> tables(Period c) {
        Map<Integer, List<TableCheck>> by = c.paid().stream().filter(t -> t.getTableNumber() != null)
                .collect(Collectors.groupingBy(TableCheck::getTableNumber));
        return by.entrySet().stream().map(e -> {
            BigDecimal rev = sum(e.getValue(), TableCheck::getTotalAmount);
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("tableNumber", e.getKey());
            m.put("checks", e.getValue().size());
            m.put("revenue", rev);
            m.put("avgStayMinutes", avgStay(new Period(e.getValue(), List.of(), List.of(), List.of(), List.of(), List.of())));
            return m;
        }).sorted(byRevenue()).limit(10).toList();
    }

    /** Kayip onleme: iptal edilen adisyon/kalem, ikram, indirim ve satis iptali (sektorde "void & comp" raporu) */
    private Map<String, Object> loss(Period c, Period p) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("discounts", kpi(sum(c.paid(), TableCheck::getDiscountAmount), sum(p.paid(), TableCheck::getDiscountAmount)));
        m.put("comps", kpi(sum(c.paid(), TableCheck::getCompAmount), sum(p.paid(), TableCheck::getCompAmount)));
        List<CheckItem> cancelledItems = c.items().stream().filter(i -> !i.isActive()).toList();
        List<CheckItem> prevCancelled = p.items().stream().filter(i -> !i.isActive()).toList();
        m.put("cancelledItems", kpi(BigDecimal.valueOf(cancelledItems.size()), BigDecimal.valueOf(prevCancelled.size())));
        m.put("cancelledItemsAmount", sum(cancelledItems, CheckItem::getLineTotal));
        m.put("cancelledChecks", kpi(BigDecimal.valueOf(c.cancelled().size()), BigDecimal.valueOf(p.cancelled().size())));
        m.put("voidedSales", kpi(sum(c.voided(), SalesRecord::getTotalPrice), sum(p.voided(), SalesRecord::getTotalPrice)));
        BigDecimal lossTotal = sum(c.paid(), TableCheck::getDiscountAmount).add(sum(c.paid(), TableCheck::getCompAmount))
                .add(sum(cancelledItems, CheckItem::getLineTotal));
        m.put("lossTotal", lossTotal);
        m.put("lossPercentOfRevenue", pctOf(lossTotal, revenue(c).add(lossTotal)));
        return m;
    }

    // ── Canli operasyon ───────────────────────────────────────

    private Map<String, Object> live() {
        LocalDateTime now = LocalDateTime.now();
        List<TableCheck> open = checkRepository.findByStatus(TableCheck.OPEN);
        List<CheckItem> openItems = open.isEmpty() ? List.of() : itemRepository.findByCheckIdIn(open.stream().map(TableCheck::getId).toList());
        long activeTables = tableRepository.findAllByOrderByNumberAsc().stream().filter(t -> !Boolean.FALSE.equals(t.getActive())).count();
        List<CheckItem> waiting = openItems.stream().filter(i -> KITCHEN_WAITING.contains(i.getStatus())).toList();
        long late = waiting.stream().filter(i -> i.getAddedAt() != null && Duration.between(i.getAddedAt(), now).toMinutes() >= LATE_MINUTES).count();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("openChecks", open.size());
        m.put("activeTables", activeTables);
        m.put("occupancyPercent", activeTables == 0 ? 0 : Math.round(open.size() * 100.0 / activeTables));
        m.put("guestsSeated", open.stream().mapToInt(t -> t.getGuestCount() == null ? 1 : t.getGuestCount()).sum());
        m.put("openAmount", openItems.stream().filter(i -> i.isActive() && !i.isComp()).map(i -> nz(i.getLineTotal())).reduce(BigDecimal.ZERO, BigDecimal::add));
        m.put("kitchenQueue", waiting.size());
        m.put("lateItems", late);
        m.put("readyToServe", openItems.stream().filter(i -> CheckItem.READY.equals(i.getStatus())).count());
        m.put("pendingApprovals", approvalRepository.countByStatus(ApprovalRequest.PENDING));
        m.put("criticalStock", inventoryRepository.findAllByOrderByNameAsc().stream()
                .filter(i -> i.getMinStock() != null && i.getCurrentStock() != null && i.getCurrentStock().compareTo(i.getMinStock()) <= 0).count());
        m.put("longestOpenMinutes", open.stream().filter(t -> t.getOpenedAt() != null)
                .mapToLong(t -> Duration.between(t.getOpenedAt(), now).toMinutes()).max().orElse(0));
        return m;
    }

    // ── Yardimcilar ───────────────────────────────────────────

    private static <T> BigDecimal sum(List<T> list, Function<T, BigDecimal> f) {
        return list.stream().map(f).map(DashboardService::nz).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private static BigDecimal nz(BigDecimal v) { return v == null ? BigDecimal.ZERO : v; }

    private static BigDecimal div(BigDecimal v, long n) {
        return n == 0 ? BigDecimal.ZERO : v.divide(BigDecimal.valueOf(n), 2, RoundingMode.HALF_UP);
    }

    private static BigDecimal pctOf(BigDecimal part, BigDecimal total) {
        return total.signum() == 0 ? BigDecimal.ZERO : part.multiply(BigDecimal.valueOf(100)).divide(total, 1, RoundingMode.HALF_UP);
    }

    private static Comparator<Map<String, Object>> byRevenue() {
        return Comparator.comparing((Map<String, Object> m) -> (BigDecimal) m.get("revenue")).reversed();
    }
}
