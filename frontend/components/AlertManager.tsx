'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { getAlerts, createAlert, deleteAlert, Alert } from '@/lib/api';
import { TEXT_LIMITS, textLength, isTooLong, TextLimitKey } from '@/lib/limits';
import toast from 'react-hot-toast';

const TYPES = ['road_closure', 'weather', 'event', 'emergency'];
const SEVERITIES = ['info', 'warning', 'critical'];
const EMPTY = { alert_type: 'event', severity: 'info', title_en: '', title_kn: '', body_en: '', body_kn: '', wards: '', expires: '' };
const TEXTS: [keyof typeof EMPTY, TextLimitKey][] = [
  ['title_en', 'alert_title'], ['title_kn', 'alert_title'], ['body_en', 'alert_body'], ['body_kn', 'alert_body'],
];

/** Officers publish and delete alerts. The server checks every value again. */
export default function AlertManager() {
  const { t, i18n } = useTranslation();
  const [form, setForm] = useState(EMPTY);
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    getAlerts()
      .then(({ data }) => { setAlerts(data.alerts); setFailed(false); })
      .catch(() => { setAlerts(null); setFailed(true); });
  }, []);
  useEffect(() => { load(); }, [load]);

  const change = (name: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm({ ...form, [name]: e.target.value });

  const publish = async (event: React.FormEvent) => {
    event.preventDefault();
    if (TEXTS.some(([name]) => !form[name].trim())) return setError(t('alerts.manage.need_both'));
    if (TEXTS.some(([name, limit]) => isTooLong(form[name], limit))) return setError(t('alerts.manage.too_long'));
    const wards = form.wards.split(',').map((w) => w.trim()).filter(Boolean);
    if (wards.some((w) => !/^\d{1,3}$/.test(w) || Number(w) < 1)) return setError(t('alerts.manage.bad_wards'));
    const expires = form.expires ? new Date(form.expires) : null;
    if (expires && expires.getTime() <= Date.now()) return setError(t('alerts.manage.bad_expiry'));
    setError('');
    setSaving(true);
    try {
      await createAlert({
        alert_type: form.alert_type, severity: form.severity,
        title_en: form.title_en, title_kn: form.title_kn, body_en: form.body_en, body_kn: form.body_kn,
        ward_numbers: wards.length ? wards.map(Number) : null,
        expires_at: expires ? expires.toISOString() : null,
      });
      setForm(EMPTY);
      toast.success(t('alerts.manage.published'));
      load();
    } catch {
      setError(t('alerts.manage.publish_failed'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (alert: Alert) => {
    const title = i18n.language === 'kn' ? alert.title_kn || alert.title_en : alert.title_en;
    if (!window.confirm(t('alerts.manage.confirm_delete', { title }))) return;
    try {
      await deleteAlert(alert.id);
      toast.success(t('alerts.manage.deleted'));
    } catch {
      toast.error(t('alerts.manage.delete_failed'));
    }
    load();
  };

  const field = (name: keyof typeof EMPTY, limit: TextLimitKey, multiline = false) => {
    const Tag = multiline ? 'textarea' : 'input';
    return (
      <div>
        <label className="form-label" htmlFor={`alert-${name}`}>{t(`alerts.manage.${name}`)}</label>
        <Tag id={`alert-${name}`} className="form-input" value={form[name]} onChange={change(name)} />
        <div style={{ fontSize: '0.7rem', color: isTooLong(form[name], limit) ? '#b91c1c' : '#64748b' }}>
          {textLength(form[name])}/{TEXT_LIMITS[limit]}
        </div>
      </div>
    );
  };
  const grid = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', marginBottom: 12 };

  return (
    <section id="alert-manager" className="civic-card" style={{ padding: 24, marginBottom: 40 }}>
      <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: 16 }}>{t('alerts.manage.title')}</h2>
      <form onSubmit={publish} noValidate>
        {error && <p role="alert" style={{ color: '#b91c1c', fontSize: '0.85rem' }}>{error}</p>}
        <div style={grid}>
          <div>
            <label className="form-label" htmlFor="alert-alert_type">{t('alerts.manage.type')}</label>
            <select id="alert-alert_type" className="form-input" value={form.alert_type} onChange={change('alert_type')}>
              {TYPES.map((type) => <option key={type} value={type}>{t(`alerts.type.${type}`)}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label" htmlFor="alert-severity">{t('alerts.manage.severity')}</label>
            <select id="alert-severity" className="form-input" value={form.severity} onChange={change('severity')}>
              {SEVERITIES.map((s) => <option key={s} value={s}>{t(`alerts.severity.${s}`)}</option>)}
            </select>
          </div>
        </div>
        <div style={grid}>{field('title_en', 'alert_title')}{field('title_kn', 'alert_title')}</div>
        <div style={grid}>{field('body_en', 'alert_body', true)}{field('body_kn', 'alert_body', true)}</div>
        <div style={grid}>
          <div>
            <label className="form-label" htmlFor="alert-wards">{t('alerts.manage.wards')}</label>
            <input id="alert-wards" className="form-input" value={form.wards} onChange={change('wards')} inputMode="numeric" />
          </div>
          <div>
            <label className="form-label" htmlFor="alert-expires">{t('alerts.manage.expires')}</label>
            <input id="alert-expires" type="datetime-local" className="form-input" value={form.expires} onChange={change('expires')} />
          </div>
        </div>
        <button type="submit" id="alert-publish" className="btn-primary" disabled={saving}>
          {saving ? t('common.loading') : t('alerts.manage.publish')}
        </button>
      </form>

      <h3 style={{ fontSize: '1rem', fontWeight: 700, margin: '24px 0 8px' }}>{t('alerts.manage.current')}</h3>
      {failed ? <p role="alert" style={{ color: '#b91c1c' }}>{t('alerts.error')}</p>
        : !alerts ? <p role="status">{t('common.loading')}</p>
        : alerts.length === 0 ? <p style={{ color: '#64748b' }}>{t('alerts.noAlerts')}</p>
        : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {alerts.map((alert) => (
              <li key={alert.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, borderTop: '1px solid #f1f5f9', padding: '10px 0' }}>
                <span>
                  <strong>{i18n.language === 'kn' ? alert.title_kn || alert.title_en : alert.title_en}</strong>
                  <span style={{ color: '#64748b', fontSize: '0.8rem' }}> · {t(`alerts.severity.${alert.severity}`)} · {t(`alerts.type.${alert.alert_type}`)}</span>
                </span>
                <button type="button" className="btn-secondary alert-delete" onClick={() => remove(alert)}>{t('alerts.manage.delete')}</button>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
