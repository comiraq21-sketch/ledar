import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  Check,
  CheckCheck,
  Crown,
  Database,
  ExternalLink,
  FileText,
  LogIn,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  Wallet,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import type { NotificationItem } from '../../components/TopbarControls';
import { useAuth } from '../../context/AuthContext';
import { emitToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n/I18nContext';
import {
  isNotificationSoundMuted,
  playNotificationChime,
  setNotificationSoundMuted,
} from '../../utils/notificationSound';

interface NotificationCenterViewProps {
  onNavigateTab?: (tabId: string, label?: string) => void;
}

const CATEGORY_KEYS = [
  'ALL',
  'INVOICE',
  'PAYMENT',
  'LOW_STOCK',
  'OVERDUE',
  'AI_ALERT',
  'BACKUP',
  'SUBSCRIPTION',
  'LOGIN',
] as const;

type CategoryFilter = (typeof CATEGORY_KEYS)[number];

function getCategoryMeta(category: string): { bg: string; icon: React.ReactNode } {
  switch (category) {
    case 'INVOICE':
      return { bg: '#2563eb', icon: <FileText size={17} color="#fff" /> };
    case 'PAYMENT':
      return { bg: '#059669', icon: <Wallet size={17} color="#fff" /> };
    case 'LOW_STOCK':
    case 'OVERDUE':
      return { bg: '#dc2626', icon: <AlertTriangle size={17} color="#fff" /> };
    case 'SUBSCRIPTION':
      return { bg: '#c99a3b', icon: <Crown size={17} color="#fff" /> };
    case 'BACKUP':
      return { bg: '#0d9488', icon: <Database size={17} color="#fff" /> };
    case 'AI_ALERT':
      return { bg: '#7c3aed', icon: <Sparkles size={17} color="#fff" /> };
    case 'LOGIN':
      return { bg: '#0891b2', icon: <LogIn size={17} color="#fff" /> };
    default:
      return { bg: '#0b2142', icon: <Bell size={17} color="#fff" /> };
  }
}

function formatDateTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString('en-GB', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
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

function dispatchNotifSync() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ledar-notif-sync'));
  }
}

