package com.gastrosync.config;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class KeepAliveSchedulerTest {

    @Test
    void geceYarisiniAsanAralik() {
        assertTrue(KeepAliveScheduler.isActiveHour(7, 7, 2));
        assertTrue(KeepAliveScheduler.isActiveHour(23, 7, 2));
        assertTrue(KeepAliveScheduler.isActiveHour(1, 7, 2));
        assertFalse(KeepAliveScheduler.isActiveHour(2, 7, 2));
        assertFalse(KeepAliveScheduler.isActiveHour(5, 7, 2));
    }

    @Test
    void ayniGunIcindekiAralikVeTumGun() {
        assertTrue(KeepAliveScheduler.isActiveHour(10, 9, 18));
        assertFalse(KeepAliveScheduler.isActiveHour(18, 9, 18));
        assertTrue(KeepAliveScheduler.isActiveHour(3, 0, 0));
    }

    @Test
    void adresYoksaHicbirSeyYapmaz() {
        new KeepAliveScheduler("", 0, 0).ping();
    }
}
