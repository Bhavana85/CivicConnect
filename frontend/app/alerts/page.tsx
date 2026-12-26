'use client';

import { useState, useEffect } from 'react';
import Navbar from '@/components/Navbar';
import SampleDataNotice from '@/components/SampleDataNotice';
import { useTranslation } from 'react-i18next';
import { getAlerts } from '@/lib/api';
import { Bell, Loader, CheckCircle, Clock, Construction, CloudRain, PartyPopper, AlertTriangle, Megaphone } from 'lucide-react';

const ALERT_ICONS: Record<string, React.ReactNode> = {
  road_closure: <Construction size={24} />, weather: <CloudRain size={24} />, event: <PartyPopper size={24} />, emergency: <AlertTriangle size={24} />,
};

const SEVERITY_STYLES: Record<string, { border: string; bg: string; badge: string; badgeText: string }> = {
  info:     { border: '#3b82f6', bg: 'linear-gradient(135deg, #eff6ff, #dbeafe)', badge: '#dbeafe', badgeText: '#1e40af' },
  warning:  { border: '#f59e0b', bg: 'linear-gradient(135deg, #fffbeb, #fef3c7)', badge: '#fef3c7', badgeText: '#92400e' },
  critical: { border: '#ef4444', bg: 'linear-gradient(135deg, #fff1f2, #fee2e2)', badge: '#fee2e2', badgeText: '#991b1b' },
};

export default function AlertsPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'kn' ? 'kn' : 'en';
  const [alerts, setAlerts] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const loadAlerts = async () => {
      try {
        const res = await getAlerts();
        const data = res.data.alerts;
        setAlerts((data || []).map((a: any) => ({
          ...a,
          icon: ALERT_ICONS[a.alert_type] || <Megaphone size={24} />,
        })));
      } catch {
        // Never show "no alerts" when the real answer is "could not load".
        setAlerts([]);
        setLoadError(true);
      } finally {
        setIsLoading(false);
      }
    };
    loadAlerts();
  }, [reloadKey]);

  const retryAlerts = () => {
    setIsLoading(true);
    setLoadError(false);
    setReloadKey((k) => k + 1);
  };

  return (
    <>
      <Navbar />
      <div className="page-container" style={{ paddingTop: 24, paddingBottom: 48 }}>
        <div className="page-header animate-fade-in-up">
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Bell size={28} /> {t('alerts.title')}
          </h1>
          <p className="page-subtitle">{t('alerts.subtitle')}</p>
        </div>

        {!isLoading && !loadError && alerts.length > 0 && <SampleDataNotice texts={alerts.flatMap((a) => [a.title_en, a.title_kn])} />}

        {isLoading ? (
          <div role="status" style={{ textAlign: 'center', padding: 60, color: '#94a3b8', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Loader size={16} className="animate-spin" /> {t('common.loading')}
          </div>
        ) : loadError ? (
          <div role="alert" className="civic-card" style={{ padding: 48, textAlign: 'center', color: '#b91c1c' }}>
            <div style={{ fontSize: '1rem', fontWeight: 500, marginBottom: 12 }}>{t('alerts.error')}</div>
            <button type="button" className="btn-secondary" onClick={retryAlerts}>{t('common.retry')}</button>
          </div>
        ) : alerts.length === 0 ? (
          <div className="civic-card" style={{ padding: 48, textAlign: 'center', color: 'var(--text-muted)' }}>
            <div className="animate-float-slow" style={{ fontSize: '2.5rem', marginBottom: 16, display: 'flex', justifyContent: 'center' }}>
              <CheckCircle size={48} color="#10b981" />
            </div>
            <div style={{ fontSize: '1rem', fontWeight: 500 }}>{t('alerts.noAlerts')}</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {alerts.map((alert, i) => {
              const s = SEVERITY_STYLES[alert.severity] || SEVERITY_STYLES.info;
              const expiresStr = alert.expires_at
                ? (typeof alert.expires_at === 'string' && alert.expires_at.includes('T')
                    ? new Date(alert.expires_at).toLocaleDateString(i18n.language === 'kn' ? 'kn-IN' : 'en-IN')
                    : alert.expires_at)
                : null;
              return (
                <div
                  key={alert.id}
                  className="animate-fade-in-up"
                  style={{
                    background: s.bg,
                    border: `1.5px solid ${s.border}`,
                    borderLeft: `5px solid ${s.border}`,
                    borderRadius: 12,
                    padding: '20px 24px',
                    animationDelay: `${i * 100}ms`,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, marginBottom: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <span style={{ color: s.border, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{alert.icon}</span>
                      <div>
                        <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#0f172a' }}>
                          {lang === 'kn' ? (alert.title_kn || alert.title_en) : alert.title_en}
                        </h3>
                        <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                          <span className="badge" style={{ background: s.badge, color: s.badgeText }}>
                            {t(`alerts.severity.${alert.severity}`)}
                          </span>
                          <span className="badge badge-pending">
                            {t(`alerts.type.${alert.alert_type}`)}
                          </span>
                          {alert.ward_numbers && (
                            <span className="badge" style={{ background: '#f1f5f9', color: '#475569' }}>
                              {t('alerts.wards')}: {Array.isArray(alert.ward_numbers) ? alert.ward_numbers.join(', ') : alert.ward_numbers}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    {expiresStr && (
                      <div style={{ fontSize: '0.78rem', color: '#64748b', whiteSpace: 'nowrap', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 4 }}>
                        <Clock size={12} /> {t('alerts.expires')}: {expiresStr}
                      </div>
                    )}
                  </div>
                  <p style={{ fontSize: '0.9rem', color: '#374151', lineHeight: 1.7, marginLeft: 52 }}>
                    {lang === 'kn' ? (alert.body_kn || alert.body_en) : alert.body_en}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
