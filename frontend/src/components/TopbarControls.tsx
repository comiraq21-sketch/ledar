import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  Check,
  CheckCheck,
  Crown,
  Database,
  Download,
  FileText,
  Globe,
  KeyRound,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import { usePwaInstall } from './InstallAppButton';
import type { LanguageCode } from '../i18n/types';
import {
  initNotificationAudioUnlock,
  isNotificationSoundMuted,
  playNotificationChime,
  setNotificationSoundMuted,
} from '../utils/notificationSound';

export interface NotificationItem {
  id: string;
  category: string;
  severity: string;
  title: string;
  message: string;
  target_tab: string;
  target_label: string;
  is_read: boolean;
  created_at: string;
}

interface TopbarControlsProps {
  initials: string;
  userName: string;
  onNavigateTab: (tabId: string, label?: string) => void;
}

function getCategoryStyle(category: string): { bg: string; icon: React.ReactNode } {
  switch (category) {
    case 'INVOICE':
      return { bg: '#2563eb', icon: <FileText size={15} color="#fff" /> };
    case 'PAYMENT':
      return { bg: '#059669', icon: <Wallet size={15} color="#fff" /> };
    case 'LOW_STOCK':
    case 'OVERDUE':
      return { bg: '#dc2626', icon: <AlertTriangle size={15} color="#fff" /> };
    case 'SUBSCRIPTION':
      return { bg: '#c99a3b', icon: <Crown size={15} color="#fff" /> };
    case 'BACKUP':
      return { bg: '#0d9488', icon: <Database size={15} color="#fff" /> };
    case 'AI_ALERT':
      return { bg: '#7c3aed', icon: <Sparkles size={15} color="#fff" /> };
    case 'LOGIN':
      return { bg: '#0891b2', icon: <LogIn size={15} color="#fff" /> };
    default:
      return { bg: '#0b2142', icon: <Bell size={15} color="#fff" /> };
  }
}

function formatRelativeTime(iso: string, lang: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return lang === 'en' ? 'Just now' : lang === 'ckb' ? 'ئێستا' : 'الآن';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return lang === 'en' ? `${mins}m ago` : lang === 'ckb' ? `${mins} خولەک` : `منذ ${mins} د`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return lang === 'en' ? `${hrs}h ago` : lang === 'ckb' ? `${hrs} کاتژمێر` : `منذ ${hrs} س`;
  const days = Math.floor(hrs / 24);
  return lang === 'en' ? `${days}d ago` : lang === 'ckb' ? `${days} ڕۆژ` : `منذ ${days} يوم`;
}