export const NotificationCenterView: React.FC<NotificationCenterViewProps> = ({
  onNavigateTab,
}) => {
  const { t, language } = useI18n();
  const { session } = useAuth();

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [readFilter, setReadFilter] = useState<'ALL' | 'UNREAD' | 'READ'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [muted, setMuted] = useState<boolean>(() => isNotificationSoundMuted());

  const loadNotifications = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const res = await apiRequest<{ unread_count: number; notifications: NotificationItem[] }>(
        '/api/v1/audit/notifications/'
      );
      setNotifications(res.notifications ?? []);
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadNotifications(false);
  }, [loadNotifications, session?.active_company?.id, session?.active_branch?.id]);

  useEffect(() => {
    const onSync = () => {
      setMuted(isNotificationSoundMuted());
      void loadNotifications(false);
    };
    window.addEventListener('ledar-notif-sync', onSync);
    return () => window.removeEventListener('ledar-notif-sync', onSync);
  }, [loadNotifications]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.is_read).length,
    [notifications]
  );

  const urgentCount = useMemo(
    () =>
      notifications.filter(
        (n) =>
          n.category === 'LOW_STOCK' ||
          n.category === 'OVERDUE' ||
          n.category === 'AI_ALERT' ||
          n.severity === 'WARNING' ||
          n.severity === 'ERROR'
      ).length,
    [notifications]
  );

  const categoryCounts = useMemo(() => {
    const map: Record<string, number> = { ALL: notifications.length };
    for (const n of notifications) {
      map[n.category] = (map[n.category] || 0) + 1;
    }
    return map;
  }, [notifications]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notifications.filter((n) => {
      if (readFilter === 'UNREAD' && n.is_read) return false;
      if (readFilter === 'READ' && !n.is_read) return false;
      if (categoryFilter !== 'ALL' && n.category !== categoryFilter) return false;
      if (q) {
        const hay = `${n.title} ${n.message} ${n.target_label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [notifications, readFilter, categoryFilter, search]);

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    setNotificationSoundMuted(next);
    dispatchNotifSync();
    if (!next) {
      void playNotificationChime(true);
    }
    emitToast({
      kind: 'info',
      title: next ? t('notifCenter.soundMutedTitle') : t('notifCenter.soundEnabledTitle'),
      message: next ? t('notifCenter.soundMutedHint') : t('notifCenter.soundEnabledHint'),
      silent: next,
    });
  };

  const handleTestSound = async () => {
    const played = await playNotificationChime(true);
    emitToast({
      kind: played ? 'info' : 'warning',
      title: played ? t('topbarMenu.soundPlayed') : t('topbarMenu.soundBlocked'),
      message: '',
      silent: true,
    });
  };

  const handleMarkRead = async (n: NotificationItem) => {
    if (n.is_read) return;
    try {
      await apiRequest(`/api/v1/audit/notifications/${n.id}/read/`, { method: 'POST', silentToast: true });
      setNotifications((prev) => prev.map((it) => (it.id === n.id ? { ...it, is_read: true } : it)));
      dispatchNotifSync();
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return;
    try {
      await apiRequest('/api/v1/audit/notifications/read-all/', { method: 'POST', silentToast: true });
      setNotifications((prev) => prev.map((it) => ({ ...it, is_read: true })));
      dispatchNotifSync();
      emitToast({
        kind: 'success',
        title: t('notifCenter.allReadSuccess'),
        message: '',
      });
    } catch {
      // ignore
    }
  };

  const handleDelete = async (n: NotificationItem) => {
    try {
      await apiRequest(`/api/v1/audit/notifications/${n.id}/`, { method: 'DELETE', silentToast: true });
      setNotifications((prev) => prev.filter((it) => it.id !== n.id));
      dispatchNotifSync();
      emitToast({
        kind: 'delete',
        title: 'تم الحذف بنجاح',
        message: n.title,
      });
    } catch {
      // ignore
    }
  };

  const handleOpenTarget = async (n: NotificationItem) => {
    if (!n.is_read) {
      await handleMarkRead(n);
    }
    if (n.target_tab) {
      onNavigateTab?.(n.target_tab, n.target_label || n.title);
    }
  };

  const getCategoryLabel = (cat: string): string => {
    const key = `notifCenter.categories.${cat}`;
    const tr = t(key);
    return tr === key ? cat : tr;
  };

  return (
    <div className="sales-pro-view" data-testid="notification-center-view">
      {/* Executive Hero Header */}
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#c99a3b' }}>
            <BellRing size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('nav.sub.settings_notifications')}</h1>
            <p className="card-subtitle">{t('notifCenter.subtitle')}</p>
          </div>
        </div>
        <div className="ref-toolbar">
          <button
            type="button"
            className="btn-ref-outline"
            onClick={() => void loadNotifications(true)}
            disabled={refreshing}
            data-testid="notif-center-refresh-btn"
          >
            <RefreshCw size={15} className={refreshing ? 'spin' : ''} />
            <span>{t('notifCenter.refresh')}</span>
          </button>
          <button
            type="button"
            className="btn-ref-outline"
            onClick={() => void handleTestSound()}
            data-testid="notif-center-test-sound-btn"
          >
            <Volume2 size={15} color="#0d9488" />
            <span>{t('topbarMenu.testSound')}</span>
          </button>
          <button
            type="button"
            className="btn-ref-outline"
            style={muted ? { borderColor: '#dc2626', color: '#dc2626' } : { borderColor: '#0d9488', color: '#0f766e' }}
            onClick={handleToggleMute}
            data-testid="notif-center-mute-btn"
          >
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            <span>{muted ? t('topbarMenu.unmuteSound') : t('topbarMenu.muteSound')}</span>
          </button>
          {unreadCount > 0 && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={() => void handleMarkAllRead()}
              data-testid="notif-center-mark-all-btn"
            >
              <CheckCheck size={15} />
              <span>{t('topbarMenu.markAllRead')}</span>
            </button>
          )}
        </div>
      </div>

      {/* 4 Executive KPI Cards */}
      <div className="sales-pro-kpi-strip">
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}>
            <Bell size={18} />
          </span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('notifCenter.kpiTotal')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{notifications.length}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: unreadCount > 0 ? '#dc2626' : '#059669' }}>
            <BellRing size={18} />
          </span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('notifCenter.kpiUnread')}</span>
            <span className="sales-pro-kpi-value" dir="ltr" style={{ color: unreadCount > 0 ? '#dc2626' : '#059669' }}>
              {unreadCount}
            </span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#d97706' }}>
            <AlertTriangle size={18} />
          </span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('notifCenter.kpiUrgent')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{urgentCount}</span>
          </div>
        </div>
        <div
          className="sales-pro-kpi"
          style={{ cursor: 'pointer' }}
          onClick={handleToggleMute}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleToggleMute();
            }
          }}
        >
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: muted ? '#64748b' : '#0d9488' }}>
            {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('notifCenter.kpiSound')}</span>
            <span className="sales-pro-kpi-value" style={{ fontSize: 15 }}>
              {muted ? t('notifCenter.soundOff') : t('notifCenter.soundOn')}
            </span>
          </div>
        </div>
      </div>

      {/* Filters & Search Card */}
      <div className="ref-card ref-card-pad" style={{ marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="topbar-search" style={{ flex: '1 1 240px', maxWidth: 420 }}>
            <Search size={15} className="topbar-search-icon" />
            <input
              type="text"
              placeholder={t('notifCenter.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ width: '100%', backgroundColor: '#ffffff' }}
              data-testid="notif-center-search"
            />
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(['ALL', 'UNREAD', 'READ'] as const).map((st) => (
              <button
                key={st}
                type="button"
                className={readFilter === st ? 'btn-ref-teal' : 'btn-ref-outline'}
                style={{ padding: '7px 14px', fontSize: 13 }}
                onClick={() => setReadFilter(st)}
                data-testid={`notif-filter-${st.toLowerCase()}`}
              >
                <span>
                  {st === 'ALL'
                    ? t('common.all')
                    : st === 'UNREAD'
                    ? `${t('notifCenter.unreadOnly')} (${unreadCount})`
                    : t('notifCenter.readOnly')}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Category Filter Pills */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px solid #eef2f6' }}>
          {CATEGORY_KEYS.map((cat) => {
            const cnt = categoryCounts[cat] ?? 0;
            if (cat !== 'ALL' && cnt === 0) return null;
            const active = categoryFilter === cat;
            return (
              <button
                key={cat}
                type="button"
                className={active ? 'btn-ref-teal' : 'btn-ref-outline'}
                style={{ padding: '5px 12px', fontSize: 12.5 }}
                onClick={() => setCategoryFilter(cat)}
                data-testid={`notif-cat-${cat}`}
              >
                <span>{getCategoryLabel(cat)}</span>
                <span className="pill-badge" style={{ marginInlineStart: 4, fontSize: 11, padding: '1px 6px', background: active ? 'rgba(255,255,255,0.22)' : '#f1f5f9', color: active ? '#fff' : '#0b2142' }}>
                  {cnt}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Notifications List */}
      <div className="ref-card ref-card-pad" data-testid="notif-center-list">
        {loading ? (
          <div style={{ textAlign: 'center', padding: 36, color: '#64748b' }}>{t('common.loading')}</div>
        ) : filtered.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 42, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                width: 56,
                height: 56,
                borderRadius: '50%',
                background: '#f1f5f9',
                color: '#64748b',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Bell size={26} />
            </span>
            <strong style={{ color: '#0b2142', fontSize: 15 }}>{t('topbarMenu.noNotifications')}</strong>
            <span style={{ color: '#64748b', fontSize: 13 }}>{t('notifCenter.emptyHint')}</span>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {filtered.map((n) => {
              const meta = getCategoryMeta(n.category);
              return (
                <div
                  key={n.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: 14,
                    padding: '14px 16px',
                    borderRadius: 14,
                    border: `1px solid ${n.is_read ? '#e2e8f0' : '#99f6e4'}`,
                    background: n.is_read ? '#ffffff' : '#f0fdfa',
                    flexWrap: 'wrap',
                  }}
                  data-testid={`notif-center-card-${n.id}`}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flex: '1 1 260px', minWidth: 0 }}>
                    <span
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 12,
                        backgroundColor: meta.bg,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      {meta.icon}
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        {!n.is_read && (
                          <span
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: '50%',
                              background: '#0d9488',
                              display: 'inline-block',
                              flexShrink: 0,
                            }}
                          />
                        )}
                        <strong style={{ color: '#0b2142', fontSize: 14.5 }}>{n.title}</strong>
                        <span className="pill-badge pill-slate" style={{ fontSize: 11 }}>
                          {getCategoryLabel(n.category)}
                        </span>
                      </div>
                      <p style={{ margin: '5px 0 6px', color: '#334155', fontSize: 13.5, lineHeight: 1.55 }}>
                        {n.message}
                      </p>
                      <div style={{ display: 'flex', gap: 12, fontSize: 11.5, color: '#64748b', flexWrap: 'wrap' }}>
                        <span>{formatRelativeTime(n.created_at, language)}</span>
                        <span dir="ltr">{formatDateTime(n.created_at)}</span>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {n.target_tab && (
                      <button
                        type="button"
                        className="btn-ref-teal"
                        style={{ padding: '6px 12px', fontSize: 12.5 }}
                        onClick={() => void handleOpenTarget(n)}
                      >
                        <ExternalLink size={13} />
                        <span>{t('notifCenter.openBtn')}</span>
                      </button>
                    )}
                    {!n.is_read && (
                      <button
                        type="button"
                        className="btn-ref-outline"
                        style={{ padding: '6px 10px', fontSize: 12.5 }}
                        onClick={() => void handleMarkRead(n)}
                        title={t('notifCenter.markReadBtn')}
                      >
                        <Check size={14} color="#059669" />
                        <span>{t('notifCenter.markReadBtn')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-ref-outline"
                      style={{ padding: '6px 10px', color: '#dc2626', borderColor: '#fecaca' }}
                      onClick={() => void handleDelete(n)}
                      aria-label={t('tableActions.delete')}
                      title={t('tableActions.delete')}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
