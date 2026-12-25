'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import Navbar from '@/components/Navbar';
import { apiErrorCode, apiErrorData, changePassword, getCurrentUser, updateArea, type SessionUser } from '@/lib/api';

const card = { padding: 24, marginBottom: 20 } as const;
const heading = { fontSize: '1.05rem', fontWeight: 800, color: '#0f172a', margin: '0 0 14px' } as const;
const label = { display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#374151', margin: '10px 0 4px' } as const;
const field = { width: '100%', boxSizing: 'border-box', padding: '10px 14px', border: '1.5px solid #e2e8f0', borderRadius: 10, fontSize: '0.9rem' } as const;

export default function ProfilePage() {
  const router = useRouter();
  const { t } = useTranslation();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [failed, setFailed] = useState(false);
  const [areaType, setAreaType] = useState<'' | 'ward' | 'sector'>('');
  const [areaNumber, setAreaNumber] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState<'' | 'area' | 'password'>('');

  const load = useCallback(() => {
    setFailed(false);
    getCurrentUser()
      .then((found) => {
        if (!found) { router.replace('/login'); return; }
        setUser(found);
        setAreaType(found.area_type || '');
        // A number saved without a type predates the choice; it is shown so the person can confirm it.
        setAreaNumber(found.ward_number ? String(found.ward_number) : '');
      })
      .catch(() => setFailed(true));
  }, [router]);

  useEffect(() => { load(); }, [load]);

  const saveArea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!areaType) { toast.error(t('area.errors.AREA_TYPE_REQUIRED')); return; }
    // Only the shape is checked here. The server holds the upper limit and names it if exceeded.
    if (!/^\d+$/.test(areaNumber) || Number(areaNumber) < 1) { toast.error(t('area.errors.AREA_NUMBER_REQUIRED')); return; }
    setBusy('area');
    try {
      const { data } = await updateArea(areaType, Number(areaNumber));
      setUser(data.user);
      toast.success(t('profile.area_saved'));
    } catch (err) {
      const code = apiErrorCode(err);
      if (code === 'AREA_TYPE_REQUIRED' || code === 'AREA_NUMBER_INVALID') {
        const { min, max } = (apiErrorData(err) || {}) as { min?: number; max?: number };
        toast.error(t(`area.errors.${code}`, { min, max }));
      } else {
        toast.error(t('profile.area_failed'));
      }
    } finally { setBusy(''); }
  };

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== repeat) { toast.error(t('profile.errors.PASSWORD_MISMATCH')); return; }
    setBusy('password');
    try {
      await changePassword(current, next);
      setCurrent(''); setNext(''); setRepeat('');
      toast.success(t('profile.password_changed'));
    } catch (err) {
      const code = apiErrorCode(err);
      toast.error(t(`profile.errors.${code}`, { defaultValue: t('profile.errors.failed') }));
    } finally { setBusy(''); }
  };

  const details = user && [
    [t('signin.full_name'), user.full_name],
    [t('signin.email'), user.email],
    [t('signin.phone'), user.phone],
  ];

  return (
    <>
      <Navbar />
      <main className="page-container" style={{ paddingTop: 24, paddingBottom: 64, maxWidth: 640 }}>
        <h1 style={{ fontSize: '1.6rem', fontWeight: 900, color: '#0f172a', marginBottom: 20 }}>{t('profile.title')}</h1>
        {failed ? (
          <div role="alert" className="civic-card" style={card}>
            <p>{t('common.error')}</p>
            <button type="button" className="btn-secondary" onClick={load}>{t('common.retry')}</button>
          </div>
        ) : !user ? (
          <p role="status">{t('common.loading')}</p>
        ) : (
          <>
            <section className="civic-card" style={card}>
              <h2 style={heading}>{t('profile.details')}</h2>
              <dl id="profile-details" style={{ margin: 0 }}>
                {details!.map(([name, value]) => (
                  <div key={name}>
                    <dt style={label}>{name}</dt>
                    <dd style={{ margin: 0, color: '#0f172a', overflowWrap: 'anywhere' }}>{value}</dd>
                  </div>
                ))}
              </dl>
            </section>

            {user.role === 'citizen' && (
              <form id="area-form" noValidate onSubmit={saveArea} className="civic-card" style={card}>
                <h2 style={heading}>{t('area.label')}</h2>
                <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
                  <legend className="sr-only" style={{ position: 'absolute', left: -9999 }}>{t('area.label')}</legend>
                  <div style={{ display: 'flex', gap: 18 }}>
                    {(['ward', 'sector'] as const).map((kind) => (
                      <label key={kind} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                        <input type="radio" name="area_type" value={kind} checked={areaType === kind} onChange={() => setAreaType(kind)} />
                        {t(`area.${kind}`)}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label htmlFor="profile-area-number" style={label}>{t(areaType ? `area.${areaType}_number_label` : 'area.number_label')}</label>
                <input id="profile-area-number" type="text" inputMode="numeric" value={areaNumber}
                  onChange={(e) => setAreaNumber(e.target.value.replace(/\D/g, ''))} aria-describedby="profile-area-help" style={field} />
                <p id="profile-area-help" style={{ fontSize: '0.78rem', color: '#64748b' }}>{t('area.help')}</p>
                <button type="submit" className="btn-primary" disabled={busy !== ''}>{t('common.save')}</button>
              </form>
            )}

            <form id="password-form" onSubmit={savePassword} className="civic-card" style={card}>
              <h2 style={heading}>{t('profile.change_password')}</h2>
              <label htmlFor="current-password" style={label}>{t('profile.current_password')}</label>
              <input id="current-password" type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} style={field} />
              <label htmlFor="new-password" style={label}>{t('profile.new_password')}</label>
              <input id="new-password" type="password" required autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} style={field} />
              <label htmlFor="repeat-password" style={label}>{t('profile.repeat_password')}</label>
              <input id="repeat-password" type="password" required autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} style={field} />
              <p style={{ fontSize: '0.78rem', color: '#64748b' }}>{t('profile.password_help')}</p>
              <button type="submit" className="btn-primary" disabled={busy !== ''}>{t('profile.change_password')}</button>
            </form>
          </>
        )}
      </main>
    </>
  );
}
