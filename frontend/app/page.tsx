'use client';

import { useState, useEffect, useRef, useLayoutEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import LanguageSwitcher from '@/components/LanguageSwitcher';
import Navbar from '@/components/Navbar';
import GovernmentDashboard from '@/components/GovernmentDashboard';
import { SHOW_HUB, SHOW_HOME_STATS } from '@/lib/features';
import {
  getCurrentUser,
  VALID_WORKFLOW_STATUSES,
  VALID_PRIORITIES,
  AnalyticsSummary,
} from '@/lib/api';
import {
  MapPin,
  BarChart2,
  MessageSquare,
  Bell,
  Inbox,
  CheckCircle,
  Users,
  Landmark,
  Video,
  Play,
  Pause,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Filter,
  FileText,
} from 'lucide-react';

const FEATURES: { icon: React.ReactNode, title: string, desc: string, href: string, color: string }[] = [
  { icon: <MapPin size={24} />, title: 'Report an Issue',         desc: 'Spot a pothole, broken streetlight, or garbage pileup? Pin it on the map and notify your ward officials instantly.',                       href: '/report',  color: '#ef4444' },
  { icon: <BarChart2 size={24} />, title: 'Budget Transparency',     desc: 'Track how your tax money is being spent. View department-wise allocations, expenditures, and utilization rates in real time.',              href: '/budget',  color: '#1a4fa0' },
  { icon: <MessageSquare size={24} />, title: 'Community Forum',          desc: 'Join ward-level discussions, upvote issues that matter, and collaborate with fellow citizens to drive civic change.',                      href: '/forum',   color: '#10b981' },
  { icon: <Bell size={24} />, title: 'Local Alerts & Advisories', desc: 'Stay informed about road closures, weather warnings, water supply disruptions, and civic events happening in your area.',                href: '/alerts',  color: '#f59e0b' },
  { icon: <Inbox size={24} />, title: 'Citizen Hub',              desc: 'Your one-stop civic dashboard — verify your residency, view your profile, and access all government services in one place.',              href: '/hub',     color: '#8b5cf6' },
];

const STATS: { valueKey: string, label: string, icon: React.ReactNode, value: string }[] = [
  { valueKey: 'home.stats_reports_val', label: 'home.stats_reports', icon: <MapPin size={24} />, value: '12,847' },
  { valueKey: 'home.stats_resolved_val', label: 'home.stats_resolved', icon: <CheckCircle size={24} />, value: '9,204'  },
  { valueKey: 'home.stats_users_val', label: 'home.stats_users', icon: <Users size={24} />, value: '38,500' },
];

export default function Home() {
  const { t } = useTranslation();
  const router = useRouter();
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [userName, setUserName] = useState('');
  const [userRole, setUserRole] = useState('');
  const [isMounted, setIsMounted] = useState(false);

  // GSAP parallax refs
  const parallaxSectionRef = useRef<HTMLDivElement>(null);
  const bgLayerRef = useRef<HTMLDivElement>(null);
  const cardsLayerRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<(HTMLAnchorElement | null)[]>([]);

  useEffect(() => {
    getCurrentUser()
      .then(user => {
        setIsLoggedIn(!!user);
        setUserName(user?.full_name || '');
        setUserRole(user?.role || '');
      })
      .catch(() => {
        setIsLoggedIn(false);
        setUserName('');
        setUserRole('');
      })
      .finally(() => setIsMounted(true));
  }, []);

  // GSAP ScrollTrigger parallax
  useEffect(() => {
    if (!isMounted || !isLoggedIn || userRole === 'admin') return;

    let ctx: any;
    const initGSAP = async () => {
      try {
        const gsapModule = await import('gsap');
        const scrollTriggerModule = await import('gsap/ScrollTrigger');
        const gsap = gsapModule.default || gsapModule.gsap;
        const ScrollTrigger = scrollTriggerModule.default || scrollTriggerModule.ScrollTrigger;
        gsap.registerPlugin(ScrollTrigger);

        if (!parallaxSectionRef.current || !bgLayerRef.current || !cardsLayerRef.current) return;

        ctx = gsap.context(() => {
          // Each card flies in from below with stagger as you scroll
          cardRefs.current.forEach((card, i) => {
            if (!card) return;
            gsap.fromTo(card,
              { y: 180 + (i * 40), opacity: 0, scale: 0.85, rotateX: 8 },
              {
                y: 0, opacity: 1, scale: 1, rotateX: 0,
                duration: 1,
                ease: 'power3.out',
                scrollTrigger: {
                  trigger: card,
                  start: 'top 100%',
                  end: 'top 55%',
                  scrub: 0.5,
                }
              }
            );
          });

        }, parallaxSectionRef);
      } catch (err) {
        console.warn('GSAP not available:', err);
      }
    };

    initGSAP();

    return () => {
      if (ctx) ctx.revert();
    };
  }, [isMounted, isLoggedIn, userRole]);

  // Pre-render landing page during SSR to avoid white flash before hydration
  if (!isMounted) {
    return <LoggedOutLanding router={router} t={t} />;
  }

  // ─── LOGGED OUT: Landing Page ───────────────────────────────────────────────
  if (!isLoggedIn) {
    return (
      <LoggedOutLanding router={router} t={t} />
    );
  }

  // ─── LOGGED IN: Admin Dashboard ─────────────────────────────────────────────
  if (userRole === 'admin' || userRole === 'government') {
    return <GovernmentDashboard />;
  }

  // ─── LOGGED IN: Dashboard ───────────────────────────────────────────────────
  return (
    <>
      <Navbar />
      <main>
        {/* Hero */}
        <section style={{
          position: 'relative',
          color: 'white',
          padding: '72px 0 88px',
          overflow: 'hidden',
          backgroundColor: '#0f172a',
        }}>
          {/* Ambient Video Background for Logged-in Hero */}
          <video
            autoPlay
            loop
            muted
            playsInline
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              opacity: 0.35,
              zIndex: 0,
              pointerEvents: 'none',
            }}
            src="/videos/city_bg_video.mp4"
          />

          {/* Fallback Gradient Overlay */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              background: 'linear-gradient(135deg, rgba(15,45,92,0.85) 0%, rgba(26,79,160,0.72) 60%, rgba(37,99,235,0.75) 100%)',
              zIndex: 1,
              pointerEvents: 'none',
            }}
          />

          <div style={{ position: 'absolute', top: -80, right: -80, width: 420, height: 420, borderRadius: '50%', background: 'rgba(255,255,255,0.04)', zIndex: 2 }} />
          <div style={{ position: 'absolute', bottom: -60, left: -60, width: 320, height: 320, borderRadius: '50%', background: 'rgba(245,158,11,0.07)', zIndex: 2 }} />

          <div className="page-container" style={{ position: 'relative', zIndex: 3, textAlign: 'center' }}>
            <h1 style={{ fontSize: 'clamp(2rem, 4.5vw, 3.2rem)', fontWeight: 900, lineHeight: 1.18, marginBottom: 14, letterSpacing: '-0.03em' }}>
              Welcome back{userName ? ', ' + userName.split(' ')[0] : ''}!
            </h1>
            <p style={{ fontSize: '1rem', color: 'rgba(255,255,255,0.7)', lineHeight: 1.75, marginBottom: 36, maxWidth: 520, margin: '0 auto 36px' }}>
              Your community dashboard is ready. Report issues, track budgets, and engage with your ward.
            </p>
            <div style={{ display: 'flex', gap: 14, justifyContent: 'center', flexWrap: 'wrap' }}>
              {userRole !== 'government' && (
                <Link href="/report" className="btn-accent" style={{ padding: '13px 26px', fontSize: '0.95rem' }}>
                  <MapPin size={18} /> Report an Issue
                </Link>
              )}
              {userRole === 'government' && (
                <Link href="/budget" className="btn-accent" style={{ padding: '13px 26px', fontSize: '0.95rem' }}>
                  <BarChart2 size={18} /> Manage Budget
                </Link>
              )}
              <Link href="/forum" className="btn-secondary" style={{ padding: '13px 26px', fontSize: '0.95rem', borderColor: 'rgba(255,255,255,0.4)', color: 'white' }}>
                <MessageSquare size={18} /> Community Forum
              </Link>
            </div>
          </div>
        </section>

        {/* Stats Bar */}
        {SHOW_HOME_STATS && (
          <section style={{ background: 'white', borderBottom: '1px solid #e2e8f0' }}>
            <div className="page-container">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 0 }}>
                {STATS.map((s, i) => (
                  <div key={s.label} className="animate-fade-in-up" style={{
                    padding: '24px', textAlign: 'center',
                    borderRight: i < 2 ? '1px solid #e2e8f0' : 'none',
                    animationDelay: `${i * 100}ms`,
                  }}>
                    <div className="icon-float" style={{ fontSize: '1.4rem', marginBottom: 4 }}>{s.icon}</div>
                    <div style={{ fontSize: '1.8rem', fontWeight: 900, color: '#1a4fa0' }}>{s.value}</div>
                    <div style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', marginTop: 4 }}>{s.label}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Feature Cards — GSAP ScrollTrigger Parallax */}
        <section
          ref={parallaxSectionRef}
          style={{
            position: 'relative',
            padding: 0,
            background: 'linear-gradient(160deg, #0f172a 0%, #1e3a5f 30%, #1a4fa0 60%, #2563eb 100%)',
            minHeight: '200vh',
          }}
        >
          {/* ── Background Layer — STICKY at viewport center ── */}
          <div
            ref={bgLayerRef}
            style={{
              position: 'sticky',
              top: 0,
              height: '100vh',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
              zIndex: 0,
            }}
          >
            {/* Main "CivicConnect" text */}
            <div style={{
              fontSize: 'clamp(3.5rem, 10vw, 8rem)',
              fontWeight: 900,
              letterSpacing: '-0.04em',
              background: 'linear-gradient(135deg, #f59e0b 0%, #fbbf24 40%, #fcd34d 70%, #fef08a 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              lineHeight: 1,
              userSelect: 'none',
              textAlign: 'center',
              filter: 'drop-shadow(0 4px 20px rgba(245,158,11,0.3))',
            }}>
              CivicConnect
            </div>
            {/* Kannada subtitle */}
            <div style={{
              fontSize: 'clamp(1.8rem, 5vw, 3.5rem)',
              fontWeight: 900,
              letterSpacing: '-0.02em',
              color: 'rgba(255,255,255,0.15)',
              lineHeight: 1,
              userSelect: 'none',
              marginTop: 12,
              textAlign: 'center',
            }}>
              ನಾಗರಿಕ ಸಂಪರ್ಕ
            </div>
            {/* Decorative rings */}
            <div style={{
              position: 'absolute',
              width: 420, height: 420, borderRadius: '50%',
              border: '2px solid rgba(245,158,11,0.08)',
              top: '50%', left: '50%', transform: 'translate(-50%,-50%)',
            }} />
            <div style={{
              position: 'absolute',
              width: 600, height: 600, borderRadius: '50%',
              border: '1.5px solid rgba(255,255,255,0.05)',
              top: '50%', left: '50%', transform: 'translate(-50%,-50%)',
            }} />
            <div style={{
              position: 'absolute',
              width: 800, height: 800, borderRadius: '50%',
              border: '1px solid rgba(255,255,255,0.03)',
              top: '50%', left: '50%', transform: 'translate(-50%,-50%)',
            }} />
            {/* Glowing orbs */}
            <div style={{
              position: 'absolute', top: '20%', left: '15%',
              width: 200, height: 200, borderRadius: '50%',
              background: 'radial-gradient(circle, rgba(245,158,11,0.12) 0%, transparent 70%)',
            }} />
            <div style={{
              position: 'absolute', bottom: '15%', right: '10%',
              width: 280, height: 280, borderRadius: '50%',
              background: 'radial-gradient(circle, rgba(99,102,241,0.1) 0%, transparent 70%)',
            }} />
          </div>

          {/* ── Foreground Layer (cards scroll over the stuck background) ── */}
          <div
            ref={cardsLayerRef}
            style={{
              position: 'relative',
              zIndex: 1,
              marginTop: '-50vh',
              paddingBottom: 120,
            }}
          >
            <div className="page-container">
              <div style={{ textAlign: 'center', marginBottom: 48 }}>
                <h2 style={{ fontSize: '1.75rem', fontWeight: 800, color: 'white', marginBottom: 10 }}>
                  Everything you need to engage with your city
                </h2>
                <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: '0.95rem' }}>{t('home.about_city')}</p>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 24, maxWidth: 640, margin: '0 auto' }}>
                {FEATURES.filter(f => (SHOW_HUB || f.href !== '/hub') && !(userRole === 'government' && f.href === '/report')).map((f, i) => (
                  <Link
                    key={f.href}
                    href={f.href}
                    ref={(el: HTMLAnchorElement | null) => { cardRefs.current[i] = el; }}
                    style={{
                      padding: 28, textDecoration: 'none', color: 'inherit',
                      display: 'block',
                      opacity: 0,
                      background: 'white',
                      borderRadius: 18,
                      border: `2px solid rgba(255,255,255,0.4)`,
                      borderTop: `3px solid ${f.color}`,
                      boxShadow: `0 4px 20px rgba(0,0,0,0.1)`,
                      transition: 'border-color 0.4s ease, box-shadow 0.4s ease, transform 0.35s ease',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.borderColor = f.color;
                      e.currentTarget.style.boxShadow = `0 0 15px ${f.color}40, 0 0 30px ${f.color}20, 0 8px 30px rgba(0,0,0,0.12)`;
                      e.currentTarget.style.transform = 'translateY(-4px)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.borderColor = 'rgba(255,255,255,0.4)';
                      e.currentTarget.style.boxShadow = '0 4px 20px rgba(0,0,0,0.1)';
                      e.currentTarget.style.transform = 'translateY(0)';
                    }}
                  >
                    <div style={{
                      width: 50, height: 50, borderRadius: 14, background: `${f.color}15`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: '1.4rem', marginBottom: 14,
                    }}>{f.icon}</div>
                    <h3 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: 6, color: '#0f172a' }}>{f.title}</h3>
                    <p style={{ fontSize: '0.82rem', color: '#64748b', lineHeight: 1.65 }}>{f.desc}</p>
                    <div style={{ marginTop: 14, fontSize: '0.78rem', fontWeight: 700, color: f.color }}>
                      {t('common.learnMore', 'Learn More')} →
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Footer */}
        <footer style={{ background: 'var(--color-primary-dark)', color: 'rgba(255,255,255,0.6)', padding: '28px 0', textAlign: 'center', fontSize: '0.82rem' }}>
          <div className="page-container">
            <div style={{ color: 'rgba(255,255,255,0.9)', fontWeight: 700, marginBottom: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <Landmark size={14} /> CivicConnect — ನಾಗರಿಕ ಸಂಪರ್ಕ
            </div>
            <div>{t('home.location')} · {new Date().getFullYear()}</div>
          </div>
        </footer>
      </main>
    </>
  );
}