export const TopbarControls: React.FC<TopbarControlsProps> = ({
  initials,
  userName,
  onNavigateTab,
}) => {
  const { t, language, setLanguage, dir } = useI18n();
  const { session, logout } = useAuth();
  const { canInstall: canInstallPwa, isInstalled: isPwaInstalled, installing: pwaInstalling, triggerInstall: triggerPwaInstall } = usePwaInstall();

  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [muted, setMuted] = useState<boolean>(() => isNotificationSoundMuted());
  const [soundTestStatus, setSoundTestStatus] = useState<string | null>(null);

  useEffect(() => {
    initNotificationAudioUnlock();
  }, []);

  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [toast, setToast] = useState<NotificationItem | null>(null);

  // Modals
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [pwaHelpOpen, setPwaHelpOpen] = useState(false);

  // Change password state
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMsg, setPwMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const fetchNotifications = useCallback(async () => {
    try {
      const res = await apiRequest<{ unread_count: number; notifications: NotificationItem[] }>('/api/v1/audit/notifications/');
      setUnreadCount(res.unread_count);
      setNotifications(res.notifications);

      if (!initializedRef.current) {
        res.notifications.forEach((n) => seenIdsRef.current.add(n.id));
        initializedRef.current = true;
        // Show an initial subtle toast for the latest unread notification once per session load
        const latestUnread = res.notifications.find((n) => !n.is_read);
        if (latestUnread) {
          setToast(latestUnread);
          window.setTimeout(() => setToast((cur) => (cur?.id === latestUnread.id ? null : cur)), 6500);
        }
      } else {
        const brandNew = res.notifications.find((n) => !n.is_read && !seenIdsRef.current.has(n.id));
        res.notifications.forEach((n) => seenIdsRef.current.add(n.id));
        if (brandNew) {
          setToast(brandNew);
          void playNotificationChime(false);
          window.setTimeout(() => setToast((cur) => (cur?.id === brandNew.id ? null : cur)), 6500);
        }
      }
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    initializedRef.current = false;
    seenIdsRef.current.clear();
    void fetchNotifications();
    const timer = window.setInterval(() => {
      void fetchNotifications();
    }, 30000);
    const onSync = () => {
      setMuted(isNotificationSoundMuted());
      void fetchNotifications();
    };
    window.addEventListener('ledar-notif-sync', onSync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('ledar-notif-sync', onSync);
    };
  }, [fetchNotifications, session?.active_company?.id, session?.active_branch?.id]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setNotificationSoundMuted(next);
    if (!next) {
      void playNotificationChime(true);
    }
  };

  const handleTestSound = async () => {
    const played = await playNotificationChime(true);
    setSoundTestStatus(played ? t('topbarMenu.soundPlayed') : t('topbarMenu.soundBlocked'));
    window.setTimeout(() => setSoundTestStatus(null), 2600);
  };

  const handleOpenNotification = async (n: NotificationItem) => {
    setNotifOpen(false);
    setToast(null);
    if (!n.is_read) {
      try {
        await apiRequest(`/api/v1/audit/notifications/${n.id}/read/`, { method: 'POST' });
        setNotifications((prev) => prev.map((it) => (it.id === n.id ? { ...it, is_read: true } : it)));
        setUnreadCount((c) => Math.max(0, c - 1));
      } catch {
        // ignore
      }
    }
    if (n.target_tab) {
      onNavigateTab(n.target_tab, n.target_label || n.title);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiRequest('/api/v1/audit/notifications/read-all/', { method: 'POST' });
      setNotifications((prev) => prev.map((it) => ({ ...it, is_read: true })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  };

  const handleDismiss = async (e: React.MouseEvent, n: NotificationItem) => {
    e.stopPropagation();
    try {
      await apiRequest(`/api/v1/audit/notifications/${n.id}/`, { method: 'DELETE' });
      setNotifications((prev) => prev.filter((it) => it.id !== n.id));
      if (!n.is_read) setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // ignore
    }
  };

  const handleChangeLanguage = async (lang: LanguageCode) => {
    setLanguage(lang);
    try {
      await apiRequest('/api/v1/auth/language/', { method: 'POST', body: { preferred_language: lang } });
    } catch {
      // ignore
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwBusy(true);
    setPwMsg(null);
    try {
      await apiRequest('/api/v1/auth/change-password/', {
        method: 'POST',
        body: { current_password: curPw, new_password: newPw },
      });
      setCurPw('');
      setNewPw('');
      setPwMsg({ type: 'success', text: t('topbarMenu.passwordChanged') });
    } catch (err) {
      setPwMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setPwBusy(false);
    }
  };

  return (
    <div ref={containerRef} className="topbar-controls-group">
      {/* 1) Notifications Bell Button */}
      <button
        type="button"
        className="topbar-bell-btn"
        onClick={() => {
          setNotifOpen((o) => !o);
          setProfileOpen(false);
          setToast(null);
        }}
        aria-label={t('topbarMenu.notifications')}
        data-testid="topbar-notif-btn"
      >
        <Bell size={18} />
        {unreadCount > 0 && (
          <span className="notif-badge-count" data-testid="notif-unread-badge">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* 2) Profile Trigger Button (visible on BOTH desktop and mobile) */}
      <button
        type="button"
        className="user-chip topbar-profile-trigger"
        onClick={() => {
          setProfileOpen((o) => !o);
          setNotifOpen(false);
        }}
        data-testid="topbar-profile-btn"
      >
        <span className="avatar-circle avatar-circle-navy" style={{ width: 28, height: 28, fontSize: 11 }}>
          {initials}
        </span>
        <span className="topbar-profile-name">{userName}</span>
      </button>

      {/* Notifications Dropdown */}
      {notifOpen && (
        <div className="topbar-popover notif-popover" dir={dir} data-testid="notif-dropdown">
          <div className="topbar-pop-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <strong style={{ fontSize: 14, color: '#0b2142' }}>{t('topbarMenu.notifications')}</strong>
              {unreadCount > 0 && <span className="pill-badge pill-red">{unreadCount}</span>}
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="topbar-mini-btn"
                style={{ width: 'auto', paddingInline: 8, gap: 4, fontSize: 11.5, fontWeight: 700, color: '#0b2142' }}
                onClick={() => void handleTestSound()}
                title={t('topbarMenu.testSound')}
                data-testid="notif-test-sound-btn"
              >
                <Volume2 size={13} color="#0d9488" />
                <span>{t('topbarMenu.testSound')}</span>
              </button>
              <button
                type="button"
                className="topbar-mini-btn"
                onClick={toggleMute}
                title={muted ? t('topbarMenu.unmuteSound') : t('topbarMenu.muteSound')}
                data-testid="notif-mute-btn"
              >
                {muted ? <VolumeX size={15} color="#dc2626" /> : <Volume2 size={15} color="#0d9488" />}
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  className="topbar-mini-btn"
                  onClick={() => void handleMarkAllRead()}
                  title={t('topbarMenu.markAllRead')}
                  data-testid="notif-mark-all-read-btn"
                >
                  <CheckCheck size={15} color="#0d9488" />
                </button>
              )}
              <button
                type="button"
                className="topbar-mini-btn"
                onClick={() => setNotifOpen(false)}
                aria-label={t('sales.print.close')}
                title={t('sales.print.close')}
                data-testid="notif-close-btn"
              >
                <X size={15} />
              </button>
            </div>
          </div>
          {soundTestStatus && (
            <div style={{ padding: '6px 14px', background: '#ecfdf5', color: '#065f46', fontSize: 12, fontWeight: 700, borderBottom: '1px solid #a7f3d0' }} data-testid="sound-test-status">
              ♪ {soundTestStatus}
            </div>
          )}

          <div className="notif-list">
            {notifications.length === 0 ? (
              <div style={{ padding: '26px 14px', textAlign: 'center', color: '#64748b', fontSize: 13 }}>
                {t('topbarMenu.noNotifications')}
              </div>
            ) : (
              notifications.map((n) => {
                const st = getCategoryStyle(n.category);
                return (
                  <div
                    key={n.id}
                    className={`notif-item ${n.is_read ? '' : 'unread'}`}
                    onClick={() => void handleOpenNotification(n)}
                    data-testid={`notif-item-${n.id}`}
                  >
                    <span className="notif-cat-icon" style={{ backgroundColor: st.bg }}>
                      {st.icon}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span className="notif-item-title">{n.title}</span>
                        <span className="notif-item-time">{formatRelativeTime(n.created_at, language)}</span>
                      </div>
                      <div className="notif-item-msg">{n.message}</div>
                    </div>
                    <button
                      type="button"
                      className="notif-del-btn"
                      onClick={(e) => void handleDismiss(e, n)}
                      title={t('tableActions.delete')}
                      data-testid={`notif-delete-${n.id}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div
            style={{
              padding: '10px 12px',
              borderTop: '1px solid #e2e8f0',
              background: '#f8fafc',
              borderBottomLeftRadius: 14,
              borderBottomRightRadius: 14,
            }}
          >
            <button
              type="button"
              className="btn-ref-teal"
              style={{ width: '100%', justifyContent: 'center', minHeight: 38, fontSize: 13 }}
              onClick={() => {
                setNotifOpen(false);
                onNavigateTab('settings.notifications', t('nav.sub.settings_notifications'));
              }}
              data-testid="notif-open-center-btn"
            >
              <Bell size={15} />
              <span>{t('nav.sub.settings_notifications')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Profile Dropdown */}
      {profileOpen && (
        <div className="topbar-popover profile-popover" dir={dir} data-testid="profile-dropdown">
          <div className="profile-pop-head" style={{ position: 'relative' }}>
            <span className="profile-pop-avatar">
              {initials}
            </span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="profile-pop-name">{userName}</div>
              <div className="profile-pop-email" dir="ltr">{session?.user?.email}</div>
              <div className="profile-pop-badges">
                {session?.role && <span className="profile-head-badge badge-teal">{t(`roles.${session.role}`)}</span>}
                {session?.active_branch && <span className="profile-head-badge badge-gold">{session.active_branch.name}</span>}
              </div>
            </div>
            <button
              type="button"
              className="ledar-modal-close-btn"
              onClick={() => setProfileOpen(false)}
              aria-label={t('common.close')}
              data-testid="profile-close-btn"
              style={{ flexShrink: 0, alignSelf: 'flex-start' }}
            >
              <X size={15} />
            </button>
          </div>

          <div className="profile-pop-menu">
            <button
              type="button"
              className="profile-menu-item"
              onClick={() => { setProfileOpen(false); setAccountModalOpen(true); }}
              data-testid="profile-my-account-btn"
            >
              <span className="profile-item-icon" style={{ background: '#2563eb' }}>
                <User size={15} color="#ffffff" />
              </span>
              <span className="profile-item-label">{t('topbarMenu.myAccount')}</span>
            </button>
            <button
              type="button"
              className="profile-menu-item"
              onClick={() => { setProfileOpen(false); setPwMsg(null); setPwModalOpen(true); }}
              data-testid="profile-change-pw-btn"
            >
              <span className="profile-item-icon" style={{ background: '#d97706' }}>
                <KeyRound size={15} color="#ffffff" />
              </span>
              <span className="profile-item-label">{t('topbarMenu.changePassword')}</span>
            </button>
            <button
              type="button"
              className="profile-menu-item"
              onClick={toggleMute}
              data-testid="profile-sound-toggle-btn"
            >
              <span className="profile-item-icon" style={{ background: muted ? '#dc2626' : '#0d9488' }}>
                {muted ? <VolumeX size={15} color="#ffffff" /> : <Volume2 size={15} color="#ffffff" />}
              </span>
              <span className="profile-item-label">{muted ? t('topbarMenu.soundMuted') : t('topbarMenu.soundEnabled')}</span>
            </button>
            <button
              type="button"
              className="profile-menu-item"
              onClick={() => void handleTestSound()}
              data-testid="profile-test-sound-btn"
            >
              <span className="profile-item-icon" style={{ background: '#7c3aed' }}>
                <Bell size={15} color="#ffffff" />
              </span>
              <span className="profile-item-label">{t('topbarMenu.testSound')}</span>
            </button>
            <button
              type="button"
              className="profile-menu-item"
              disabled={isPwaInstalled || pwaInstalling}
              onClick={() => {
                setProfileOpen(false);
                if (canInstallPwa) {
                  void triggerPwaInstall();
                } else if (!isPwaInstalled) {
                  setPwaHelpOpen(true);
                }
              }}
              data-testid="profile-install-pwa-btn"
            >
              <span className="profile-item-icon" style={{ background: isPwaInstalled ? '#059669' : '#0b2142' }}>
                {isPwaInstalled ? <Check size={15} color="#ffffff" /> : <Download size={15} color="#ffffff" />}
              </span>
              <span className="profile-item-label">
                {isPwaInstalled ? t('pwa.installedBadge') : t('pwa.installApp')}
              </span>
            </button>

            <div className="profile-lang-row">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontSize: 13, color: '#0b2142', fontWeight: 700 }}>
                <span className="profile-item-icon" style={{ background: '#0b2142' }}>
                  <Globe size={15} color="#ffffff" />
                </span>
                <span>{t('languages.label')}</span>
              </span>
              <div className="profile-lang-group">
                {(['ar', 'en', 'ckb'] as LanguageCode[]).map((lc) => (
                  <button
                    key={lc}
                    type="button"
                    className={`profile-lang-pill ${language === lc ? 'active' : ''}`}
                    onClick={() => void handleChangeLanguage(lc)}
                  >
                    {lc === 'ar' ? 'ع' : lc === 'en' ? 'EN' : 'کو'}
                  </button>
                ))}
              </div>
            </div>

            <div className="profile-menu-divider" />
            <button
              type="button"
              className="profile-menu-item danger"
              onClick={() => { setProfileOpen(false); setLogoutConfirmOpen(true); }}
              data-testid="profile-logout-btn"
            >
              <span className="profile-item-icon" style={{ background: '#dc2626' }}>
                <LogOut size={15} color="#ffffff" />
              </span>
              <span className="profile-item-label">{t('topbar.logout')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Instant Floating Toast Popup */}
      {toast && (
        <div
          className="notif-toast"
          dir={dir}
          onClick={() => void handleOpenNotification(toast)}
          data-testid="notif-toast"
        >
          <span className="notif-cat-icon" style={{ backgroundColor: getCategoryStyle(toast.category).bg }}>
            {getCategoryStyle(toast.category).icon}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 13, color: '#0b2142' }}>{toast.title}</div>
            <div style={{ fontSize: 12, color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {toast.message}
            </div>
          </div>
          <button
            type="button"
            className="topbar-mini-btn"
            onClick={(e) => { e.stopPropagation(); setToast(null); }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* My Account Modal */}
      {accountModalOpen && (
        <div className="modal-backdrop" onClick={() => setAccountModalOpen(false)} data-testid="my-account-modal">
          <div className="account-modal-card" dir={dir} onClick={(e) => e.stopPropagation()}>
            <div className="account-modal-hero">
              <button
                type="button"
                className="account-modal-close"
                onClick={() => setAccountModalOpen(false)}
                aria-label={t('sales.print.close')}
                data-testid="account-modal-close-btn"
              >
                <X size={17} />
              </button>
              <div className="account-modal-avatar">{initials}</div>
              <h3 className="account-modal-name">{userName}</h3>
              <div className="account-modal-email" dir="ltr">{session?.user?.email}</div>
              <div className="account-modal-hero-badges">
                {session?.role && <span className="profile-head-badge badge-teal">{t(`roles.${session.role}`)}</span>}
                {session?.active_branch && <span className="profile-head-badge badge-gold">{session.active_branch.name}</span>}
              </div>
            </div>

            <div className="account-modal-body">
              <div className="account-info-row">
                <span className="account-info-icon" style={{ background: '#2563eb' }}>
                  <User size={16} color="#ffffff" />
                </span>
                <div className="account-info-text">
                  <span className="account-info-label">{t('contacts.name')}</span>
                  <span className="account-info-value">{userName}</span>
                </div>
              </div>

              <div className="account-info-row">
                <span className="account-info-icon" style={{ background: '#0d9488' }}>
                  <Mail size={16} color="#ffffff" />
                </span>
                <div className="account-info-text">
                  <span className="account-info-label">{t('login.email')}</span>
                  <span className="account-info-value" dir="ltr">{session?.user?.email || '—'}</span>
                </div>
              </div>

              <div className="account-info-row">
                <span className="account-info-icon" style={{ background: '#0b2142' }}>
                  <Building2 size={16} color="#ffffff" />
                </span>
                <div className="account-info-text">
                  <span className="account-info-label">{t('dashboard.currentCompany')}</span>
                  <span className="account-info-value">{session?.active_company?.name || '—'}</span>
                </div>
              </div>

              <div className="account-info-row">
                <span className="account-info-icon" style={{ background: '#d97706' }}>
                  <MapPin size={16} color="#ffffff" />
                </span>
                <div className="account-info-text">
                  <span className="account-info-label">{t('dashboard.currentBranch')}</span>
                  <span className="account-info-value">{session?.active_branch?.name || '—'}</span>
                </div>
              </div>

              <div className="account-info-row">
                <span className="account-info-icon" style={{ background: '#7c3aed' }}>
                  <ShieldCheck size={16} color="#ffffff" />
                </span>
                <div className="account-info-text">
                  <span className="account-info-label">{t('dashboard.yourRole')}</span>
                  <span className="account-info-value">{session?.role ? t(`roles.${session.role}`) : '—'}</span>
                </div>
              </div>
            </div>

            <div className="account-modal-footer">
              <button
                type="button"
                className="btn-ref-teal"
                onClick={() => { setAccountModalOpen(false); setPwMsg(null); setPwModalOpen(true); }}
                data-testid="account-modal-change-pw-btn"
              >
                <KeyRound size={15} />
                <span>{t('topbarMenu.changePassword')}</span>
              </button>
              <button
                type="button"
                className="btn-ref-outline"
                onClick={() => setAccountModalOpen(false)}
              >
                <span>{t('sales.print.close')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PWA Manual Install Help Modal */}
      {pwaHelpOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setPwaHelpOpen(false)}
          data-testid="pwa-install-help-modal"
        >
          <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <h3 className="card-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Download size={18} color="#0b2142" />
                <span>{t('pwa.installApp')} (LEDAR)</span>
              </h3>
              <button type="button" className="topbar-mini-btn" onClick={() => setPwaHelpOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <p style={{ margin: '0 0 14px', fontSize: 13.5, lineHeight: 1.7, color: '#334155' }}>
              {t('pwa.manualInstallHint')}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn-ref-teal" onClick={() => setPwaHelpOpen(false)}>
                {t('sales.print.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Change Password Modal */}
      {pwModalOpen && (
        <div className="modal-backdrop" onClick={() => setPwModalOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 className="card-title" style={{ margin: 0 }}>{t('topbarMenu.changePassword')}</h3>
              <button type="button" className="topbar-mini-btn" onClick={() => setPwModalOpen(false)}><X size={16} /></button>
            </div>
            {pwMsg && pwMsg.type === 'error' && <div className="alert alert-error" style={{ marginBottom: 12 }}>{pwMsg.text}</div>}
            <form onSubmit={handleChangePassword}>
              <div className="field">
                <label className="field-label">{t('topbarMenu.currentPassword')}</label>
                <input type="password" className="input" dir="ltr" value={curPw} onChange={(e) => setCurPw(e.target.value)} required />
              </div>
              <div className="field" style={{ marginTop: 10 }}>
                <label className="field-label">{t('settingsP9.newPassword')}</label>
                <input type="password" className="input" dir="ltr" minLength={10} value={newPw} onChange={(e) => setNewPw(e.target.value)} required />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setPwModalOpen(false)}>{t('common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={pwBusy}>
                  <Check size={14} /> {t('settingsP9.saveChanges')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Logout Confirmation Modal */}
      {logoutConfirmOpen && (
        <div className="modal-backdrop" onClick={() => setLogoutConfirmOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 400 }} onClick={(e) => e.stopPropagation()} data-testid="logout-confirm-modal">
            <h3 className="card-title" style={{ marginBottom: 8 }}>{t('topbar.logout')}</h3>
            <p className="card-subtitle" style={{ marginBottom: 16 }}>{t('topbarMenu.logoutConfirm')}</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setLogoutConfirmOpen(false)}>{t('common.cancel')}</button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => { setLogoutConfirmOpen(false); void logout(); }}
                data-testid="confirm-logout-btn"
              >
                <LogOut size={14} /> {t('topbar.logout')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
