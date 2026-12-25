'use client';

/**
 * The notification bell: unread count, the reader's own notifications and "mark as read".
 * The server only ever returns the signed-in person's notifications.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { Bell } from 'lucide-react';
import { getNotifications, getUnreadNotificationCount, markNotificationRead, markAllNotificationsRead, type Notification } from '@/lib/api';

const REFRESH_MS = 60000;

export default function NotificationBell() {
  const { t, i18n } = useTranslation();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Notification[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const refreshCount = useCallback(() => {
    // A failed refresh keeps the last number; the next one tries again.
    getUnreadNotificationCount().then((res) => setUnread(res.data.count)).catch(() => {});
  }, []);

  useEffect(() => {
    refreshCount();
    const timer = setInterval(refreshCount, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refreshCount, pathname]);

  const load = async (next: number) => {
    setLoading(true);
    setFailed(false);
    try {
      const res = await getNotifications(next);
      setItems((list) => (next === 1 ? res.data.notifications
        : [...list, ...res.data.notifications.filter((n) => !list.some((old) => old.id === n.id))]));
      setPage(next);
      setPages(res.data.total_pages);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    if (!open) { load(1); refreshCount(); }
    setOpen(!open);
  };

  const markRead = async (id: Notification['id']) => {
    try {
      await markNotificationRead(id);
      setItems((list) => list.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
      refreshCount();
    } catch {
      setFailed(true);
    }
  };

  const markAll = async () => {
    try {
      await markAllNotificationsRead();
      setItems((list) => list.map((n) => ({ ...n, is_read: true })));
      setUnread(0);
    } catch {
      setFailed(true);
    }
  };

  const textOf = (n: Notification) => (n.notification_type === 'STATUS_CHANGED'
    ? t('notifications.status_changed', { status: t(`status.${n.message}`, { defaultValue: n.message }) })
    : n.message);
  const linkButton: React.CSSProperties = { background: 'none', border: 'none', padding: 0, color: '#1d4ed8', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' };

  return (
    <div style={{ position: 'relative' }} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
      <button id="notification-bell" type="button" aria-expanded={open} aria-label={t('notifications.open', { total: unread })} onClick={toggle}
        style={{ position: 'relative', display: 'flex', padding: 7, borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.1)', color: 'white', cursor: 'pointer' }}>
        <Bell size={16} />
        {unread > 0 && (
          <span data-testid="unread-count" style={{ position: 'absolute', top: -6, right: -6, minWidth: 18, padding: '0 5px', borderRadius: 9, background: '#ef4444', color: 'white', fontSize: '0.65rem', fontWeight: 700, lineHeight: '18px', textAlign: 'center' }}>
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div id="notification-list" role="dialog" aria-label={t('notifications.title')}
          style={{ position: 'fixed', top: 60, right: 8, width: 'min(360px, calc(100vw - 16px))', maxHeight: 'min(480px, calc(100vh - 80px))', overflowY: 'auto', background: 'white', borderRadius: 12, border: '1px solid #e2e8f0', boxShadow: '0 10px 40px rgba(0,0,0,0.2)', zIndex: 1001, padding: 12, textAlign: 'left' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <strong style={{ color: '#0f172a', fontSize: '0.9rem' }}>{t('notifications.title')}</strong>
            {unread > 0 && <button type="button" id="mark-all-read" style={linkButton} onClick={markAll}>{t('notifications.mark_all_read')}</button>}
          </div>
          {failed && <p role="alert" style={{ color: '#b91c1c', fontSize: '0.8rem', margin: '0 0 8px' }}>{t('notifications.failed')}</p>}
          {!loading && !failed && items.length === 0 && <p style={{ color: '#64748b', fontSize: '0.8rem', margin: 0 }}>{t('notifications.empty')}</p>}
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {items.map((n) => (
              <li key={n.id} data-testid="notification" data-read={n.is_read} style={{ borderTop: '1px solid #f1f5f9', padding: '10px 6px', background: n.is_read ? 'transparent' : '#eff6ff' }}>
                <div style={{ color: '#0f172a', fontSize: '0.83rem', fontWeight: n.is_read ? 500 : 800, overflowWrap: 'anywhere' }}>{n.title}</div>
                <div style={{ color: '#475569', fontSize: '0.78rem' }}>{textOf(n)}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 4 }}>
                  <span style={{ color: '#64748b', fontSize: '0.68rem' }}>{new Date(n.created_at).toLocaleString(i18n.language === 'kn' ? 'kn-IN' : 'en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                  {!n.is_read && <button type="button" style={linkButton} onClick={() => markRead(n.id)}>{t('notifications.mark_read')}</button>}
                </div>
              </li>
            ))}
          </ul>
          {loading && <p style={{ color: '#64748b', fontSize: '0.8rem', margin: '8px 0 0' }}>{t('notifications.loading')}</p>}
          {!loading && page < pages && <button type="button" style={{ ...linkButton, marginTop: 8 }} onClick={() => load(page + 1)}>{t('notifications.load_more')}</button>}
          <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 8, marginTop: 8 }}>
            <Link href="/complaints" onClick={() => setOpen(false)} style={{ color: '#1d4ed8', fontSize: '0.78rem', fontWeight: 700 }}>{t('notifications.view_complaints')}</Link>
          </div>
        </div>
      )}
    </div>
  );
}
