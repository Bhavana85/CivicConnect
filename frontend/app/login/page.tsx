'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { Building, User, Loader2, LogIn, UserPlus, Eye, EyeOff, Landmark } from 'lucide-react';
import { login, register, getCurrentUser } from '@/lib/api';
import toast from 'react-hot-toast';

type Role = 'citizen' | 'government';
type Screen = 'login' | 'signup';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// New accounts only. The server checks this too, and decides who may sign in.
const GMAIL_PATTERN = /^[^\s@]+@gmail\.com$/i;

const ROLES = {
  citizen:    { icon: <User     size={16} />, accent: '#2563eb', idPlaceholder: 'you@example.com' },
  government: { icon: <Building size={16} />, accent: '#0891b2', idPlaceholder: 'officer@example.com' },
} as const;

export default function LoginPage() {
  const router = useRouter();
  const { t } = useTranslation();

  const [screen,     setScreen]     = useState<Screen>('login');
  const [role,       setRole]       = useState<Role>('citizen');
  const [identifier, setIdentifier] = useState('');
  const [password,   setPassword]   = useState('');
  const [fullName,   setFullName]   = useState('');
  const [phone,      setPhone]      = useState('');
  const [areaType,   setAreaType]   = useState<'' | 'ward' | 'sector'>('');
  const [areaNumber, setAreaNumber] = useState('');
  const [showPass,   setShowPass]   = useState(false);
  const [loading,    setLoading]    = useState(false);
  // The server refused the address at sign-in.
  const [refused,    setRefused]    = useState(false);

  // Already logged in → go home
  useEffect(() => {
    getCurrentUser().then(user => { if (user) router.replace('/'); }).catch(() => {});
  }, [router]);

  const reset = () => { setRefused(false); setIdentifier(''); setPassword(''); setFullName(''); setPhone(''); setAreaType(''); setAreaNumber(''); };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedIdentifier = identifier.trim();
    if (!EMAIL_PATTERN.test(trimmedIdentifier)) {
      toast.error(t('signin.errors.email'));
      return;
    }

    setLoading(true);
    try {
      const res = await login({ identifier: trimmedIdentifier, password, roleType: role });
      document.documentElement.setAttribute('data-theme', res.data.user.role);
      toast.success(t('signin.welcome', { name: res.data.user.full_name || t('signin.roles.' + role) }));
      router.replace('/');
    } catch (err: any) {
      const status = err.response?.status;
      if (err.response?.data?.code === 'EMAIL_DOMAIN') {
        setRefused(true);
        toast.error(t('signin.errors.gmail'));
        return;
      }
      toast.error(t(status === 401 ? 'signin.errors.credentials' : status === 403 ? 'signin.errors.deactivated'
        : status === 429 ? 'signin.errors.login_limited' : 'signin.errors.login_failed'));
    } finally { setLoading(false); }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!EMAIL_PATTERN.test(identifier.trim())) {
      toast.error(t('signin.errors.email'));
      return;
    }
    if (!GMAIL_PATTERN.test(identifier.trim())) {
      toast.error(t('signin.errors.gmail'));
      return;
    }

    const passwordPattern = /^(?=.*[A-Za-z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,72}$/;
    if (!passwordPattern.test(password)) {
      toast.error(t('signin.errors.password'));
      return;
    }

    const normalizedPhone = phone.replace(/\D/g, '');
    if (!/^\d{10}$/.test(normalizedPhone)) {
      toast.error(t('signin.errors.phone'));
      return;
    }

    if (!areaType) {
      toast.error(t('area.errors.AREA_TYPE_REQUIRED'));
      return;
    }
    // Only the shape is checked here. The server holds the upper limit and names it if exceeded.
    if (!/^\d+$/.test(areaNumber) || Number(areaNumber) < 1) {
      toast.error(t('area.errors.AREA_NUMBER_REQUIRED'));
      return;
    }

    setLoading(true);
    try {
      const res = await register({
        full_name: fullName, email: identifier.trim(), phone: normalizedPhone, password,
        area_type: areaType, ward_number: Number(areaNumber),
        preferred_lang: localStorage.getItem('civicconnect_lang') === 'kn' ? 'kn' : 'en',
      });
      // Registering does not sign anyone in. The emailed code and the password finish the account.
      toast.success(t('signin.check_email'));
      router.replace(`/verify-email?email=${encodeURIComponent(identifier.trim())}`);
    } catch (err: any) {
      const data = err.response?.data;
      const area = data?.code === 'AREA_TYPE_REQUIRED' || data?.code === 'AREA_NUMBER_INVALID';
      toast.error(area ? t(`area.errors.${data.code}`, { min: data.min, max: data.max })
        : err.response?.status === 429 ? t('signin.errors.signup_limited')
        : data?.code ? t(`verifyEmail.errors.${data.code}`, { defaultValue: t('signin.errors.signup_failed') })
        : t('signin.errors.signup_failed'));
    } finally { setLoading(false); }
  };

  const cfg = ROLES[role];

  /* ── shared input style ── */
  const input = (extra?: React.CSSProperties): React.CSSProperties => ({
    width: '100%', boxSizing: 'border-box', padding: '11px 14px',
    border: '1.5px solid #e2e8f0', borderRadius: 10,
    fontSize: '0.9rem', outline: 'none', background: '#f8fafc',
    transition: 'border-color 0.2s, background 0.2s', ...extra,
  });

  const focus = (accent: string) => (e: React.FocusEvent<HTMLInputElement>) => {
    e.target.style.borderColor = accent; e.target.style.background = 'white';
  };
  const blur = (e: React.FocusEvent<HTMLInputElement>) => {
    e.target.style.borderColor = '#e2e8f0'; e.target.style.background = '#f8fafc';
  };

  return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(135deg, #0f2d5c 0%, #1a4fa0 60%, #1e40af 100%)',
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      padding: '24px 16px',
    }}>

      {/* Brand */}
      <div className="animate-fade-in-up" style={{ textAlign: 'center', marginBottom: 28, color: 'white' }}>
        <div style={{
          width: 60, height: 60, background: 'linear-gradient(135deg,#f59e0b,#fbbf24)',
          borderRadius: 18, display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: '1.8rem', margin: '0 auto 14px', boxShadow: '0 6px 20px rgba(245,158,11,0.45)',
        }}><Landmark size={32} color="#0f172a" /></div>
        <div style={{ fontWeight: 900, fontSize: '1.5rem', letterSpacing: '-0.02em' }}>CivicConnect</div>
        <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: '0.75rem', marginTop: 2 }}>ನಾಗರಿಕ ಸಂಪರ್ಕ</div>
      </div>

      {/* Card */}
      <div className="animate-fade-in-up" style={{
        background: 'white', borderRadius: 24, width: '100%', maxWidth: 440,
        overflow: 'hidden', boxShadow: '0 32px 80px rgba(0,0,0,0.35)',
      }}>

        {/* Screen Tabs: Sign In | Create Account — only for citizens */}
        {role === 'citizen' ? (
          <div style={{ display: 'flex', background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
            {(['login', 'signup'] as Screen[]).map(s => (
              <button key={s} onClick={() => { setScreen(s); reset(); }} style={{
                flex: 1, padding: '14px', border: 'none', cursor: 'pointer',
                fontWeight: 700, fontSize: '0.83rem',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
                color: screen === s ? '#1a4fa0' : '#94a3b8',
                background: screen === s ? 'white' : 'transparent',
                borderBottom: screen === s ? '2.5px solid #1a4fa0' : '2.5px solid transparent',
                transition: 'all 0.2s',
              }}>
                {s === 'login' ? <LogIn size={15} /> : <UserPlus size={15} />}
                {s === 'login' ? t('signin.sign_in') : t('signin.create_account')}
              </button>
            ))}
          </div>
        ) : (
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            padding: '14px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0',
            fontWeight: 700, fontSize: '0.85rem', color: cfg.accent,
          }}>
            <LogIn size={15} />
            {t('signin.sign_in_as', { role: t(`signin.roles.${role}`) })}
          </div>
        )}

        <div style={{ padding: '28px 32px 32px' }}>

          {/* ── SIGN IN ── */}
          {screen === 'login' && (
            <>
              {/* Role selector */}
              <div style={{ display: 'flex', gap: 8, marginBottom: 22 }}>
                {(Object.keys(ROLES) as Array<keyof typeof ROLES>).map(r => (
                  <button key={r} onClick={() => { setRole(r); setRefused(false); setIdentifier(''); if (r !== 'citizen') setScreen('login'); }} style={{
                    flex: 1, padding: '9px 4px', border: `1.5px solid ${role === r ? ROLES[r].accent : '#e2e8f0'}`,
                    borderRadius: 10, cursor: 'pointer', fontWeight: 700, fontSize: '0.72rem',
                    color: role === r ? ROLES[r].accent : '#94a3b8',
                    background: role === r ? `${ROLES[r].accent}12` : 'white',
                    transition: 'all 0.2s', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
                  }}>
                    {ROLES[r].icon}
                    {t(`signin.roles.${r}`)}
                  </button>
                ))}
              </div>

              <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div>
                  <label style={lbl}>{t('signin.email')}</label>
                  <input required type="email" value={identifier}
                    onChange={e => { setIdentifier(e.target.value); setRefused(false); }}
                    placeholder={cfg.idPlaceholder}
                    style={input()} onFocus={focus(cfg.accent)} onBlur={blur} />
                  {refused && <p role="alert" style={hint}>{t('signin.errors.gmail')}</p>}
                </div>
                <div style={{ position: 'relative' }}>
                  <label style={lbl}>{t('signin.password')}</label>
                  <input required type={showPass ? 'text' : 'password'} value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="••••••••"
                    style={input({ paddingRight: 44 })} onFocus={focus(cfg.accent)} onBlur={blur} />
                  <button type="button" onClick={() => setShowPass(!showPass)} style={eyeBtn}>
                    {showPass ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
                {role === 'citizen' && (
                  <Link href="/forgot-password" style={{ fontSize: '0.82rem', color: cfg.accent, fontWeight: 600, alignSelf: 'flex-end', marginTop: -6 }}>
                    {t('forgotPassword.link')}
                  </Link>
                )}
                <button type="submit" disabled={loading} style={{ ...btn, background: cfg.accent, boxShadow: `0 4px 14px ${cfg.accent}40`, marginTop: 4 }}>
                  {loading ? <Loader2 size={18} className="animate-spin" /> : <LogIn size={18} />}
                  {loading ? t('signin.signing_in') : t('signin.sign_in_as', { role: t(`signin.roles.${role}`) })}
                </button>
              </form>
            </>
          )}

          {/* ── SIGN UP (citizens only) ── */}
          {screen === 'signup' && role === 'citizen' && (
            <form onSubmit={handleSignup} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={lbl}>{t('signin.full_name')}</label>
                <input required type="text" value={fullName} onChange={e => setFullName(e.target.value)}
                  placeholder={t('signin.full_name_placeholder')} style={input()} onFocus={focus('#2563eb')} onBlur={blur} />
              </div>
              <div>
                <label style={lbl}>{t('signin.email')}</label>
                <input required type="email" value={identifier} onChange={e => setIdentifier(e.target.value)}
                  placeholder="you@gmail.com" style={input()} onFocus={focus('#2563eb')} onBlur={blur} />
                {identifier.includes('@') && !GMAIL_PATTERN.test(identifier.trim()) && <p style={hint}>{t('signin.errors.gmail')}</p>}
              </div>
              <div>
                <label style={lbl}>{t('signin.phone')}</label>
                <input required type="tel" value={phone} maxLength={10} inputMode="numeric"
                  onChange={e => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="9876543210" style={input()} onFocus={focus('#2563eb')} onBlur={blur} />
              </div>
              <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
                <legend style={lbl}>{t('area.label')}</legend>
                <div style={{ display: 'flex', gap: 18, marginBottom: 8 }}>
                  {(['ward', 'sector'] as const).map(kind => (
                    <label key={kind} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.9rem', cursor: 'pointer' }}>
                      <input type="radio" name="area_type" value={kind} required checked={areaType === kind} onChange={() => setAreaType(kind)} />
                      {t(`area.${kind}`)}
                    </label>
                  ))}
                </div>
                <label htmlFor="area-number" style={lbl}>{t(areaType ? `area.${areaType}_number_label` : 'area.number_label')}</label>
                <input id="area-number" required type="text" inputMode="numeric" value={areaNumber}
                  onChange={e => setAreaNumber(e.target.value.replace(/\D/g, ''))}
                  aria-describedby="area-help" style={input()} onFocus={focus('#2563eb')} onBlur={blur} />
                <p id="area-help" style={{ fontSize: '0.76rem', color: '#64748b', margin: '6px 0 0' }}>{t('area.help')}</p>
              </fieldset>
              <div style={{ position: 'relative' }}>
                <label style={lbl}>{t('signin.password')}</label>
                <input required type={showPass ? 'text' : 'password'} value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder={t('signin.password_placeholder')}
                  style={input({ paddingRight: 44 })} onFocus={focus('#2563eb')} onBlur={blur} />
                <button type="button" onClick={() => setShowPass(!showPass)} style={eyeBtn}>
                  {showPass ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
              <button type="submit" disabled={loading} style={{ ...btn, background: '#2563eb', boxShadow: '0 4px 14px rgba(37,99,235,0.35)', marginTop: 6 }}>
                {loading ? <Loader2 size={18} className="animate-spin" /> : <UserPlus size={18} />}
                {loading ? t('signin.creating') : t('signin.create_account')}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Back to home */}
      <button onClick={() => router.push('/')} style={{
        marginTop: 20, color: 'rgba(255,255,255,0.5)', background: 'none', border: 'none',
        cursor: 'pointer', fontSize: '0.82rem', textDecoration: 'underline',
      }}>← {t('signin.back_home')}</button>
    </div>
  );
}

/* ── Style tokens ── */
const lbl: React.CSSProperties = {
  display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#374151',
  marginBottom: 5, textTransform: 'uppercase', letterSpacing: '0.04em',
};
const hint: React.CSSProperties = { fontSize: '0.76rem', color: '#b91c1c', margin: '6px 0 0' };
const btn: React.CSSProperties = {
  width: '100%', padding: '13px', color: 'white', border: 'none', borderRadius: 12,
  fontSize: '0.9rem', fontWeight: 700, cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, transition: 'all 0.2s',
};
const eyeBtn: React.CSSProperties = {
  position: 'absolute', right: 13, bottom: 12,
  background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 0, display: 'flex',
};
