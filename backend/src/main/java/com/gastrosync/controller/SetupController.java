package com.gastrosync.controller;

import java.util.Map;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.gastrosync.dto.ApiResponse;
import com.gastrosync.service.SetupService;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;

@RestController
@RequestMapping("/api/setup")
@Tag(name = "Kurulum", description = "Kurulum sihirbazi ve Excel'den toplu aktarma")
public class SetupController {

    private final SetupService setupService;

    public SetupController(SetupService setupService) {
        this.setupService = setupService;
    }

    @GetMapping("/status")
    @PreAuthorize("@perm.can('SETUP_IMPORT')")
    @Operation(summary = "Kurulum kontrol listesi")
    public ResponseEntity<ApiResponse<Map<String, Object>>> status() {
        return ResponseEntity.ok(ApiResponse.ok("Kurulum durumu", setupService.status()));
    }

    @PostMapping("/import")
    @PreAuthorize("@perm.can('SETUP_IMPORT')")
    @Operation(summary = "Stok, recete ve masalari toplu aktar (dryRun=true: yalnizca onizleme)")
    public ResponseEntity<ApiResponse<Map<String, Object>>> importData(@RequestBody Map<String, Object> payload,
                                                                       @RequestParam(name = "dryRun", defaultValue = "true") boolean dryRun) {
        Map<String, Object> result = setupService.importData(payload, dryRun);
        return ResponseEntity.ok(ApiResponse.ok(dryRun ? "Onizleme hazir" : "Kurulum verisi aktarildi", result));
    }
}
