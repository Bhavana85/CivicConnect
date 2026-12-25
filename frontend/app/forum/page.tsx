'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import Navbar from '@/components/Navbar';
import SampleDataNotice from '@/components/SampleDataNotice';
import CharCounter from '@/components/CharCounter';
import { isTooLong } from '@/lib/limits';
import { useTranslation } from 'react-i18next';
import IssueCard from '@/components/IssueCard';
import ProfileSetup from '@/components/ProfileSetup';
import { getReports, getForumPosts, createForumPost, upvoteForumPost, getForumReplies, isUnauthorizedError, apiErrorStatus, apiErrorCode } from '@/lib/api';
import EmailVerifyNotice from '@/components/EmailVerifyNotice';
import toast from 'react-hot-toast';
import { MapPin, MessageSquare, Building2, Edit3, Loader2, Send, ThumbsUp, Video } from 'lucide-react';

type Tab = 'complaints' | 'general';

const PAGE_SIZE = 10;
const PUBLIC_STATUSES = ['VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED'];
const ALL_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'REJECTED', ...PUBLIC_STATUSES];
const CATEGORIES = ['pothole', 'streetlight', 'water', 'sewage', 'garbage', 'other'];

/**
 * The Forum. "Complaints" lists every complaint in a public status plus the signed-in
 * citizen's own complaints at any status (the server decides what is visible: nothing here
 * can widen it). Each complaint opens as the normal complaint card, so its comments are the
 * same comments the complaint card shows everywhere. "General discussion" holds the
 * community posts, replies and upvotes. Being signed in is all it takes: there is no
 * ward or community to join.
 */
