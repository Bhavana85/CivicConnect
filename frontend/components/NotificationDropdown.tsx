'use client';

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Bell, Clock, CheckCircle, AlertCircle, ExternalLink, Check, Star } from 'lucide-react';
import { Notification, NotificationType, apiBaseUrl } from '@/lib/api';

interface NotificationDropdownProps {
  unreadCount: number;
  onCountChange: (count: number) => void;
}

export default function NotificationDropdown({ unreadCount: initialUnreadCount, onCountChange }: NotificationDropdownProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);

  const fetchNotifications = async (pageNum = 1, append = false) => {
    setLoading(true);
    try {
      const res = await fetch(`${apiBaseUrl()}/api/notifications?page=${pageNum}&limit=10`, {
        credentials: 'include',
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Failed to fetch (${res.status})`);
      }
      const data = await res.json();
      if (append) {
        setNotifications(prev => [...prev, ...data.notifications]);
      } else {
        setNotifications(data.notifications);
      }
      setHasMore(data.page < data.total_pages);
    } catch (err) {
      console.error('Failed to fetch notifications:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchUnreadCount = async () => {
    try {
      const res = await fetch(`${apiBaseUrl()}/api/notifications/unread-count`, {
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        setUnreadCount(data.count || 0);
        onCountChange?.(data.count || 0);
      } else {
        const errData = await res.json().catch(() => ({}));
        console.error('Failed to fetch unread count:', errData.error || `HTTP ${res.status}`);
      }
    } catch (err) {
      console.error('Failed to fetch unread count:', err);
    }
  };

const markAsRead = async (notificationId: number | string) => {
    try {
      const res = await fetch(`${apiBaseUrl()}/api/notifications/${notificationId}/read`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1' },
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Failed to mark as read (${res.status})`);
      }
      const data = await res.json();
      setNotifications(prev => prev.map(n =>
        n.id === notificationId ? { ...n, is_read: true, read_at: data.notification.read_at } : n
      ));
      setUnreadCount(prev => Math.max(0, prev - 1));
      onCountChange?.(Math.max(0, unreadCount - 1));
    } catch (err) {
      console.error('Failed to mark as read:', err);
    }
  };

  const markAllAsRead = async () => {
    try {
      const res = await fetch(`${apiBaseUrl()}/api/notifications/read-all`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1' },
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Failed to mark all as read (${res.status})`);
      }
      const data = await res.json();
      setNotifications(prev => prev.map(n => ({ ...n, is_read: true, read_at: new Date().toISOString() })));
      setUnreadCount(0);
      onCountChange?.(0);
    } catch (err) {
      console.error('Failed to mark all as read:', err);
    }
  };

  useEffect(() => {
    fetchNotifications(1, false);
    fetchUnreadCount();
  }, []);

  useEffect(() => {
    if (isOpen) {
      fetchNotifications(1, false);
    }
  }, [isOpen]);

  const handleLoadMore = () => {
    if (!loading && hasMore) {
      const nextPage = notifications.length > 0 ? Math.floor(notifications.length / 10) + 1 : 1;
      fetchNotifications(nextPage, true);
    }
  };

  const formatTime = (isoString: string) => {
    const date = new Date(isoString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };

  const getTypeIcon = (type: NotificationType) => {
    switch (type) {
      case 'COMPLAINT_SUBMITTED':
        return <AlertCircle size={16} className="text-blue-600" />;
      case 'COMPLAINT_VERIFIED':
        return <CheckCircle size={16} className="text-green-600" />;
      case 'COMPLAINT_REJECTED':
        return <AlertCircle size={16} className="text-red-600" />;
      case 'DEPARTMENT_ASSIGNED':
        return <Clock size={16} className="text-amber-600" />;
      case 'PRIORITY_CHANGED':
        return <Clock size={16} className="text-purple-600" />;
      case 'STATUS_CHANGED':
        return <Clock size={16} className="text-blue-600" />;
      case 'IN_PROGRESS':
        return <Clock size={16} className="text-indigo-600" />;
      case 'COMPLAINT_RESOLVED':
        return <CheckCircle size={16} className="text-green-600" />;
      case 'ADMIN_REMARK':
        return <AlertCircle size={16} className="text-gray-600" />;
      case 'FEEDBACK_SUBMITTED':
        return <Star size={16} className="text-amber-600" />;
      default:
        return <AlertCircle size={16} className="text-gray-600" />;
    }
  };

  if (!isOpen) return null;

  return (
    <div
      style={{
        position: 'absolute',
        top: '100%',
        right: 0,
        marginTop: 8,
        width: 380,
        maxHeight: 480,
        background: 'white',
        borderRadius: 12,
        boxShadow: '0 10px 40px rgba(0,0,0,0.15)',
        border: '1px solid #e2e8f0',
        zIndex: 1001,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '14px 16px',
        borderBottom: '1px solid #e2e8f0',
        background: '#f8fafc',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: '0.9rem', fontWeight: 700, color: '#1e293b' }}>
            {t('notifications.title', 'Notifications')}
          </span>
          {unreadCount > 0 && (
            <span style={{
              background: '#ef4444',
              color: 'white',
              fontSize: '0.65rem',
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 10,
              minWidth: 18,
              textAlign: 'center',
            }}>
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </div>
      </div>

      {/* List */}
      <div style={{ flex: 1, overflow: 'auto', padding: 8 }}>
        {notifications.length === 0 ? (
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '40px 20px',
            textAlign: 'center',
            color: '#94a3b8',
          }}>
            <svg width={48} height={48} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} style={{ marginBottom: 12, opacity: 0.5 }}>
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            <p style={{ fontSize: '0.9rem', fontWeight: 500, marginBottom: 4 }}>
              {t('notifications.empty', 'No new notifications')}
            </p>
            <p style={{ fontSize: '0.75rem', opacity: 0.7 }}>
              {t('notifications.emptyDesc', 'You\'re all caught up!')}
            </p>
          </div>
        ) : (
          <>
            {notifications.map((n, idx) => (
              <div
                key={`${n.id}-${idx}`}
                style={{
                  display: 'flex',
                  gap: 12,
                  padding: '12px 4px',
                  borderBottom: idx < notifications.length - 1 ? '1px solid #f1f5f9' : 'none',
                  cursor: 'pointer',
                  borderRadius: 8,
                  transition: 'background 0.15s',
                  background: n.is_read ? 'transparent' : '#f0f9ff',
                }}
                onClick={() => {
                  if (!n.is_read) {
                    markAsRead(n.id);
                  }
                  if (n.report_id) {
                    window.location.href = `/complaints?id=${n.report_id}`;
                  }
                }}
              >
                <div style={{ marginTop: 2 }}>{getTypeIcon(n.notification_type)}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <span style={{
                      fontSize: '0.8rem',
                      fontWeight: n.is_read ? 500 : 700,
                      color: '#1e293b',
                    }}>
                      {n.title}
                    </span>
                    {!n.is_read && (
                      <span style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: '#3b82f6',
                        flexShrink: 0,
                      }} />
                    )}
                  </div>
                  <p style={{
                    fontSize: '0.78rem',
                    color: '#64748b',
                    lineHeight: 1.4,
                    margin: 0,
                    whiteSpace: 'pre-wrap',
                  }}>
                    {n.message}
                  </p>
                  <div style={{ marginTop: 6 }}>
                    <span style={{
                      fontSize: '0.65rem',
                      color: '#94a3b8',
                    }}>
                      {new Date(n.created_at).toLocaleDateString(undefined, { 
                        month: 'short', 
                        day: 'numeric', 
                        hour: '2-digit', 
                        minute: '2-digit' 
                      })}
                    </span>
                  </div>
                </div>
              </div>
            ))}
            {hasMore && (
              <button
                onClick={() => {
                  const nextPage = Math.floor(notifications.length / 10) + 1;
                  fetchNotifications(nextPage, true);
                }}
                disabled={loading}
                style={{
                  width: '100%',
                  padding: '10px',
                  marginTop: 8,
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  background: 'white',
                  color: '#3b82f6',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  cursor: loading ? 'not-allowed' : 'pointer',
                  opacity: loading ? 0.6 : 1,
                }}
              >
                {loading ? 'Loading...' : 'Load more'}
              </button>
            )}
          </>
        )}
      </div>

      {/* Footer */}
      <div style={{
        borderTop: '1px solid #e2e8f0',
        padding: '10px 16px',
        background: '#f8fafc',
      }}>
        {unreadCount > 0 && (
          <>
            <button
              onClick={markAllAsRead}
              disabled={loading}
              style={{
                width: '100%',
                padding: '8px 12px',
                borderRadius: 8,
                background: '#6b7280',
                color: 'white',
                border: 'none',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: loading ? 'not-allowed' : 'pointer',
                opacity: loading ? 0.6 : 1,
                transition: 'background 0.2s',
              }}
              onMouseEnter={(e) => { if (!loading) e.currentTarget.style.background = '#4b5563'; }}
              onMouseLeave={(e) => { if (!loading) e.currentTarget.style.background = '#6b7280'; }}
            >
              <Check size={14} style={{ marginRight: 6 }} />
              {t('notifications.markAllRead', 'Mark all as read')}
            </button>
            <div style={{ marginTop: 8 }} />
          </>
        )}
        <button
          onClick={() => window.location.href = '/notifications'}
          style={{
            width: '100%',
            padding: '8px 12px',
            borderRadius: 8,
            background: '#3b82f6',
            color: 'white',
            border: 'none',
            fontSize: '0.8rem',
            fontWeight: 600,
            cursor: 'pointer',
            transition: 'background 0.2s',
            marginTop: unreadCount > 0 ? 8 : 0,
          }}
          onMouseEnter={(e) => e.currentTarget.style.background = '#2563eb'}
          onMouseLeave={(e) => e.currentTarget.style.background = '#3b82f6'}
        >
          {t('notifications.viewAll', 'View all notifications')}
        </button>
      </div>
    </div>
  );
}