/* ── Logged-out Landing with Alternating Video Background ── */
function LoggedOutLanding({ router, t }: { router: any; t: any }) {
  const [activeVideo, setActiveVideo] = useState(0); // 0 = city, 1 = cleaning
  const [isPlaying, setIsPlaying] = useState(true);
  const cityVideoRef = useRef<HTMLVideoElement>(null);
  const cleaningVideoRef = useRef<HTMLVideoElement>(null);

  // Guarantee muted autoplay across all browsers
  useEffect(() => {
    [cityVideoRef.current, cleaningVideoRef.current].forEach(v => {
      if (v) {
        v.defaultMuted = true;
        v.muted = true;
        v.play().catch(() => {});
      }
    });
  }, []);

  useEffect(() => {
    if (!isPlaying) return;
    const interval = setInterval(() => {
      setActiveVideo(prev => (prev === 0 ? 1 : 0));
    }, 10000); // Switch every 10 seconds
    return () => clearInterval(interval);
  }, [isPlaying]);

  const togglePlay = () => {
    const next = !isPlaying;
    setIsPlaying(next);
    [cityVideoRef.current, cleaningVideoRef.current].forEach(v => {
      if (v) {
        if (next) v.play().catch(() => {});
        else v.pause();
      }
    });
  };

  const selectVideo = (idx: number) => {
    setActiveVideo(idx);
    const target = idx === 0 ? cityVideoRef.current : cleaningVideoRef.current;
    if (target && isPlaying) {
      target.play().catch(() => {});
    }
  };

  const videoStyle = (isActive: boolean): React.CSSProperties => ({
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    opacity: isActive ? 1 : 0,
    transition: 'opacity 1.5s ease-in-out',
    pointerEvents: 'none',
    zIndex: 0,
  });

  return (
    <div style={{
      minHeight: '100vh', position: 'relative', color: 'white',
      display: 'flex', flexDirection: 'column', overflow: 'hidden',
    }}>
      {/* ── Background Videos ── */}
      <video
        ref={cityVideoRef}
        key="city"
        autoPlay
        loop
        muted
        playsInline
        style={videoStyle(activeVideo === 0)}
        src="/videos/city_bg_video.mp4"
      />
      <video
        ref={cleaningVideoRef}
        key="cleaning"
        autoPlay
        loop
        muted
        playsInline
        style={videoStyle(activeVideo === 1)}
        src="/videos/cleaning_bg_video.mp4"
      />

      {/* Dark overlay for readability */}
      <div style={{
        position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
        background: 'linear-gradient(135deg, rgba(15,45,92,0.82) 0%, rgba(26,79,160,0.75) 60%, rgba(30,64,175,0.8) 100%)',
        zIndex: 1,
      }} />

      {/* Video Switcher Controls in Bottom-Right Corner */}
      <div
        style={{
          position: 'absolute',
          bottom: 20,
          right: 20,
          zIndex: 20,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          background: 'rgba(15, 23, 42, 0.75)',
          backdropFilter: 'blur(12px)',
          border: '1px solid rgba(255, 255, 255, 0.25)',
          borderRadius: 30,
          padding: '4px 10px',
          fontSize: '0.72rem',
          color: 'white',
          boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#fbbf24', fontWeight: 800 }}>
          <Video size={13} /> Video:
        </span>
        <button
          onClick={() => selectVideo(0)}
          style={{
            background: activeVideo === 0 ? '#2563eb' : 'transparent',
            border: 'none',
            color: 'white',
            borderRadius: 12,
            padding: '3px 8px',
            fontSize: '0.7rem',
            fontWeight: activeVideo === 0 ? 800 : 500,
            cursor: 'pointer',
            transition: 'all 0.2s',
          }}
        >
          City
        </button>
        <button
          onClick={() => selectVideo(1)}
          style={{
            background: activeVideo === 1 ? '#2563eb' : 'transparent',
            border: 'none',
            color: 'white',
            borderRadius: 12,
            padding: '3px 8px',
            fontSize: '0.7rem',
            fontWeight: activeVideo === 1 ? 800 : 500,
            cursor: 'pointer',
            transition: 'all 0.2s',
          }}
        >
          Drive
        </button>
        <button
          onClick={togglePlay}
          title={isPlaying ? 'Pause Background Video' : 'Play Background Video'}
          style={{
            background: 'rgba(255,255,255,0.2)',
            border: 'none',
            color: 'white',
            borderRadius: '50%',
            width: 20,
            height: 20,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            marginLeft: 2,
          }}
        >
          {isPlaying ? <Pause size={9} /> : <Play size={9} />}
        </button>
      </div>

      {/* Top Bar */}
      <header style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '20px 40px', position: 'relative', zIndex: 10,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="animate-float-slow" style={{
            width: 42, height: 42, background: 'linear-gradient(135deg,#f59e0b,#fbbf24)',
            borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '1.3rem', boxShadow: '0 4px 16px rgba(245,158,11,0.4)',
          }}>
            <Landmark size={24} color="#0f172a" />
          </div>
          <div>
            <div style={{ fontWeight: 900, fontSize: '1.05rem', letterSpacing: '-0.02em' }}>CivicConnect</div>
            <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: '0.65rem' }}>ನಾಗರಿಕ ಸಂಪರ್ಕ</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <LanguageSwitcher />
          <button
            onClick={() => router.push('/login')}
            style={{
              padding: '9px 22px', background: 'rgba(255,255,255,0.15)',
              border: '1.5px solid rgba(255,255,255,0.35)', borderRadius: 10,
              color: 'white', fontWeight: 700, fontSize: '0.87rem', cursor: 'pointer',
              backdropFilter: 'blur(8px)', transition: 'all 0.2s', letterSpacing: '0.01em',
            }}
            onMouseEnter={e => {
              (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,0.25)';
              (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(255,255,255,0.6)';
            }}
            onMouseLeave={e => {
              (e.currentTarget as HTMLButtonElement).style.background = 'rgba(255,255,255,0.15)';
              (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(255,255,255,0.35)';
            }}
          >
            Sign In / Register
          </button>
        </div>
      </header>

      {/* Hero Content */}
      <main style={{
        flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '40px 40px 80px', position: 'relative', zIndex: 2,
      }}>
        <div style={{ textAlign: 'center', maxWidth: 780, position: 'relative', zIndex: 1 }}>
          <div style={{
            display: 'inline-block', background: 'rgba(245,158,11,0.2)',
            border: '1px solid rgba(245,158,11,0.4)', borderRadius: 20,
            padding: '5px 18px', fontSize: '0.75rem', fontWeight: 700,
            color: '#fbbf24', marginBottom: 28, letterSpacing: '0.08em', textTransform: 'uppercase',
          }}>
            🇮🇳 {t('home.location')}
          </div>

          <h1 style={{
            fontSize: 'clamp(2.4rem, 5.5vw, 4rem)',
            fontWeight: 900, lineHeight: 1.15,
            marginBottom: 22, letterSpacing: '-0.03em',
            textShadow: '0 2px 20px rgba(0,0,0,0.3)',
          }}>
            {t('home.hero_title')}
          </h1>

          <p style={{
            fontSize: 'clamp(0.95rem, 1.8vw, 1.15rem)',
            color: 'rgba(255,255,255,0.8)', lineHeight: 1.8,
            maxWidth: 580, margin: '0 auto 48px',
            textShadow: '0 1px 8px rgba(0,0,0,0.2)',
          }}>
            {t('home.hero_subtitle')}
          </p>

          {/* Stats */}
          {SHOW_HOME_STATS && (
            <div style={{ display: 'flex', gap: 16, justifyContent: 'center', flexWrap: 'wrap', marginBottom: 48 }}>
              {STATS.map(s => (
                <div key={s.label} className="hover-float" style={{
                  background: 'rgba(255,255,255,0.12)', backdropFilter: 'blur(16px)',
                  borderRadius: 14, padding: '16px 24px',
                  border: '1px solid rgba(255,255,255,0.18)', textAlign: 'center', minWidth: 120,
                }}>
                  <div style={{ fontSize: '1.3rem', marginBottom: 4 }}>{s.icon}</div>
                  <div style={{ fontWeight: 900, fontSize: '1.5rem', lineHeight: 1 }}>{s.value}</div>
                  <div style={{ fontSize: '0.7rem', color: 'rgba(255,255,255,0.6)', textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: 4 }}>{t(s.label)}</div>
                </div>
              ))}
            </div>
          )}

          {/* CTA */}
          <button
            onClick={() => router.push('/login')}
            style={{
              padding: '16px 44px', background: 'linear-gradient(135deg,#f59e0b,#fbbf24)',
              color: '#0f172a', border: 'none', borderRadius: 14,
              fontWeight: 900, fontSize: '1rem', cursor: 'pointer',
              boxShadow: '0 8px 28px rgba(245,158,11,0.45)',
              transition: 'all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)', letterSpacing: '-0.01em',
            }}
            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(-6px)'; (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 12px 36px rgba(245,158,11,0.55)'; }}
            onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(0)'; (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 8px 28px rgba(245,158,11,0.45)'; }}
          >
            {t('home.cta_start')} →
          </button>
        </div>
      </main>

      <footer style={{
        textAlign: 'center', padding: '16px 40px',
        color: 'rgba(255,255,255,0.45)', fontSize: '0.78rem',
        borderTop: '1px solid rgba(255,255,255,0.1)',
        position: 'relative', zIndex: 2,
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6
      }}>
        <Landmark size={14} /> CivicConnect · {t('home.location')} · {new Date().getFullYear()}
      </footer>
    </div>
  );
}