export default function ForumPage() {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<Tab>('complaints');
  const [mounted, setMounted] = useState(false);
  const [showProfileSetup, setShowProfileSetup] = useState(false);
  // cc_user_* only remembers who was signed in. The server decides; a 401 marks the session as lost.
  const [hasSessionHint, setHasSessionHint] = useState(false);
  const [sessionLost, setSessionLost] = useState(false);
  const [userRole, setUserRole] = useState('citizen');
  const signedIn = hasSessionHint && !sessionLost;
  const isStaff = userRole === 'government' || userRole === 'admin';

  // Complaints
  const [complaints, setComplaints] = useState<any[]>([]);
  const [complaintsState, setComplaintsState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [onlyMine, setOnlyMine] = useState(false);

  // General discussion
  const [forumPosts, setForumPosts] = useState<any[]>([]);
  const [postsLoading, setPostsLoading] = useState(true);
  const [postsError, setPostsError] = useState(false);
  const [repliesState, setRepliesState] = useState<Record<string, 'loading' | 'error' | 'ready'>>({});
  const [showNewPost, setShowNewPost] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [postSubmitting, setPostSubmitting] = useState(false);
  const [expandedPost, setExpandedPost] = useState<string | null>(null);
  const [openComments, setOpenComments] = useState<Set<string>>(new Set());
  const [replies, setReplies] = useState<Record<string, any[]>>({});
  const [replyTexts, setReplyTexts] = useState<Record<string, string>>({});
  const [replySubmitting, setReplySubmitting] = useState<string | null>(null);
  const [upvoteBusy, setUpvoteBusy] = useState<string | null>(null);
  // Why an upvote was not sent: the visitor is signed out, or signed in without a verified email.
  const [upvoteHint, setUpvoteHint] = useState<{ postId: string; kind: 'signin' | 'verify' } | null>(null);
  const [upvotedPosts, setUpvotedPosts] = useState<Set<string>>(new Set());

  const fetchComplaints = useCallback(async (silent = false) => {
    if (!silent) setComplaintsState('loading');
    const params: Record<string, string> = { page: String(page), limit: String(PAGE_SIZE), status: statusFilter, category: categoryFilter };
    // Citizens get the forum view (public plus their own). Government keeps the full list it always had.
    if (signedIn && !isStaff) {
      params.include_mine = '1';
      if (onlyMine) params.mine = '1';
    }
    try {
      const res = await getReports(params);
      setComplaints(res.data.reports || []);
      setTotal(Number(res.data.total) || 0);
      setComplaintsState('ready');
    } catch (err) {
      if (signedIn && isUnauthorizedError(err)) { setSessionLost(true); return; } // refetches as a visitor
      // A failed load is shown as an error. Background refreshes keep what is already on screen.
      if (!silent) { setComplaints([]); setComplaintsState('error'); }
    }
  }, [page, statusFilter, categoryFilter, onlyMine, signedIn, isStaff]);

  const fetchPosts = useCallback(async () => {
    setPostsLoading(true);
    try {
      const res = await getForumPosts();
      const posts = res.data.posts || [];
      setForumPosts(posts.sort((a: any, b: any) => (b.upvotes || 0) - (a.upvotes || 0)));
      setPostsError(false);
    } catch {
      setForumPosts([]); setPostsError(true);
    }
    setPostsLoading(false);
  }, []);

  useEffect(() => {
    setMounted(true);
    const roleHint = localStorage.getItem('cc_user_role');
    setHasSessionHint(Boolean(roleHint));
    setUserRole(roleHint || 'citizen');
    // The profile prompt is only for someone who is signed in but has no name on record.
    if (roleHint && !localStorage.getItem('cc_user_name')) setShowProfileSetup(true);
    localStorage.removeItem('cc_user_ward'); // left over from the old "join a community" step
  }, []);

  useEffect(() => {
    if (!mounted) return;
    fetchComplaints();
    if (isStaff) {
      const refreshInterval = window.setInterval(() => fetchComplaints(true), 15000);
      return () => window.clearInterval(refreshInterval);
    }
  }, [mounted, fetchComplaints, isStaff]);

  useEffect(() => { if (mounted && !isStaff) fetchPosts(); }, [mounted, isStaff, fetchPosts]);

  const changeFilter = (apply: () => void) => { apply(); setPage(1); };
  const filtersActive = statusFilter !== 'all' || categoryFilter !== 'all' || onlyMine;
  const clearFilters = () => { setStatusFilter('all'); setCategoryFilter('all'); setOnlyMine(false); setPage(1); };
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const statusOptions = signedIn || isStaff ? ALL_STATUSES : PUBLIC_STATUSES;

  const loadReplies = async (postId: string) => {
    setRepliesState(prev => ({ ...prev, [postId]: 'loading' }));
    try {
      const res = await getForumReplies(postId);
      setReplies(prev => ({ ...prev, [postId]: res.data.replies || [] }));
      setRepliesState(prev => ({ ...prev, [postId]: 'ready' }));
    } catch {
      setRepliesState(prev => ({ ...prev, [postId]: 'error' }));
    }
  };

  const toggleComments = (postId: string) => {
    const newSet = new Set(openComments);
    if (newSet.has(postId)) {
      newSet.delete(postId);
    } else {
      newSet.add(postId);
      if (repliesState[postId] !== 'ready') loadReplies(postId);
    }
    setOpenComments(newSet);
  };

  // The server decides who may post. A 401 means the session ended; a 403 means
  // residency verification is required (it is enforced once OTP delivery exists).
  const explainPostFailure = (err: unknown, fallbackKey: string) => {
    if (isUnauthorizedError(err)) {
      setSessionLost(true);
      toast.error(t('forum.signin_to_post'));
    } else if (apiErrorCode(err) === 'EMAIL_NOT_VERIFIED') {
      toast.error(t('verifyEmail.required'));
    } else if (apiErrorStatus(err) === 403) {
      toast.error(t('forum.verification_required'));
    } else if (apiErrorStatus(err) === 429) {
      toast.error(t('limits.rate_limited'));
    } else {
      toast.error(t(fallbackKey));
    }
  };

  // One upvote per user. The server is the only judge: 409 means this user already
  // upvoted, so the count is left alone and the button just shows the voted state.
  const handleUpvote = async (postId: string) => {
    if (upvoteBusy || upvotedPosts.has(postId)) return;
    if (!signedIn) { setUpvoteHint({ postId, kind: 'signin' }); return; }
    setUpvoteHint(null);
    setUpvoteBusy(postId);
    try {
      const { data } = await upvoteForumPost(postId);
      setForumPosts(prev => prev.map(p => (String(p.id) === postId ? { ...p, upvotes: data.upvotes } : p)));
      setUpvotedPosts(prev => new Set(prev).add(postId));
    } catch (err) {
      if (apiErrorStatus(err) === 409) {
        setUpvotedPosts(prev => new Set(prev).add(postId));
        toast(t('forum.already_upvoted'));
      } else if (isUnauthorizedError(err)) {
        setSessionLost(true);
        setUpvoteHint({ postId, kind: 'signin' });
      } else if (apiErrorCode(err) === 'EMAIL_NOT_VERIFIED') {
        setUpvoteHint({ postId, kind: 'verify' });
      } else {
        explainPostFailure(err, 'forum.upvote_error');
      }
    } finally {
      setUpvoteBusy(null);
    }
  };

  const handleReplySubmit = async (postId: string) => {
    const text = replyTexts[postId]?.trim();
    if (!text || isTooLong(text, 'forum_reply')) return;
    setReplySubmitting(postId);
    try {
      await createForumPost({ body: text, parent_id: postId });
      await loadReplies(postId);
      setForumPosts(prev => prev.map(p =>
        String(p.id) === postId ? { ...p, reply_count: (Number(p.reply_count) || 0) + 1 } : p
      ));
      setReplyTexts(prev => ({ ...prev, [postId]: '' }));
      toast.success(t('forum.reply_added'));
    } catch (err) {
      explainPostFailure(err, 'forum.reply_error');
    } finally {
      setReplySubmitting(null);
    }
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBody.trim() || isTooLong(newBody, 'forum_post') || isTooLong(newTitle, 'forum_title')) return;
    setPostSubmitting(true);
    try {
      await createForumPost({ title: newTitle.trim() || undefined, body: newBody.trim() });
      setShowNewPost(false);
      setNewTitle('');
      setNewBody('');
      toast.success(t('forum.post_published'));
      fetchPosts();
    } catch (err) {
      explainPostFailure(err, 'forum.post_error');
    } finally {
      setPostSubmitting(false);
    }
  };

  const timeAgo = (dateStr: string) => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(dateStr).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  const tabs = [
    { key: 'complaints' as Tab, label: <span style={{display:'flex', alignItems:'center', gap:6}}><MapPin size={16} /> {t('forum.tab_complaints')}</span>, count: total },
    { key: 'general' as Tab, label: <span style={{display:'flex', alignItems:'center', gap:6}}><MessageSquare size={16} /> {t('forum.tab_general')}</span>, count: forumPosts.length },
  ].filter(tab => !isStaff || tab.key === 'complaints');

  const selectStyle = { padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: '0.85rem', background: 'white', outline: 'none', cursor: 'pointer' } as const;

  return (
    <>
      <Navbar />
      {showProfileSetup && <ProfileSetup onComplete={() => setShowProfileSetup(false)} />}

      <div className="page-container" style={{ paddingTop: 24, paddingBottom: 64 }}>
        <EmailVerifyNotice />
        {/* ── Page Header ── */}
        <div className="page-header animate-fade-in-up">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16, paddingBottom: 28 }}>
          <div>
            <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Building2 size={28} /> {isStaff ? t('government.ui.reported_issues') : t('forum.title')}
            </h1>
            <p className="page-subtitle" style={{ margin: 0 }}>
              {isStaff ? t('forum.reported_issues_subtitle') : t('forum.subtitle')}
            </p>
          </div>

          {mounted && !isStaff && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {activeTab === 'general' && (
                <button
                  className="btn-accent"
                  onClick={() => window.open('/video-call?room=cc-townhall', '_blank')}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', background: '#f59e0b', color: '#0f172a', border: 'none', borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}
                >
                  <Video size={16} /> Start Community Call
                </button>
              )}
              {signedIn && activeTab === 'general' && (
                <button className="btn-secondary" onClick={() => setShowNewPost(!showNewPost)} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Edit3 size={16} /> New Discussion
                </button>
              )}
              <button id="new-post-btn" className="btn-primary" onClick={() => window.location.href = '/report'} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <MapPin size={16} /> {t('nav.report', 'Report Issue')}
              </button>
            </div>
          )}
        </div>
      </div>

        {/* ── New Discussion Form ── */}
        {showNewPost && (
          <div className="civic-card animate-fade-in-up" style={{
            padding: 28, marginBottom: 28,
            borderLeft: '4px solid #2563eb',
          }}>
            <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#0f172a', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Edit3 size={18} /> Start a New Discussion
            </h3>
            <form onSubmit={handleCreatePost} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={{
                  display: 'block', fontSize: '0.78rem', fontWeight: 600,
                  color: '#475569', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.04em',
                }}>Title</label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="What's on your mind?"
                  required
                  style={{
                    width: '100%', padding: '12px 16px', borderRadius: 10,
                    border: '1.5px solid #e2e8f0', fontSize: '0.9rem', outline: 'none',
                    background: '#f8fafc', transition: 'border-color 0.2s, background 0.2s',
                  }}
                  onFocus={(e) => { e.target.style.borderColor = '#2563eb'; e.target.style.background = 'white'; }}
                  onBlur={(e) => { e.target.style.borderColor = '#e2e8f0'; e.target.style.background = '#f8fafc'; }}
                />
                <CharCounter value={newTitle} limit="forum_title" />
              </div>
              <div>
                <label style={{
                  display: 'block', fontSize: '0.78rem', fontWeight: 600,
                  color: '#475569', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.04em',
                }}>Details</label>
                <textarea
                  value={newBody}
                  onChange={(e) => setNewBody(e.target.value)}
                  placeholder="Share details about your topic..."
                  required
                  rows={4}
                  style={{
                    width: '100%', padding: '12px 16px', borderRadius: 10,
                    border: '1.5px solid #e2e8f0', fontSize: '0.9rem', outline: 'none',
                    background: '#f8fafc', resize: 'vertical', fontFamily: 'inherit',
                    transition: 'border-color 0.2s, background 0.2s',
                  }}
                  onFocus={(e) => { e.target.style.borderColor = '#2563eb'; e.target.style.background = 'white'; }}
                  onBlur={(e) => { e.target.style.borderColor = '#e2e8f0'; e.target.style.background = '#f8fafc'; }}
                />
                <CharCounter value={newBody} limit="forum_post" />
              </div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button type="button" onClick={() => setShowNewPost(false)} style={{
                  padding: '10px 20px', borderRadius: 10, border: '1.5px solid #e2e8f0',
                  background: 'white', color: '#64748b', fontWeight: 600, fontSize: '0.85rem',
                  cursor: 'pointer', transition: 'all 0.2s',
                }}>Cancel</button>
                <button type="submit" disabled={postSubmitting || isTooLong(newBody, 'forum_post') || isTooLong(newTitle, 'forum_title')} className="btn-primary" style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  opacity: postSubmitting ? 0.7 : 1,
                }}>
                  {postSubmitting ? <><Loader2 size={16} className="animate-spin" /> Posting...</> : <><Send size={16} /> Post Discussion</>}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ── Tabs ── */}
        <div style={{
          display: 'flex', gap: 0, marginBottom: 24,
          borderBottom: '2px solid #e2e8f0',
          position: 'sticky', top: 64, background: 'var(--bg-base)',
          zIndex: 10, paddingTop: 4,
        }}>
          {tabs.map(tab => (
            <button key={tab.key} onClick={() => setActiveTab(tab.key)} style={{
              padding: '14px 28px', border: 'none', cursor: 'pointer',
              fontWeight: 700, fontSize: '0.9rem', transition: 'all 0.2s',
              color: activeTab === tab.key ? '#1a4fa0' : '#94a3b8',
              background: activeTab === tab.key ? 'white' : 'transparent',
              borderBottom: activeTab === tab.key ? '2.5px solid #1a4fa0' : '2.5px solid transparent',
              marginBottom: -2,
            }}>
              {tab.label}
              <span style={{
                background: activeTab === tab.key ? '#1a4fa0' : '#e2e8f0',
                color: activeTab === tab.key ? 'white' : '#64748b',
                padding: '2px 10px', borderRadius: 12, fontSize: '0.72rem',
                marginLeft: 8, fontWeight: 700,
              }}>{tab.count}</span>
            </button>
          ))}
        </div>

        {/* ── Content ── */}
        {activeTab === 'complaints' || isStaff ? (
          /* ── Complaints ── */
          <div style={{ maxWidth: 760, margin: '0 auto' }}>
            {sessionLost && hasSessionHint && (
              <p role="status" style={{ fontSize: '0.85rem', color: '#92400e', background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 10, padding: '10px 14px' }}>
                {t('forum.session_ended')}{' '}
                <Link href="/login" style={{ color: '#2563eb', fontWeight: 600 }}>{t('common.sign_in')}</Link>
              </p>
            )}
            {!signedIn && !isStaff && (
              <p role="status" style={{ fontSize: '0.85rem', color: '#475569', marginTop: 0 }}>
                {t('forum.discuss_signin')}{' '}
                <Link href="/login" style={{ color: '#2563eb', fontWeight: 600 }}>{t('common.sign_in')}</Link>
              </p>
            )}

            {/* Filters */}
            <div id="complaint-filters" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 20 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', color: '#475569', fontWeight: 600 }}>
                {t('forum.filter_status')}
                <select id="filter-status" value={statusFilter} onChange={(e) => changeFilter(() => setStatusFilter(e.target.value))} style={selectStyle}>
                  <option value="all">{t('forum.all_statuses')}</option>
                  {statusOptions.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
                </select>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', color: '#475569', fontWeight: 600 }}>
                {t('forum.filter_category')}
                <select id="filter-category" value={categoryFilter} onChange={(e) => changeFilter(() => setCategoryFilter(e.target.value))} style={selectStyle}>
                  <option value="all">{t('forum.all_categories')}</option>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{t(`report.categories.${c}`)}</option>)}
                </select>
              </label>
              {signedIn && !isStaff && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', color: '#475569', fontWeight: 600, cursor: 'pointer' }}>
                  <input id="filter-mine" type="checkbox" checked={onlyMine} onChange={(e) => changeFilter(() => setOnlyMine(e.target.checked))} />
                  {t('forum.my_complaints')}
                </label>
              )}
              {filtersActive && (
                <button type="button" className="btn-secondary" onClick={clearFilters} style={{ padding: '6px 12px', fontSize: '0.8rem' }}>
                  {t('forum.clear_filters')}
                </button>
              )}
            </div>

            {complaintsState === 'loading' ? (
              <div role="status" style={{ textAlign: 'center', padding: '60px 0', color: '#94a3b8' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
                  <Loader2 size={40} className="animate-spin" color="#94a3b8" />
                </div>
                {t('forum.complaints_loading')}
              </div>
            ) : complaintsState === 'error' ? (
              <div role="alert" className="civic-card" style={{ padding: 40, textAlign: 'center', color: '#b91c1c' }}>
                <p style={{ marginBottom: 12 }}>{t('forum.issues_error')}</p>
                <button type="button" className="btn-secondary" onClick={() => fetchComplaints()}>{t('common.retry')}</button>
              </div>
            ) : complaints.length === 0 ? (
              <div className="civic-card" style={{ padding: '40px 20px', textAlign: 'center' }}>
                <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '1.15rem', marginBottom: 8 }}>
                  {filtersActive ? t('forum.no_complaints_filtered') : t('forum.no_complaints')}
                </div>
                <div style={{ color: '#64748b', fontSize: '0.92rem' }}>{filtersActive ? '' : t('forum.no_complaints_hint')}</div>
                {filtersActive && (
                  <button type="button" className="btn-secondary" onClick={clearFilters} style={{ marginTop: 12 }}>{t('forum.clear_filters')}</button>
                )}
              </div>
            ) : (
              <>
                <SampleDataNotice />
                {complaints.map((issue, i) => (
                  <div key={issue.id} data-complaint-id={String(issue.id)} style={{ animationDelay: `${i * 60}ms` }} className="animate-fade-in-up">
                    {issue.is_mine && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: '0 0 6px' }}>
                        <span data-mine-badge style={{ background: '#dbeafe', color: '#1e40af', fontSize: '0.72rem', fontWeight: 700, padding: '3px 10px', borderRadius: 12 }}>
                          {t('forum.mine_badge')}
                        </span>
                        {!PUBLIC_STATUSES.includes(String(issue.status).toUpperCase()) && (
                          <span style={{ fontSize: '0.75rem', color: '#64748b' }}>{t('forum.private_note')}</span>
                        )}
                      </div>
                    )}
                    <IssueCard issue={{ ...issue, id: String(issue.id) }} />
                  </div>
                ))}
                {/* Paging */}
                <div id="complaint-paging" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 14, margin: '20px 0 0' }}>
                  <button type="button" className="btn-secondary" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>{t('forum.prev_page')}</button>
                  <span style={{ fontSize: '0.85rem', color: '#475569' }}>{t('forum.page_of', { page, pages })}</span>
                  <button type="button" className="btn-secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>{t('forum.next_page')}</button>
                </div>
              </>
            )}
          </div>
        ) : postsLoading ? (
          <div role="status" style={{ textAlign: 'center', padding: '80px 0', color: '#94a3b8', fontSize: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
              <Loader2 size={48} className="animate-spin" color="#94a3b8" />
            </div>
            {t('common.loading')}
          </div>
        ) : (
          /* ── General discussion ── */
          <div style={{ maxWidth: 760, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
            {!signedIn && (
              <p role="status" style={{ fontSize: '0.85rem', color: '#475569', margin: 0 }}>
                {t('forum.signin_to_post')}{' '}
                <Link href="/login" style={{ color: '#2563eb', fontWeight: 600 }}>{t('common.sign_in')}</Link>
              </p>
            )}
            {postsError ? (
              <div role="alert" className="civic-card" style={{ padding: 40, textAlign: 'center', color: '#b91c1c' }}>
                <p style={{ marginBottom: 12 }}>{t('forum.posts_error')}</p>
                <button type="button" className="btn-secondary" onClick={() => fetchPosts()}>{t('common.retry')}</button>
              </div>
            ) : forumPosts.length > 0 ? forumPosts.map((post, i) => {
              const isExpanded = expandedPost === String(post.id);

              return (
                <div
                  key={post.id}
                  className="animate-fade-in-up"
                  style={{
                    animationDelay: `${i * 80}ms`,
                    background: 'white',
                    borderRadius: 16,
                    border: '1px solid #e2e8f0',
                    overflow: 'hidden',
                    transition: 'all 0.25s ease',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.boxShadow = '0 8px 30px rgba(0,0,0,0.10)';
                    e.currentTarget.style.transform = 'translateY(-2px)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.boxShadow = '0 1px 4px rgba(0,0,0,0.06)';
                    e.currentTarget.style.transform = 'translateY(0)';
                  }}
                >
                  {/* Post header */}
                  <div style={{ padding: '22px 28px 0' }}>
                    {/* Author row */}
                    <div style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      marginBottom: 14,
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        {/* Avatar */}
                        <div style={{
                          width: 42, height: 42, borderRadius: '50%',
                          background: 'linear-gradient(135deg, #1a4fa0, #2563eb)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          color: 'white', fontWeight: 700, fontSize: '0.9rem',
                          flexShrink: 0,
                        }}>
                          {(post.author_name || 'A')[0].toUpperCase()}
                        </div>
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '0.88rem', color: '#0f172a' }}>
                            {post.author_name || 'Anonymous'}
                          </div>
                          <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: 1 }}>
                            {timeAgo(post.created_at)}
                          </div>
                        </div>
                      </div>
                      {post.ward_number && (
                        <span style={{
                          display: 'flex', alignItems: 'center', gap: 4,
                          padding: '5px 14px', borderRadius: 20,
                          background: '#eff6ff', color: '#1e40af',
                          fontSize: '0.72rem', fontWeight: 700,
                          letterSpacing: '0.03em',
                        }}>
                          <Building2 size={12} /> Ward {post.ward_number}
                        </span>
                      )}
                    </div>

                    {/* Title */}
                    <h3 style={{
                      fontSize: '1.1rem', fontWeight: 700, color: '#0f172a',
                      lineHeight: 1.45, marginBottom: 12,
                    }}>
                      {post.title || 'Untitled Discussion'}
                    </h3>

                    {/* Body */}
                    <p style={{
                      fontSize: '0.9rem', color: '#475569', lineHeight: 1.7,
                      marginBottom: 0,
                      ...(isExpanded ? {} : {
                        display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' as const, overflow: 'hidden',
                      }),
                    }}>
                      {post.body}
                    </p>

                    {/* Read more toggle */}
                    {post.body && post.body.length > 180 && (
                      <button
                        onClick={() => setExpandedPost(isExpanded ? null : String(post.id))}
                        style={{
                          background: 'none', border: 'none', color: '#2563eb',
                          fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer',
                          padding: '6px 0', display: 'block', marginTop: 4,
                        }}
                      >
                        {isExpanded ? 'Show less ↑' : 'Read more ↓'}
                      </button>
                    )}
                  </div>

                  {/* Actions bar */}
                  <div style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '16px 28px 20px',
                    marginTop: 8,
                  }}>
                    {/* Left actions */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => handleUpvote(String(post.id))}
                        disabled={upvoteBusy === String(post.id)}
                        aria-pressed={upvotedPosts.has(String(post.id))}
                        aria-label={upvotedPosts.has(String(post.id)) ? t('forum.upvoted') : t('forum.upvote')}
                        title={upvotedPosts.has(String(post.id)) ? t('forum.upvoted') : t('forum.upvote')}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 7,
                          padding: '9px 18px', borderRadius: 10,
                          border: upvotedPosts.has(String(post.id)) ? '1.5px solid #2563eb' : '1.5px solid #e2e8f0',
                          background: upvotedPosts.has(String(post.id)) ? '#eff6ff' : 'white',
                          color: upvotedPosts.has(String(post.id)) ? '#2563eb' : '#64748b',
                          cursor: upvoteBusy === String(post.id) ? 'wait' : 'pointer',
                          fontSize: '0.84rem', fontWeight: 600,
                        }}
                      >
                        <ThumbsUp size={14} /> <span>{post.upvotes || 0}</span>
                      </button>
                      {upvoteHint?.postId === String(post.id) && (
                        <span role="status" style={{ fontSize: '0.82rem', color: '#475569' }}>
                          {upvoteHint.kind === 'signin' ? t('forum.signin_to_upvote') : t('forum.verify_to_upvote')}{' '}
                          <Link
                            href={upvoteHint.kind === 'signin' ? '/login' : '/verify-email'}
                            style={{ color: '#2563eb', fontWeight: 600 }}
                          >
                            {upvoteHint.kind === 'signin' ? t('common.sign_in') : t('verifyEmail.notice_link')}
                          </Link>
                        </span>
                      )}

                      {/* Comment toggle */}
                      <button
                        onClick={() => toggleComments(String(post.id))}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 7,
                          padding: '9px 18px', borderRadius: 10,
                          border: openComments.has(String(post.id)) ? '1.5px solid #2563eb' : '1.5px solid #e2e8f0',
                          background: openComments.has(String(post.id)) ? '#eff6ff' : 'white',
                          color: openComments.has(String(post.id)) ? '#2563eb' : '#64748b',
                          cursor: 'pointer',
                          fontSize: '0.84rem', fontWeight: 600,
                          transition: 'all 0.2s ease',
                        }}
                        onMouseEnter={(e) => {
                          if (!openComments.has(String(post.id))) {
                            e.currentTarget.style.borderColor = '#2563eb';
                            e.currentTarget.style.color = '#2563eb';
                          }
                        }}
                        onMouseLeave={(e) => {
                          if (!openComments.has(String(post.id))) {
                            e.currentTarget.style.borderColor = '#e2e8f0';
                            e.currentTarget.style.color = '#64748b';
                          }
                        }}
                      >
                        <MessageSquare size={14} /> <span>{Number(post.reply_count) || 0} {Number(post.reply_count) === 1 ? t('forum.reply_one', 'reply') : t('forum.replies', 'replies')}</span>
                        <span style={{ fontSize: '0.7rem' }}>{openComments.has(String(post.id)) ? '▲' : '▼'}</span>
                      </button>
                    </div>
                  </div>

                  {/* ── Comments / Replies Section ── */}
                  {openComments.has(String(post.id)) && (
                    <div style={{
                      padding: '20px 28px', background: '#f8fafc',
                      borderTop: '1px solid #e2e8f0',
                    }}>
                      {/* Existing replies */}
                      <div style={{
                        maxHeight: 320, overflowY: 'auto', marginBottom: 16,
                        display: 'flex', flexDirection: 'column', gap: 10,
                      }}>
                        {repliesState[String(post.id)] === 'loading' ? (
                          <p role="status" style={{ textAlign: 'center', color: '#94a3b8', fontSize: '0.85rem', padding: '24px 0' }}>
                            {t('forum.replies_loading')}
                          </p>
                        ) : repliesState[String(post.id)] === 'error' ? (
                          <div role="alert" style={{ textAlign: 'center', color: '#b91c1c', fontSize: '0.85rem', padding: '24px 0' }}>
                            <p>{t('forum.replies_error')}</p>
                            <button type="button" onClick={() => loadReplies(String(post.id))} style={{ marginTop: 8, padding: '6px 14px', borderRadius: 8, border: '1px solid #fecaca', background: 'white', color: '#b91c1c', fontWeight: 600, cursor: 'pointer' }}>
                              {t('common.retry')}
                            </button>
                          </div>
                        ) : (!replies[String(post.id)] || replies[String(post.id)].length === 0) ? (
                          <p style={{
                            textAlign: 'center', color: '#94a3b8', fontSize: '0.85rem',
                            padding: '24px 0',
                          }}>
                            {t('forum.replies_empty')}
                          </p>
                        ) : (
                          replies[String(post.id)].map((reply: any) => (
                            <div key={reply.id} style={{
                              background: 'white', padding: '14px 16px', borderRadius: 12,
                              border: '1px solid #f1f5f9',
                              boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                            }}>
                              <div style={{
                                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                marginBottom: 6,
                              }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  <div style={{
                                    width: 28, height: 28, borderRadius: '50%',
                                    background: 'linear-gradient(135deg, #10b981, #34d399)',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    color: 'white', fontWeight: 700, fontSize: '0.65rem',
                                    flexShrink: 0,
                                  }}>
                                    {(reply.author_name || 'C')[0].toUpperCase()}
                                  </div>
                                  <span style={{ fontWeight: 600, fontSize: '0.82rem', color: '#0f172a' }}>
                                    {reply.author_name || 'Citizen'}
                                  </span>
                                </div>
                                <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                                  {timeAgo(reply.created_at)}
                                </span>
                              </div>
                              <p style={{ fontSize: '0.85rem', color: '#374151', lineHeight: 1.6, marginLeft: 36 }}>
                                {reply.body}
                              </p>
                            </div>
                          ))
                        )}
                      </div>

                      {/* Reply input */}
                      {!signedIn ? (
                        <p role="status" style={{ fontSize: '0.85rem', color: '#64748b', textAlign: 'center', margin: 0 }}>
                          {t('forum.signin_to_post')}{' '}
                          <Link href="/login" style={{ color: '#2563eb', fontWeight: 600 }}>{t('common.sign_in')}</Link>
                        </p>
                      ) : (
                      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                        <input
                          type="text"
                          value={replyTexts[String(post.id)] || ''}
                          onChange={(e) => setReplyTexts(prev => ({ ...prev, [String(post.id)]: e.target.value }))}
                          placeholder={t('forum.reply_placeholder')}
                          disabled={replySubmitting === String(post.id)}
                          style={{
                            flex: 1, padding: '10px 16px', borderRadius: 24,
                            border: '1.5px solid #e2e8f0', background: 'white',
                            fontSize: '0.85rem', color: '#0f172a', outline: 'none',
                            transition: 'border-color 0.2s',
                          }}
                          onFocus={(e) => { e.target.style.borderColor = '#2563eb'; }}
                          onBlur={(e) => { e.target.style.borderColor = '#e2e8f0'; }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              handleReplySubmit(String(post.id));
                            }
                          }}
                        />
                        <button
                          onClick={() => handleReplySubmit(String(post.id))}
                          disabled={replySubmitting === String(post.id) || !(replyTexts[String(post.id)]?.trim()) || isTooLong(replyTexts[String(post.id)] || '', 'forum_reply')}
                          style={{
                            width: 40, height: 40, borderRadius: '50%',
                            border: 'none', background: '#2563eb', color: 'white',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            cursor: (replySubmitting === String(post.id) || !(replyTexts[String(post.id)]?.trim())) ? 'not-allowed' : 'pointer',
                            opacity: (replySubmitting === String(post.id) || !(replyTexts[String(post.id)]?.trim())) ? 0.5 : 1,
                            transition: 'all 0.2s', flexShrink: 0,
                            fontSize: '1rem',
                          }}
                        >
                          <Send size={16} />
                        </button>
                      </div>
                      )}
                      {signedIn && <CharCounter value={replyTexts[String(post.id)] || ''} limit="forum_reply" />}
                    </div>
                  )}
                </div>
              );
            }) : (
              <div style={{
                textAlign: 'center', padding: '0',
                background: 'white', borderRadius: 16, border: '1px solid #e2e8f0',
                overflow: 'hidden', boxShadow: '0 4px 6px rgba(0,0,0,0.05)'
              }}>
                <img 
                  src="https://images.unsplash.com/photo-1577563908411-5077b6dc7624?auto=format&fit=crop&w=800&q=80" 
                  alt="Community Meeting" 
                  style={{ width: '100%', height: 200, objectFit: 'cover' }} 
                />
                <div style={{ padding: '40px 20px' }}>
                  <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '1.2rem', marginBottom: 8 }}>{t('forum.no_discussions')}</div>
                  <div style={{ color: '#64748b', fontSize: '0.95rem' }}>{t('forum.no_discussions_hint')}</div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
