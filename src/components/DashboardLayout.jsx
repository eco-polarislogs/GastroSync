import React, { useState, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useAuthStore, useNotificationStore, ROLES, ROLE_LABELS, ROLE_COLORS } from '../store'
import { FiHome, FiPackage, FiBook, FiBarChart2, FiUsers, FiDollarSign, FiLogOut, FiMenu, FiX, FiChevronLeft, FiBell, FiCheckCircle, FiGlobe, FiShield, FiTruck, FiKey, FiTrendingUp, FiCheckSquare, FiGrid, FiCoffee, FiUploadCloud } from 'react-icons/fi'
import { SCREENS, resolveLink } from '../utils/routes'
import { TRANSLATIONS, SUPPORTED_LANGUAGES, getRoleLabel, getLocalizedNotification } from '../utils/translations'
import RestaurantTeamChat from './RestaurantTeamChat'
import websocketService from '../services/websocketService'
import useLiveSync from '../hooks/useLiveSync'
import { useQuery } from '@tanstack/react-query'
import { setupApi } from '../api'
import { notifySuccess } from '../utils/notify'
import '../styles/layout.css'
import '../styles/listbars.css'

export default function DashboardLayout({ children }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, logout, currentLanguage, setLanguage } = useAuthStore()
  // Diğer kullanıcıların / mobil uygulamanın değişiklikleri sayfa yenilemeden yansır
  useLiveSync(user)
  const { notifications, unreadCount, isWsConnected, fetchNotifications, markAsRead, markAllAsRead, initWebSocket } = useNotificationStore()
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [showNotifications, setShowNotifications] = useState(false)
  const [showLangMenu, setShowLangMenu] = useState(false)
  const [notifLimit, setNotifLimit] = useState(15)

  const t = TRANSLATIONS[currentLanguage] || TRANSLATIONS.tr
  // Restoran adı işletme sahibinin girdiği profilden gelir (her kurulum kendi restoranıdır)
  const profile = useQuery({ queryKey: ['business-profile'], queryFn: setupApi.profile, enabled: !!user, staleTime: 300000 })

  // Menü sırası ve içeriği sunucudan gelir (user.screens): her rol yalnızca kendi ekranlarını görür
  const SCREEN_ICONS = {
    dashboard: FiHome, approvals: FiCheckSquare, accounting: FiDollarSign, 'advisor-ledger': FiBook,
    pos: FiGrid, kitchen: FiCoffee, sales: FiBarChart2, inventory: FiPackage, recipes: FiBook,
    pricing: FiTrendingUp, warehouse: FiTruck, users: FiUsers, audit: FiShield, setup: FiUploadCloud,
  }
  const SCREEN_LABELS = {
    dashboard: t.dashboard, 'advisor-ledger': t.advisorLedger, sales: t.sales, inventory: t.inventory,
    recipes: t.recipes, warehouse: t.warehouse, users: t.users,
  }
  const NAV_ITEMS = (Array.isArray(user?.screens) ? user.screens : [])
    .filter((id) => SCREENS[id])
    .map((id) => ({ id, path: SCREENS[id].path, label: SCREEN_LABELS[id] || SCREENS[id].label, icon: SCREEN_ICONS[id] || FiHome }))

  // Bildirimler sunucudan (role göre kapsamlı) çekilir; canlı akış WebSocket ile gelir.
  // Periyodik yenileme yalnızca bağlantı kopmasına karşı yedektir.
  useEffect(() => {
    if (!user?.role) return undefined
    fetchNotifications()
    initWebSocket(user.role)
    const timer = setInterval(fetchNotifications, 60000)
    return () => clearInterval(timer)
  }, [user?.role, fetchNotifications, initWebSocket])

  // Oturum senkronu: rol / hesap değişiklikleri web ve mobilde anında yansır
  const refreshSession = useAuthStore((s) => s.refreshSession)
  useEffect(() => {
    const sync = async () => {
      const res = await refreshSession()
      if (res?.roleChanged) {
        notifySuccess(`Yetkiniz güncellendi: ${getRoleLabel(res.user.role, currentLanguage)}`, 'Oturum')
      }
    }
    const offStatus = websocketService.onStatusChange((connected) => { if (connected) sync() })
    const offError = websocketService.onServerError(() => sync())
    const onFocus = () => sync()
    window.addEventListener('focus', onFocus)
    const timer = setInterval(sync, 120000)
    return () => {
      offStatus()
      offError()
      window.removeEventListener('focus', onFocus)
      clearInterval(timer)
    }
  }, [refreshSession, currentLanguage])

  // Bildirim bağlantısı kullanıcının yetkili ekranına çevrilir (ör. kasa sayımı: muhasebede /accounting, müdürde /approvals)
  const canOpen = (route) => !!resolveLink(user, route)

  const handleNotificationClick = (notif) => {
    if (!notif.isRead) markAsRead(notif.id)
    const target = resolveLink(user, notif.route)
    if (target) {
      navigate(target)
      setShowNotifications(false)
    }
  }

  // Sunucu bildirimleri kullanıcının rolüne göre zaten kapsamlandırır
  const userNotifications = notifications
  const userUnreadCount = unreadCount

  const filteredNav = NAV_ITEMS

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  const handleNavClick = (path) => {
    navigate(path)
    setMobileMenuOpen(false)
  }

  return (
    <div className={`layout ${sidebarCollapsed ? 'layout--collapsed' : ''}`}>
      {/* Mobile Overlay */}
      {mobileMenuOpen && (
        <div className="layout-overlay" onClick={() => setMobileMenuOpen(false)} />
      )}

      {/* Sidebar */}
      <aside className={`sidebar ${mobileMenuOpen ? 'sidebar--mobile-open' : ''}`}>
        <div className="sidebar-header">
          <div className="sidebar-brand" onClick={() => navigate('/')}>
            <div className="sidebar-logo">
              <img
                src={`${import.meta.env.BASE_URL}logo.svg`}
                alt="GastroSync Logo"
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: '50%',
                  objectFit: 'cover',
                  boxShadow: '0 0 12px rgba(16, 185, 129, 0.45), 0 2px 4px rgba(0,0,0,0.3)',
                  border: '1.5px solid rgba(212, 175, 55, 0.6)'
                }}
              />
            </div>
            {!sidebarCollapsed && <span className="sidebar-brand-text">GastroSync</span>}
          </div>
          <button
            className="sidebar-collapse-btn desktop-only"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            aria-label="Menüyü daralt"
          >
            <FiChevronLeft className={sidebarCollapsed ? 'rotated' : ''} />
          </button>
          <button
            className="sidebar-close-btn mobile-only"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Menüyü kapat"
          >
            <FiX />
          </button>
        </div>

        <nav className="sidebar-nav">
          {filteredNav.map((item) => {
            const Icon = item.icon
            const isActive = location.pathname === item.path
            return (
              <button
                key={item.path}
                className={`sidebar-nav-item ${isActive ? 'sidebar-nav-item--active' : ''}`}
                onClick={() => handleNavClick(item.path)}
                title={sidebarCollapsed ? item.label : undefined}
              >
                <Icon className="sidebar-nav-icon" />
                {!sidebarCollapsed && <span>{item.label}</span>}
              </button>
            )
          })}
        </nav>

        {/* User Info at bottom */}
        <div className="sidebar-footer">
          <div className="sidebar-user">
            <div
              className="sidebar-avatar"
              style={{ backgroundColor: ROLE_COLORS[user?.role] }}
            >
              {user?.avatar}
            </div>
            {!sidebarCollapsed && (
              <div className="sidebar-user-info">
                <span className="sidebar-user-name">{user?.name}</span>
                <span className="sidebar-user-role">{getRoleLabel(user?.role, currentLanguage)}</span>
              </div>
            )}
          </div>
          <button
            className="sidebar-logout"
            onClick={() => navigate('/change-password')}
            title="Şifre Değiştir"
          >
            <FiKey />
            {!sidebarCollapsed && <span>Şifre Değiştir</span>}
          </button>
          <button
            className="sidebar-logout"
            onClick={handleLogout}
            title={t.logout}
          >
            <FiLogOut />
            {!sidebarCollapsed && <span>{t.logout}</span>}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="layout-main">
        {/* Top Header */}
        <header className="layout-header">
          <button
            className="layout-menu-btn mobile-only"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Menüyü aç"
          >
            <FiMenu />
          </button>

          <div className="layout-header-left">
            <h1 className="layout-page-title">
              {filteredNav.find((n) => n.path === location.pathname)?.label || 'GastroSync'}
            </h1>
            <span className="layout-breadcrumb">{profile.data?.displayName || 'GastroSync'}</span>
          </div>

          <div className="layout-header-right" style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '12px' }}>
            {/* DİL DEĞİŞTİRME MENÜSÜ (Tek Tuşla Şirket Dilinde Konuşun) */}
            <div style={{ position: 'relative' }}>
              <button
                onClick={() => setShowLangMenu(!showLangMenu)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  backgroundColor: '#ffffff',
                  border: '1.5px solid #cbd5e1',
                  borderRadius: '10px',
                  padding: '6px 10px',
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: '0.82rem',
                  color: '#1e293b'
                }}
                title="Şirket Dilini Değiştir"
              >
                <FiGlobe size={15} color="#059669" />
                <span>{SUPPORTED_LANGUAGES.find(l => l.code === currentLanguage)?.flag}</span>
                <span style={{ textTransform: 'uppercase' }}>{currentLanguage}</span>
              </button>

              {showLangMenu && (
                <div
                  style={{
                    position: 'absolute',
                    top: '42px',
                    right: 0,
                    width: '160px',
                    backgroundColor: '#ffffff',
                    borderRadius: '12px',
                    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.1)',
                    border: '1px solid #e2e8f0',
                    zIndex: 1000,
                    padding: '6px'
                  }}
                >
                  {SUPPORTED_LANGUAGES.map((lang) => (
                    <button
                      key={lang.code}
                      onClick={() => {
                        setLanguage(lang.code)
                        setShowLangMenu(false)
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        width: '100%',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        border: 'none',
                        background: currentLanguage === lang.code ? '#ecfdf5' : 'none',
                        color: currentLanguage === lang.code ? '#065f46' : '#1e293b',
                        fontWeight: currentLanguage === lang.code ? 800 : 500,
                        cursor: 'pointer',
                        textAlign: 'left',
                        fontSize: '0.85rem'
                      }}
                    >
                      <span style={{ fontSize: '1.1rem' }}>{lang.flag}</span>
                      <span>{lang.label}</span>
                      {currentLanguage === lang.code && <span style={{ marginLeft: 'auto', fontWeight: 900 }}>✓</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <span
              title={isWsConnected ? 'Canlı bağlantı aktif' : 'Canlı bağlantı yok — veriler periyodik yenileniyor'}
              style={{ width: 10, height: 10, borderRadius: '50%', background: isWsConnected ? '#10b981' : '#f59e0b', display: 'inline-block' }}
            />
            <div className="layout-header-date">
              {new Date().toLocaleDateString(currentLanguage === 'en' ? 'en-US' : currentLanguage === 'de' ? 'de-DE' : currentLanguage === 'ar' ? 'ar-SA' : 'tr-TR', {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })}
            </div>

            {/* ROL TABANLI BİLDİRİM ZİLİ (Bildirim Kutusu & Paneli) */}
            <div style={{ position: 'relative' }}>
              <button
                onClick={() => setShowNotifications(!showNotifications)}
                style={{
                  position: 'relative',
                  backgroundColor: showNotifications ? '#ecfdf5' : '#f8fafc',
                  border: `1.5px solid ${showNotifications ? '#10b981' : '#e2e8f0'}`,
                  borderRadius: '12px',
                  width: '40px',
                  height: '40px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  color: '#1e293b',
                  transition: 'all 0.2s',
                  fontSize: '18px'
                }}
                title="Rol Bildirimleri"
              >
                <FiBell />
                {userUnreadCount > 0 && (
                  <span
                    style={{
                      position: 'absolute',
                      top: '-4px',
                      right: '-4px',
                      backgroundColor: '#ef4444',
                      color: '#ffffff',
                      fontSize: '10px',
                      fontWeight: 800,
                      borderRadius: '10px',
                      minWidth: '18px',
                      height: '18px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: '0 4px',
                      boxShadow: '0 2px 4px rgba(239, 68, 68, 0.4)'
                    }}
                  >
                    {userUnreadCount}
                  </span>
                )}
              </button>

              {/* BİLDİRİM AÇILIR PANELİ (DROPDOWN) */}
              {showNotifications && (
                <div
                  style={{
                    position: 'absolute',
                    top: '48px',
                    right: 0,
                    width: '360px',
                    maxWidth: '90vw',
                    backgroundColor: '#ffffff',
                    borderRadius: '16px',
                    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
                    border: '1px solid #e2e8f0',
                    zIndex: 1000,
                    overflow: 'hidden'
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '12px 16px',
                      backgroundColor: '#f8fafc',
                      borderBottom: '1px solid #e2e8f0'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '16px' }}>🔔</span>
                      <strong style={{ fontSize: '0.9rem', color: '#0f172a' }}>{t.notifications}</strong>
                      <span
                        style={{
                          fontSize: '0.72rem',
                          backgroundColor: '#e0e7ff',
                          color: '#4338ca',
                          padding: '2px 8px',
                          borderRadius: '12px',
                          fontWeight: 700
                        }}
                      >
                        {getRoleLabel(user?.role, currentLanguage)}
                      </span>
                    </div>
                    {userUnreadCount > 0 && (
                      <button
                        onClick={() => markAllAsRead()}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: '#059669',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px'
                        }}
                      >
                        <FiCheckCircle size={12} /> {t.markAllRead}
                      </button>
                    )}
                  </div>

                  <div style={{ maxHeight: '420px', overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
                    {userNotifications.length > notifLimit && (
                      <button
                        type="button"
                        onClick={() => setNotifLimit((n) => n + 15)}
                        style={{ order: 99, width: '100%', padding: '10px', border: 'none', borderTop: '1px solid #f1f5f9', background: '#f8fafc', color: '#059669', fontWeight: 700, cursor: 'pointer' }}
                      >
                        Daha fazla göster ({userNotifications.length - notifLimit})
                      </button>
                    )}
                    {userNotifications.length === 0 ? (
                      <div style={{ padding: '30px 20px', textAlign: 'center', color: '#94a3b8', fontSize: '0.85rem' }}>
                        📭 {t.noNotifications}
                      </div>
                    ) : (
                      userNotifications.slice(0, notifLimit).map((notif) => {
                        const localized = getLocalizedNotification(notif, currentLanguage)
                        const severity = notif.severity || 'INFO'
                        const badgeStyle = severity === 'CRITICAL'
                          ? { bg: '#fee2e2', color: '#b91c1c', border: '#fca5a5', label: 'KRİTİK' }
                          : severity === 'WARNING'
                          ? { bg: '#fef3c7', color: '#b45309', border: '#fde68a', label: 'UYARI' }
                          : { bg: '#ecfdf5', color: '#047857', border: '#a7f3d0', label: 'BİLGİ' }

                        return (
                          <div
                            key={notif.id}
                            onClick={() => handleNotificationClick(notif)}
                            style={{
                              padding: '12px 16px',
                              borderBottom: '1px solid #f1f5f9',
                              backgroundColor: notif.isRead ? '#ffffff' : '#f0fdf4',
                              cursor: 'pointer',
                              transition: 'background-color 0.15s',
                              position: 'relative'
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px', gap: '6px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span
                                  style={{
                                    fontSize: '9px',
                                    fontWeight: 900,
                                    padding: '1px 6px',
                                    borderRadius: '6px',
                                    backgroundColor: badgeStyle.bg,
                                    color: badgeStyle.color,
                                    border: `1px solid ${badgeStyle.border}`,
                                    letterSpacing: '0.5px'
                                  }}
                                >
                                  {badgeStyle.label}
                                </span>
                                <strong style={{ fontSize: '0.82rem', color: notif.isRead ? '#475569' : '#065f46' }}>
                                  {localized.title}
                                </strong>
                              </div>
                              {!notif.isRead && (
                                <span style={{ width: '8px', height: '8px', borderRadius: '4px', backgroundColor: '#10b981', flexShrink: 0 }} />
                              )}
                            </div>
                            <p style={{ margin: '0 0 6px 0', fontSize: '0.78rem', color: '#334155', lineHeight: '1.4' }}>
                              {localized.message}
                            </p>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.7rem', color: '#64748b' }}>
                              <span>👤 {notif.senderName || 'Sistem'}</span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                {canOpen(notif.route) && (
                                  <span style={{ color: '#059669', fontWeight: 800, textDecoration: 'underline' }}>
                                    İncele →
                                  </span>
                                )}
                                <span>🕒 {notif.createdAt ? new Date(notif.createdAt).toLocaleTimeString(currentLanguage === 'ar' ? 'ar-SA' : currentLanguage === 'en' ? 'en-US' : currentLanguage === 'de' ? 'de-DE' : 'tr-TR', { hour: '2-digit', minute: '2-digit' }) : 'Az önce'}</span>
                              </div>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <div
              className="layout-header-avatar"
              style={{ backgroundColor: ROLE_COLORS[user?.role] }}
            >
              {user?.avatar}
            </div>
          </div>
        </header>

        {/* Page Content */}
        <main className="layout-content">
          {children}
        </main>

        {/* Dahili Restoran Telsizi & Ekip Sohbet Modülü */}
        <RestaurantTeamChat />
      </div>
    </div>
  )
}
