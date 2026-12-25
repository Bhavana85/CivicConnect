'use client';

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import Navbar from '@/components/Navbar';
import FeedbackReview from '@/components/FeedbackReview';
import AlertManager from '@/components/AlertManager';
import BudgetManager from '@/components/BudgetManager';
import AdminAnalyticsCharts from '@/components/AdminAnalyticsCharts';
import {
  getUsers,
  getCurrentUser,
  deleteUser,
  getReports,
  getReportById,
  verifyReport,
  updateReportStatus,
  normalizeStatus,
  getAvailableTransitions,
  Report,
  ReportStatus,
  ReportStatusHistory,
  updateReportPriority,
  getDepartments,
  updateReportDepartment,
  isDatabaseReportId,
  PROVISIONAL_DEPARTMENT_NOTE,
  ComplaintPriority,
  PRIORITY_CONFIG,
  PRIORITY_ORDER,
  getAnalyticsDashboardData,
  AnalyticsData,
  AnalyticsFilters,
} from '@/lib/api';
import { IMAGE_INPUT_ACCEPT, readImageFile, safeImageSrc } from '@/lib/imageValidation';
import { SHOW_VIDEO_CALL } from '@/lib/features';
import { OSM_COPYRIGHT_URL, nominatimFetch } from '@/lib/geocoding';
import toast from 'react-hot-toast';
import {
  BarChart2,
  Check,
  CheckCircle,
  CheckCircle2,
  Users,
  Landmark,
  Camera,
  Shield,
  Search,
  Video,
  XCircle,
  Clock,
  Send,
  UserCheck,
  Loader2,
  Edit3,
  RefreshCw,
  X,
  AlertTriangle,
  ArrowUpDown,
  Eye,
  ExternalLink,
} from 'lucide-react';

const ADMIN_STATUS_CONFIG: Record<
  string,
  { bg: string; color: string; border: string; label: string; icon: React.ReactNode }
> = {
  SUBMITTED:    { bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe', label: 'Submitted',    icon: <Send size={13} /> },
  UNDER_REVIEW: { bg: '#fffbeb', color: '#b45309', border: '#fde68a', label: 'Under Review', icon: <Search size={13} /> },
  VERIFIED:     { bg: '#ecfeff', color: '#0e7490', border: '#a5f3fc', label: 'Verified',     icon: <CheckCircle2 size={13} /> },
  ASSIGNED:     { bg: '#faf5ff', color: '#7e22ce', border: '#e9d5ff', label: 'Assigned',     icon: <UserCheck size={13} /> },
  IN_PROGRESS:  { bg: '#dbeafe', color: '#1e40af', border: '#93c5fd', label: 'In Progress',  icon: <Loader2 size={13} className="animate-spin" /> },
  RESOLVED:     { bg: '#ecfdf5', color: '#047857', border: '#a7f3d0', label: 'Resolved',     icon: <CheckCircle size={13} /> },
  REJECTED:     { bg: '#fef2f2', color: '#b91c1c', border: '#fecaca', label: 'Rejected',     icon: <XCircle size={13} /> },
};

const COORDINATE_ONLY_ADDRESS = /^\s*[-+]?\d+(?:\.\d+)?\s*,\s*[-+]?\d+(?:\.\d+)?\s*$/;
const SENIOR_PERMISSION_LABELS = [
  { permission: 'users.manage', translationKey: 'government.ui.senior_permissions.users' },
  { permission: 'departments.manage', translationKey: 'government.ui.senior_permissions.departments' },
  { permission: 'wards.manage', translationKey: 'government.ui.senior_permissions.wards' },
  { permission: 'settings.manage', translationKey: 'government.ui.senior_permissions.settings' },
  { permission: 'budget.manage', translationKey: 'government.ui.senior_permissions.budget' },
] as const;

export default function GovernmentDashboard() {
  const { t, i18n } = useTranslation();
  const [users, setUsers] = useState<any[]>([]);
  const [allReports, setAllReports] = useState<Report[]>([]);
  const [unverifiedReports, setUnverifiedReports] = useState<any[]>([]);
  const [approvalThreshold, setApprovalThreshold] = useState(5);
  const [loading, setLoading] = useState(true);
  const [currentSession, setCurrentSession] = useState<{ role: string; permissions: string[] } | null>(null);
  const [sessionPermissionsUnavailable, setSessionPermissionsUnavailable] = useState(false);

  // Analytics state
  const [analyticsData, setAnalyticsData] = useState<AnalyticsData | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [analyticsFilters, setAnalyticsFilters] = useState<AnalyticsFilters>({});

  // Analytics filter UI state
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [filterDepartment, setFilterDepartment] = useState<string>('all');
  const [filterPriority, setFilterPriority] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  // Workflow & Priority management state
  const [statusFilter, setStatusFilter] = useState<'all' | ReportStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | ComplaintPriority>('all');
  const [sortByPriority, setSortByPriority] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedWorkflowReport, setSelectedWorkflowReport] = useState<Report | null>(null);
  const [selectedDetailReport, setSelectedDetailReport] = useState<Report | null>(null);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [locationLabel, setLocationLabel] = useState<string | null>(null);
  const [locationLookupState, setLocationLookupState] = useState<'idle' | 'loading' | 'found' | 'unavailable' | 'error'>('idle');
  const [targetNextStatus, setTargetNextStatus] = useState<string>('');
  const [workflowRemark, setWorkflowRemark] = useState('');
  const [departmentOptions, setDepartmentOptions] = useState<string[]>([]);
  const [selectedDepartment, setSelectedDepartment] = useState('');
  const [departmentRemark, setDepartmentRemark] = useState('');
  const [isUpdatingDepartment, setIsUpdatingDepartment] = useState(false);
  const [workflowAssignee, setWorkflowAssignee] = useState('');
  const [workflowAfterPhoto, setWorkflowAfterPhoto] = useState('');
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  // Priority update state in modal
  const [selectedPriority, setSelectedPriority] = useState<ComplaintPriority>('MEDIUM');
  const [priorityRemark, setPriorityRemark] = useState('');
  const [isUpdatingPriority, setIsUpdatingPriority] = useState(false);

  useEffect(() => {
    fetchData();
    fetchAnalytics();
    getCurrentUser()
      .then((user) => {
        if (!user || !user.permissions) {
          setSessionPermissionsUnavailable(true);
          return;
        }
        setCurrentSession({ role: user.role, permissions: user.permissions });
      })
      .catch(() => setSessionPermissionsUnavailable(true));
  }, []);

  const fetchData = async () => {
    try {
      const [usersRes, reportsRes] = await Promise.all([
        getUsers(),
        getReports(),
      ]);
      setUsers(usersRes.data.users || []);

      const reports: Report[] = reportsRes.data.reports || [];
      setAllReports(reports);

      // Filter reports to only show unverified ones that are not rejected
      const pending = reports.filter((r) =>
        ['SUBMITTED', 'UNDER_REVIEW'].includes(normalizeStatus(r.status))
      );
      setUnverifiedReports(pending);
    } catch (err) {
      toast.error(t('government.ui.messages.load_failed'));
    } finally {
      setLoading(false);
    }
  };

  // ─── Analytics Fetch ──────────────────────────────────────────────────────────
  const fetchAnalytics = async () => {
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const res = await getAnalyticsDashboardData(analyticsFilters);
      setAnalyticsData(res.data);
    } catch (err: any) {
      setAnalyticsError(err?.message || 'Failed to load analytics');
      setAnalyticsData(null);
    } finally {
      setAnalyticsLoading(false);
    }
  };

  const applyAnalyticsFilters = () => {
    const filters: AnalyticsFilters = {
      category: filterCategory !== 'all' ? filterCategory : null,
      priority: filterPriority !== 'all' ? filterPriority : null,
      status: filterStatus !== 'all' ? filterStatus : null,
      department: filterDepartment !== 'all' ? filterDepartment : null,
      start_date: startDate || null,
      end_date: endDate || null,
    };
    setAnalyticsFilters(filters);
    fetchAnalytics();
  };

  const resetAnalyticsFilters = () => {
    setFilterCategory('all');
    setFilterDepartment('all');
    setFilterPriority('all');
    setFilterStatus('all');
    setStartDate('');
    setEndDate('');
    setAnalyticsFilters({});
    fetchAnalytics();
  };

  const applyDatePreset = (preset: '7d' | '30d' | '90d' | 'month' | 'all') => {
    const today = new Date();
    if (preset === '7d') {
      setStartDate(new Date(today.getTime() - 7 * 86400000).toISOString().slice(0, 10));
      setEndDate('');
    } else if (preset === '30d') {
      setStartDate(new Date(today.getTime() - 30 * 86400000).toISOString().slice(0, 10));
      setEndDate('');
    } else if (preset === '90d') {
      setStartDate(new Date(today.getTime() - 90 * 86400000).toISOString().slice(0, 10));
      setEndDate('');
    } else if (preset === 'month') {
      setStartDate(new Date(today.getFullYear(), today.getMonth(), 1).toISOString().slice(0, 10));
      setEndDate('');
    } else {
      setStartDate('');
      setEndDate('');
    }
    // Note: applyAnalyticsFilters will be called manually or via filter change
  };

  const handleRemoveUser = async (id: number) => {
    if (!confirm(t('government.ui.messages.confirm_user_removal'))) return;
    try {
      await deleteUser(id);
      toast.success(t('government.ui.messages.user_removed'));
      fetchData();
    } catch (err) {
      toast.error(t('government.ui.messages.user_remove_failed'));
    }
  };

  const handleVerifyReport = async (id: number, isValid: boolean) => {
    try {
      await verifyReport(id, isValid);
      toast.success(isValid ? t('government.ui.messages.report_approved') : t('government.ui.messages.report_rejected'));
      fetchData();
    } catch (err) {
      toast.error(t('government.ui.messages.report_verify_failed'));
    }
  };

  const openWorkflowModal = (report: Report) => {
    const currentStatus = normalizeStatus(report.status);
    const transitions = getAvailableTransitions(currentStatus);
    setSelectedWorkflowReport(report);
    setTargetNextStatus(transitions[0] || '');
    setWorkflowRemark('');
    setWorkflowAssignee(report.assigned_to || '');
    setWorkflowAfterPhoto(''); // only a newly uploaded photo is sent; a stored one stays as it is
    setSelectedPriority((report.priority as ComplaintPriority) || 'MEDIUM');
    setPriorityRemark('');
    setSelectedDepartment(report.department || '');
    setDepartmentRemark('');
    if (isDatabaseReportId(report.id)) {
      getDepartments()
        .then((res) => setDepartmentOptions(res.data.departments))
        .catch(() => toast.error(t('government.ui.messages.departments_load_failed')));
    }
  };

  const lookupLocationLabel = async (report: Report) => {
    if (!COORDINATE_ONLY_ADDRESS.test(report.address_text || '')) {
      setLocationLookupState('idle');
      return;
    }

    setLocationLabel(null);
    setLocationLookupState('loading');
    try {
      const response = await nominatimFetch('reverse', {
        format: 'jsonv2',
        lat: String(report.lat),
        lon: String(report.lng),
      });
      if (!response.ok) throw new Error(`OpenStreetMap lookup failed with status ${response.status}.`);
      const result = await response.json() as { display_name?: unknown };
      if (typeof result.display_name === 'string' && result.display_name.trim()) {
        setLocationLabel(result.display_name);
        setLocationLookupState('found');
      } else {
        setLocationLookupState('unavailable');
      }
    } catch {
      setLocationLookupState('error');
    }
  };

  const openReportDetails = async (report: Report) => {
    setSelectedDetailReport(report);
    setIsLoadingDetails(true);
    setDetailsError(null);
    setLocationLabel(null);
    setLocationLookupState('idle');
    try {
      const { data } = await getReportById(report.id);
      setSelectedDetailReport(data.report);
      setIsLoadingDetails(false);
      void lookupLocationLabel(data.report);
    } catch (err) {
      const message = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setDetailsError(message || t('government.details_error'));
      setIsLoadingDetails(false);
    }
  };

  const handleUpdateWorkflow = async () => {
    if (!selectedWorkflowReport || !targetNextStatus) {
      toast.error(t('government.ui.messages.select_transition'));
      return;
    }
    setIsUpdatingStatus(true);
    try {
      await updateReportStatus(
        selectedWorkflowReport.id,
        targetNextStatus,
        workflowRemark.trim() || undefined,
        workflowAssignee.trim() || undefined,
        (targetNextStatus === 'RESOLVED' && workflowAfterPhoto) || undefined
      );
      toast.success(t('government.ui.messages.status_updated', {
        id: selectedWorkflowReport.id,
        status: t(`status.${targetNextStatus}`, { defaultValue: targetNextStatus }),
      }));
      setSelectedWorkflowReport(null);
      await fetchData();
    } catch (err: any) {
      const msg = err?.response?.data?.error || t('government.ui.messages.status_update_failed');
      toast.error(msg);
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleUpdatePriority = async () => {
    if (!selectedWorkflowReport || !selectedPriority) return;
    setIsUpdatingPriority(true);
    try {
      const res = await updateReportPriority(
        selectedWorkflowReport.id,
        selectedPriority,
        priorityRemark.trim() || undefined
      );
      toast.success(t('government.ui.messages.priority_updated', {
        id: selectedWorkflowReport.id,
        priority: t(`government.ui.priority_names.${selectedPriority.toLowerCase()}`),
      }));
      if (res.data?.report) {
        setSelectedWorkflowReport(res.data.report);
      }
      setPriorityRemark('');
      await fetchData();
    } catch (err: any) {
      const msg = err?.response?.data?.error || t('government.ui.messages.priority_update_failed');
      toast.error(msg);
    } finally {
      setIsUpdatingPriority(false);
    }
  };

  const handleUpdateDepartment = async () => {
    if (!selectedWorkflowReport || !selectedDepartment) return;
    setIsUpdatingDepartment(true);
    try {
      const res = await updateReportDepartment(
        selectedWorkflowReport.id,
        selectedDepartment,
        departmentRemark.trim() || undefined
      );
      toast.success(t('government.ui.messages.department_updated', {
        id: selectedWorkflowReport.id,
        department: translateDepartment(res.data.report.department),
      }));
      const entry = res.data.history_entry;
      setSelectedWorkflowReport({
        ...selectedWorkflowReport,
        department: res.data.report.department,
        status_history: [...(selectedWorkflowReport.status_history || []), ...(entry ? [entry] : [])],
      });
      setDepartmentRemark('');
      await fetchData();
    } catch (err) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error || t('government.ui.messages.department_update_failed');
      toast.error(msg);
    } finally {
      setIsUpdatingDepartment(false);
    }
  };

  const formatDateTime = (dateStr: string) => {
    try {
      return new Date(dateStr).toLocaleDateString(i18n.language.startsWith('kn') ? 'kn-IN' : 'en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return dateStr;
    }
  };

  const sanitizeRole = (role?: string) => {
    if (!role) return t('government.ui.roles.authority');
    const r = role.toLowerCase();
    if (r === 'citizen') return t('government.ui.roles.citizen');
    if (r === 'admin') return t('government.ui.roles.admin');
    if (r === 'government') return t('government.ui.roles.government');
    return t('government.ui.roles.official');
  };

  const translateCategory = (category: string) => {
    const key = category.toLowerCase().replace(/[\s-]+/g, '_');
    return t(`report.categories.${key}`, { defaultValue: category.replace(/_/g, ' ') });
  };

  const translateDepartment = (department?: string | null) => {
    if (!department) return t('government.ui.not_set');
    const keys: Record<string, string> = {
      'Roads & Infrastructure': 'government.ui.departments.roads',
      Electricity: 'government.ui.departments.electricity',
      'Water Supply': 'government.ui.departments.water',
      'Drainage & Sewage': 'government.ui.departments.drainage',
      'Waste Management': 'government.ui.departments.waste',
      Other: 'government.ui.departments.other',
    };
    const key = keys[department];
    return key ? t(key, { defaultValue: department }) : department;
  };

  // Priority counts for statistics cards
  const priorityCounts: Record<ComplaintPriority, number> = {
    CRITICAL: allReports.filter(r => (r.priority || 'MEDIUM') === 'CRITICAL').length,
    HIGH: allReports.filter(r => (r.priority || 'MEDIUM') === 'HIGH').length,
    MEDIUM: allReports.filter(r => (r.priority || 'MEDIUM') === 'MEDIUM').length,
    LOW: allReports.filter(r => (r.priority || 'MEDIUM') === 'LOW').length,
  };

  // Filter complaints
  const filteredReports = allReports.filter(r => {
    const norm = normalizeStatus(r.status);
    const matchesStatus = statusFilter === 'all' || norm === statusFilter;
    const matchesPriority = priorityFilter === 'all' || (r.priority || 'MEDIUM') === priorityFilter;
    const matchesSearch =
      !searchQuery ||
      r.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.category.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.address_text?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      String(r.id).includes(searchQuery);
    return matchesStatus && matchesPriority && matchesSearch;
  });

  // Sort complaints (supports sorting Critical first)
  const displayReports = [...filteredReports];
  if (sortByPriority) {
    displayReports.sort((a, b) => {
      const pA = PRIORITY_ORDER[a.priority || 'MEDIUM'] || 99;
      const pB = PRIORITY_ORDER[b.priority || 'MEDIUM'] || 99;
      if (pA !== pB) return pA - pB;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }

  const complaintCounts: Record<string, number> = {
    all: allReports.length,
    SUBMITTED: allReports.filter(r => normalizeStatus(r.status) === 'SUBMITTED').length,
    UNDER_REVIEW: allReports.filter(r => normalizeStatus(r.status) === 'UNDER_REVIEW').length,
    VERIFIED: allReports.filter(r => normalizeStatus(r.status) === 'VERIFIED').length,
    ASSIGNED: allReports.filter(r => normalizeStatus(r.status) === 'ASSIGNED').length,
    IN_PROGRESS: allReports.filter(r => normalizeStatus(r.status) === 'IN_PROGRESS').length,
    RESOLVED: allReports.filter(r => normalizeStatus(r.status) === 'RESOLVED').length,
    REJECTED: allReports.filter(r => normalizeStatus(r.status) === 'REJECTED').length,
  };

  return (
    <>
      <Navbar />
      <main className="page-container" style={{ padding: '36px 0 64px' }}>
        {/* Header */}
        <div style={{ marginBottom: 28 }}>
          <h1
            style={{
              fontSize: '2rem',
              fontWeight: 800,
              marginBottom: 6,
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              color: '#0f172a',
            }}
          >
            <Shield size={32} color="#1a4fa0" /> {t('government.ui.control_center')}
          </h1>
          <p style={{ color: '#64748b', fontSize: '1.05rem', margin: 0 }}>
            {t('government.ui.dashboard_subtitle')}
          </p>
          {sessionPermissionsUnavailable && (
            <p role="alert" style={{ color: '#b91c1c', fontSize: '0.85rem', margin: '10px 0 0' }}>
              {t('government.ui.senior_permissions_unavailable')}
            </p>
          )}
          {currentSession?.role === 'admin' && (
            <section
              aria-labelledby="senior-permissions-title"
              style={{ marginTop: 16, padding: '12px 16px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10 }}
            >
              <h2 id="senior-permissions-title" style={{ margin: 0, color: '#1e3a8a', fontSize: '0.9rem', fontWeight: 800 }}>
                {t('government.ui.senior_permissions.title')}
              </h2>
              <p style={{ margin: '4px 0 8px', color: '#475569', fontSize: '0.8rem' }}>
                {t('government.ui.senior_permissions.description')}
              </p>
              <ul style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 18px', margin: 0, paddingLeft: 20, color: '#334155', fontSize: '0.8rem' }}>
                {SENIOR_PERMISSION_LABELS.filter(({ permission }) => currentSession.permissions.includes(permission)).map(({ permission, translationKey }) => (
                  <li key={permission}>{t(translationKey)}</li>
                ))}
                {!SENIOR_PERMISSION_LABELS.some(({ permission }) => currentSession.permissions.includes(permission)) && (
                  <li>{t('government.ui.senior_permissions.none')}</li>
                )}
              </ul>
            </section>
          )}
        </div>

        {loading ? (
          <div style={{ padding: '60px', textAlign: 'center', color: '#94a3b8' }}>
            <Loader2 size={32} className="animate-spin" style={{ margin: '0 auto 12px' }} />
            <div>{t('government.ui.loading_dashboard')}</div>
          </div>
        ) : (
          <>
            {/* SECTION 1: Advanced Complaint Status Workflow Management */}
            <div className="civic-card" style={{ padding: 24, marginBottom: 40 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
                <div>
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
                    <RefreshCw size={20} color="#2563eb" /> {t('government.ui.workflow_title')}
                  </h2>
                  <p style={{ fontSize: '0.82rem', color: '#64748b', margin: '4px 0 0' }}>
                    {t('government.ui.workflow_subtitle')}
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <input
                    type="text"
                    placeholder={t('government.ui.search_placeholder')}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    style={{
                      padding: '7px 12px',
                      borderRadius: 8,
                      border: '1px solid #cbd5e1',
                      fontSize: '0.82rem',
                      width: 220,
                    }}
                  />
                  <button
                    onClick={() => fetchData()}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      background: '#f1f5f9',
                      border: '1px solid #cbd5e1',
                      padding: '7px 12px',
                      borderRadius: 8,
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      color: '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    <RefreshCw size={14} /> {t('government.ui.refresh')}
                  </button>
                </div>
              </div>

              {/* Priority Statistics Summary Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 20 }}>
                {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as ComplaintPriority[]).map((pKey) => {
                  const conf = PRIORITY_CONFIG[pKey];
                  const count = priorityCounts[pKey] || 0;
                  const isSelected = priorityFilter === pKey;
                  return (
                    <div
                      key={pKey}
                      onClick={() => setPriorityFilter(isSelected ? 'all' : pKey)}
                      style={{
                        background: isSelected ? conf.bg : '#ffffff',
                        border: `1.5px solid ${isSelected ? conf.color : conf.border}`,
                        borderRadius: 12,
                        padding: '14px 16px',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                        boxShadow: isSelected ? `0 4px 12px ${conf.color}25` : '0 1px 3px rgba(0,0,0,0.05)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '0.72rem', fontWeight: 800, color: conf.color, textTransform: 'uppercase', letterSpacing: '0.04em', display: 'flex', alignItems: 'center', gap: 5 }}>
                          {pKey === 'CRITICAL' && <AlertTriangle size={12} />}
                          {t(`government.ui.priority_names.${pKey.toLowerCase()}`)} {t('government.ui.priority_suffix')}
                        </div>
                        <div style={{ fontSize: '1.6rem', fontWeight: 900, color: conf.color, marginTop: 4, lineHeight: 1 }}>
                          {count}
                        </div>
                      </div>
                      <span
                        style={{
                          fontSize: '0.68rem',
                          padding: '3px 8px',
                          borderRadius: 8,
                          background: isSelected ? conf.color : conf.bg,
                          color: isSelected ? 'white' : conf.color,
                          fontWeight: 800,
                          border: `1px solid ${conf.border}`,
                        }}
                      >
                        {isSelected ? t('government.ui.active') : t('government.ui.filter')}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Status Filter Badges */}
              <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 10, marginBottom: 12 }}>
                {[
                  { key: 'all',          label: 'All Complaints', color: '#475569' },
                  { key: 'SUBMITTED',    label: 'Submitted',      color: '#1d4ed8' },
                  { key: 'UNDER_REVIEW', label: 'Under Review',   color: '#b45309' },
                  { key: 'VERIFIED',     label: 'Verified',       color: '#0e7490' },
                  { key: 'ASSIGNED',     label: 'Assigned',       color: '#7e22ce' },
                  { key: 'IN_PROGRESS',  label: 'In Progress',    color: '#1e40af' },
                  { key: 'RESOLVED',     label: 'Resolved',       color: '#047857' },
                  { key: 'REJECTED',     label: 'Rejected',       color: '#b91c1c' },
                ].map((st) => {
                  const isSelected = statusFilter === st.key;
                  return (
                    <button
                      key={st.key}
                      onClick={() => setStatusFilter(st.key as any)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 20,
                        border: isSelected ? `2px solid ${st.color}` : '1px solid #e2e8f0',
                        background: isSelected ? `${st.color}15` : 'white',
                        color: isSelected ? st.color : '#64748b',
                        fontSize: '0.76rem',
                        fontWeight: isSelected ? 800 : 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {st.key === 'all' ? t('government.ui.all_complaints') : t(`status.${st.key}`, { defaultValue: st.label })}
                      <span
                        style={{
                          background: isSelected ? st.color : '#e2e8f0',
                          color: isSelected ? 'white' : '#64748b',
                          padding: '1px 6px',
                          borderRadius: 10,
                          fontSize: '0.68rem',
                          fontWeight: 800,
                        }}
                      >
                        {complaintCounts[st.key] || 0}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Priority Filter and Sort Bar */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b', marginRight: 2 }}>
                    {t('government.ui.priority')}:
                  </span>
                  <button
                    onClick={() => setPriorityFilter('all')}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 16,
                      border: priorityFilter === 'all' ? '2px solid #475569' : '1px solid #e2e8f0',
                      background: priorityFilter === 'all' ? '#f1f5f9' : 'white',
                      color: priorityFilter === 'all' ? '#0f172a' : '#64748b',
                      fontSize: '0.74rem',
                      fontWeight: priorityFilter === 'all' ? 800 : 600,
                      cursor: 'pointer',
                    }}
                  >
                    {t('government.ui.all')} ({allReports.length})
                  </button>
                  {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as ComplaintPriority[]).map((pKey) => {
                    const conf = PRIORITY_CONFIG[pKey];
                    const isSelected = priorityFilter === pKey;
                    return (
                      <button
                        key={pKey}
                        onClick={() => setPriorityFilter(isSelected ? 'all' : pKey)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 16,
                          border: isSelected ? `2px solid ${conf.color}` : `1px solid ${conf.border}`,
                          background: isSelected ? conf.bg : 'white',
                          color: conf.color,
                          fontSize: '0.74rem',
                          fontWeight: isSelected ? 800 : 600,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        {pKey === 'CRITICAL' && <AlertTriangle size={11} />}
                        {t(`government.ui.priority_names.${pKey.toLowerCase()}`)} ({priorityCounts[pKey] || 0})
                      </button>
                    );
                  })}
                </div>

                <button
                  onClick={() => setSortByPriority(!sortByPriority)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: sortByPriority ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                    background: sortByPriority ? '#eff6ff' : 'white',
                    color: sortByPriority ? '#1d4ed8' : '#475569',
                    fontSize: '0.76rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <ArrowUpDown size={13} />
                  {sortByPriority ? t('government.ui.sort_critical_first') : t('government.ui.sort_priority')}
                </button>
              </div>

              {/* Complaints Table */}
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                      <th style={{ padding: '12px 14px', fontWeight: 700, color: '#475569', fontSize: '0.8rem' }}>{t('government.ui.complaint_id')}</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700, color: '#475569', fontSize: '0.8rem' }}>{t('government.ui.complaint_title')}</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700, color: '#475569', fontSize: '0.8rem' }}>{t('government.ui.category_ward')}</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700, color: '#475569', fontSize: '0.8rem' }}>{t('government.ui.priority')}</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700, color: '#475569', fontSize: '0.8rem' }}>{t('government.ui.current_status')}</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700, color: '#475569', fontSize: '0.8rem' }}>{t('government.ui.audit_trail')}</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700, color: '#475569', fontSize: '0.8rem' }}>{t('government.ui.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayReports.map((r) => {
                      const norm = normalizeStatus(r.status);
                      const stConf = ADMIN_STATUS_CONFIG[norm] || ADMIN_STATUS_CONFIG.SUBMITTED;
                      const transitions = getAvailableTransitions(norm);
                      const historyCount = r.status_history?.length || 1;
                      const pKey = (r.priority || 'MEDIUM') as ComplaintPriority;
                      const pConf = PRIORITY_CONFIG[pKey] || PRIORITY_CONFIG.MEDIUM;

                      return (
                        <tr key={r.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '14px', fontFamily: 'monospace', fontWeight: 800, fontSize: '0.78rem', color: '#64748b' }}>
                            #CC-{String(r.id).slice(0, 8).toUpperCase()}
                          </td>
                          <td style={{ padding: '14px', maxWidth: 260 }}>
                            <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.88rem' }}>{r.title}</div>
                            <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {r.address_text || t('home.location').split(',')[0]}
                            </div>
                          </td>
                          <td style={{ padding: '14px', fontSize: '0.82rem' }}>
                            <div style={{ textTransform: 'capitalize', fontWeight: 600, color: '#334155' }}>
                              {translateCategory(r.category)}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                              {r.ward_number ? `Ward ${r.ward_number}` : t('common.ward_unavailable')}
                            </div>
                          </td>
                          <td style={{ padding: '14px' }}>
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                background: pConf.bg,
                                color: pConf.color,
                                border: `1px solid ${pConf.border}`,
                                padding: '3px 8px',
                                borderRadius: 12,
                                fontSize: '0.72rem',
                                fontWeight: 800,
                              }}
                            >
                              {pKey === 'CRITICAL' && <AlertTriangle size={11} />}
                              {t(`government.ui.priority_names.${pKey.toLowerCase()}`)}
                            </span>
                          </td>
                          <td style={{ padding: '14px' }}>
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                                background: stConf.bg,
                                color: stConf.color,
                                border: `1px solid ${stConf.border}`,
                                padding: '4px 10px',
                                borderRadius: 14,
                                fontSize: '0.75rem',
                                fontWeight: 800,
                              }}
                            >
                              {stConf.icon} {t(`status.${norm}`, { defaultValue: stConf.label })}
                            </span>
                            {r.assigned_to && (
                              <div style={{ fontSize: '0.7rem', color: '#7e22ce', fontWeight: 600, marginTop: 4 }}>
                                {t('government.ui.assigned')}: {r.assigned_to}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '14px', fontSize: '0.78rem', color: '#64748b' }}>
                            <span
                              style={{
                                background: '#f1f5f9',
                                padding: '3px 8px',
                                borderRadius: 8,
                                fontWeight: 700,
                                color: '#475569',
                              }}
                            >
                              {historyCount} {historyCount === 1 ? t('government.ui.log_singular') : t('government.ui.log_plural')}
                            </span>
                          </td>
                          <td style={{ padding: '14px' }}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              <button
                                type="button"
                                onClick={() => void openReportDetails(r)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 6,
                                  background: 'white',
                                  color: '#1d4ed8',
                                  border: '1px solid #bfdbfe',
                                  padding: '6px 10px',
                                  borderRadius: 8,
                                  fontSize: '0.78rem',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                <Eye size={13} /> {t('government.view_details')}
                              </button>
                              <button
                                type="button"
                                onClick={() => openWorkflowModal(r)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 6,
                                  background: '#2563eb',
                                  color: 'white',
                                  border: 'none',
                                  padding: '6px 12px',
                                  borderRadius: 8,
                                  fontSize: '0.78rem',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                <Edit3 size={13} /> {t('government.ui.update_status')}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {displayReports.length === 0 && (
                      <tr>
                        <td colSpan={7} style={{ padding: 24, textAlign: 'center', color: '#64748b' }}>
                          {t('government.ui.no_matching_complaints')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Read-only complaint details */}
            {selectedDetailReport && (
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="complaint-details-title"
                style={{
                  position: 'fixed',
                  inset: 0,
                  background: 'rgba(15, 23, 42, 0.65)',
                  backdropFilter: 'blur(4px)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  zIndex: 10000,
                  padding: 16,
                }}
              >
                <section
                  style={{
                    background: 'white',
                    borderRadius: 16,
                    maxWidth: 680,
                    width: '100%',
                    maxHeight: '90vh',
                    overflowY: 'auto',
                    boxShadow: '0 20px 40px rgba(0,0,0,0.2)',
                  }}
                >
                  <header style={{ padding: '20px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div>
                      <div style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: '0.75rem', color: '#64748b' }}>
                        #CC-{String(selectedDetailReport.id).slice(0, 8).toUpperCase()}
                      </div>
                      <h2 id="complaint-details-title" style={{ fontSize: '1.15rem', fontWeight: 800, color: '#0f172a', margin: '4px 0 0' }}>
                        {t('government.complaint_details')}
                      </h2>
                    </div>
                    <button
                      type="button"
                      aria-label={t('common.close')}
                      onClick={() => { setSelectedDetailReport(null); setDetailsError(null); }}
                      style={{ background: '#e2e8f0', border: 'none', borderRadius: 8, width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}
                    >
                      <X size={16} color="#475569" />
                    </button>
                  </header>

                  <div style={{ padding: 24 }}>
                    {isLoadingDetails ? (
                      <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#64748b' }}>
                        <Loader2 size={16} className="animate-spin" /> {t('common.loading')}
                      </div>
                    ) : detailsError ? (
                      <div role="alert" style={{ padding: 12, borderRadius: 8, background: '#fef2f2', color: '#b91c1c' }}>
                        {detailsError}
                      </div>
                    ) : (
                      <>
                        <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 16, margin: 0 }}>
                          {[
                            [t('government.detail_category'), translateCategory(selectedDetailReport.category)],
                            [t('government.detail_priority'), t(`government.ui.priority_names.${(selectedDetailReport.priority || 'MEDIUM').toLowerCase()}`)],
                            [t('government.detail_location'), locationLabel || (COORDINATE_ONLY_ADDRESS.test(selectedDetailReport.address_text || '') ? t('government.detail_unavailable') : selectedDetailReport.address_text || t('government.detail_unavailable'))],
                            [t('government.detail_coordinates'), `${selectedDetailReport.lat}, ${selectedDetailReport.lng}`],
                            [t('government.detail_submitted'), formatDateTime(selectedDetailReport.created_at)],
                            [t('government.detail_status'), t(`status.${normalizeStatus(selectedDetailReport.status)}`, { defaultValue: selectedDetailReport.status })],
                            [t('government.detail_department'), selectedDetailReport.department ? translateDepartment(selectedDetailReport.department) : t('government.detail_unavailable')],
                          ].map(([label, value]) => (
                            <div key={label}>
                              <dt style={{ color: '#64748b', fontSize: '0.75rem', fontWeight: 700, marginBottom: 4 }}>{label}</dt>
                              <dd style={{ color: '#0f172a', fontSize: '0.88rem', fontWeight: 600, margin: 0, overflowWrap: 'anywhere' }}>{value}</dd>
                            </div>
                          ))}
                          <div>
                            <dt style={{ color: '#64748b', fontSize: '0.75rem', fontWeight: 700, marginBottom: 4 }}>{t('government.detail_map')}</dt>
                            <dd style={{ margin: 0 }}>
                              {Number.isFinite(selectedDetailReport.lat) && Number.isFinite(selectedDetailReport.lng) ? (
                                <a
                                  href={`https://www.openstreetmap.org/?mlat=${encodeURIComponent(String(selectedDetailReport.lat))}&mlon=${encodeURIComponent(String(selectedDetailReport.lng))}#map=17/${encodeURIComponent(String(selectedDetailReport.lat))}/${encodeURIComponent(String(selectedDetailReport.lng))}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#1d4ed8', fontSize: '0.85rem', fontWeight: 700 }}
                                >
                                  {t('government.open_map')} <ExternalLink size={14} />
                                </a>
                              ) : (
                                <span style={{ color: '#64748b', fontSize: '0.85rem' }}>{t('government.detail_unavailable')}</span>
                              )}
                            </dd>
                          </div>
                          {COORDINATE_ONLY_ADDRESS.test(selectedDetailReport.address_text || '') && (
                            <div style={{ gridColumn: '1 / -1', marginTop: -8 }}>
                              <p role={locationLookupState === 'error' ? 'alert' : 'status'} style={{ color: locationLookupState === 'error' ? '#b91c1c' : '#64748b', fontSize: '0.78rem', margin: 0 }}>
                                {locationLookupState === 'loading' && t('government.location_lookup_loading')}
                                {locationLookupState === 'found' && t('government.location_label_source')}
                                {locationLookupState === 'unavailable' && t('government.location_lookup_unavailable')}
                                {locationLookupState === 'error' && t('government.location_lookup_failed')}
                              </p>
                              <p style={{ color: '#64748b', fontSize: '0.7rem', margin: '2px 0 0' }}>
                                &copy; <a href={OSM_COPYRIGHT_URL} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>OpenStreetMap</a> contributors
                              </p>
                            </div>
                          )}
                          <div style={{ gridColumn: '1 / -1' }}>
                            <dt style={{ color: '#64748b', fontSize: '0.75rem', fontWeight: 700, marginBottom: 4 }}>{t('government.detail_description')}</dt>
                            <dd style={{ color: '#0f172a', fontSize: '0.88rem', margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                              {selectedDetailReport.description || t('government.detail_unavailable')}
                            </dd>
                          </div>
                        </dl>

                        <section aria-label={t('government.detail_history')} style={{ marginTop: 24 }}>
                          <h3 style={{ fontSize: '0.95rem', fontWeight: 800, margin: '0 0 12px', color: '#0f172a' }}>
                            {t('government.detail_history')}
                          </h3>
                          {!selectedDetailReport.status_history?.length ? (
                            <p style={{ color: '#64748b', fontSize: '0.85rem', margin: 0 }}>{t('government.detail_no_history')}</p>
                          ) : (
                            <ol style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 0, margin: 0, listStyle: 'none' }}>
                              {selectedDetailReport.status_history.map((entry, index) => (
                                <li key={entry.id || index} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 12 }}>
                                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, fontSize: '0.82rem' }}>
                                    <strong>{t(`status.${normalizeStatus(entry.new_status)}`, { defaultValue: entry.new_status })}</strong>
                                    <time dateTime={entry.changed_at} style={{ color: '#64748b' }}>{formatDateTime(entry.changed_at)}</time>
                                  </div>
                                  {entry.remark && <p style={{ margin: '8px 0 0', color: '#475569', fontSize: '0.82rem', whiteSpace: 'pre-wrap' }}>{entry.remark}</p>}
                                </li>
                              ))}
                            </ol>
                          )}
                        </section>
                      </>
                    )}
                  </div>
                </section>
              </div>
            )}

            {/* Workflow Transition Modal */}
            {selectedWorkflowReport && (
              <div
                style={{
                  position: 'fixed',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  background: 'rgba(15, 23, 42, 0.65)',
                  backdropFilter: 'blur(4px)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  zIndex: 9999,
                  padding: 16,
                }}
              >
                <div
                  style={{
                    background: 'white',
                    borderRadius: 16,
                    maxWidth: 680,
                    width: '100%',
                    maxHeight: '90vh',
                    overflowY: 'auto',
                    boxShadow: '0 20px 40px rgba(0,0,0,0.2)',
                    display: 'flex',
                    flexDirection: 'column',
                  }}
                >
                  {/* Modal Header */}
                  <div
                    style={{
                      padding: '20px 24px',
                      borderBottom: '1px solid #e2e8f0',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      background: '#f8fafc',
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                        <span style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: '0.75rem', color: '#64748b', background: '#e2e8f0', padding: '2px 8px', borderRadius: 6 }}>
                          #CC-{String(selectedWorkflowReport.id).slice(0, 8).toUpperCase()}
                        </span>
                        <span style={{ fontSize: '0.75rem', textTransform: 'capitalize', color: '#475569', fontWeight: 600 }}>
                          {translateCategory(selectedWorkflowReport.category)}
                        </span>
                      </div>
                      <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                        {selectedWorkflowReport.title}
                      </h3>
                    </div>

                    <button
                      onClick={() => setSelectedWorkflowReport(null)}
                      style={{
                        background: '#e2e8f0',
                        border: 'none',
                        borderRadius: 8,
                        width: 32,
                        height: 32,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                      }}
                    >
                      <X size={16} color="#475569" />
                    </button>
                  </div>

                  {/* Modal Content */}
                  <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 20 }}>
                    {/* Current Status Banner */}
                    {(() => {
                      const currentNorm = normalizeStatus(selectedWorkflowReport.status);
                      const currentConf = ADMIN_STATUS_CONFIG[currentNorm] || ADMIN_STATUS_CONFIG.SUBMITTED;
                      const transitions = getAvailableTransitions(currentNorm);

                      return (
                        <>
                          <div
                            style={{
                              background: currentConf.bg,
                              border: `1.5px solid ${currentConf.border}`,
                              borderRadius: 12,
                              padding: '14px 18px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                            }}
                          >
                            <div>
                              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: currentConf.color, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                {t('government.ui.current_status')}
                              </div>
                              <div style={{ fontSize: '1.1rem', fontWeight: 800, color: currentConf.color, display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                                {currentConf.icon} {t(`status.${currentNorm}`, { defaultValue: currentConf.label })}
                              </div>
                            </div>

                            <div style={{ textAlign: 'right' }}>
                              <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{t('government.ui.filed_by')}</div>
                              <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#1e293b' }}>
                                {selectedWorkflowReport.reporter_name || t('government.ui.roles.citizen')}
                              </div>
                            </div>
                          </div>

                          {/* Transition Form */}
                          <div style={{ background: '#f8fafc', padding: 18, borderRadius: 12, border: '1px solid #e2e8f0' }}>
                            <div style={{ fontSize: '0.85rem', fontWeight: 800, color: '#0f172a', marginBottom: 12 }}>
                              {t('government.ui.select_transition')}
                            </div>

                            {transitions.length === 0 ? (
                              <div style={{ padding: 12, background: '#fffbeb', borderRadius: 8, color: '#b45309', fontSize: '0.82rem' }}>
                                {t('government.ui.no_transitions', { status: t(`status.${currentNorm}`, { defaultValue: currentConf.label }) })}
                              </div>
                            ) : (
                              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
                                {transitions.map((nextSt) => {
                                  const nextConf = ADMIN_STATUS_CONFIG[nextSt] || ADMIN_STATUS_CONFIG.SUBMITTED;
                                  const isSelected = targetNextStatus === nextSt;

                                  return (
                                    <button
                                      key={nextSt}
                                      type="button"
                                      onClick={() => setTargetNextStatus(nextSt)}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 8,
                                        padding: '9px 16px',
                                        borderRadius: 10,
                                        border: isSelected ? `2px solid ${nextConf.color}` : '1.5px solid #cbd5e1',
                                        background: isSelected ? nextConf.bg : 'white',
                                        color: isSelected ? nextConf.color : '#334155',
                                        fontWeight: isSelected ? 800 : 600,
                                        fontSize: '0.82rem',
                                        cursor: 'pointer',
                                        boxShadow: isSelected ? `0 2px 8px ${nextConf.color}25` : 'none',
                                      }}
                                    >
                                      {nextConf.icon} {t('government.ui.transition_to')}: <strong>{t(`status.${nextSt}`, { defaultValue: nextConf.label })}</strong>
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {/* Department Assignment (if applicable) */}
                            {(targetNextStatus === 'ASSIGNED' || targetNextStatus === 'IN_PROGRESS') && (
                              <div style={{ marginBottom: 14 }}>
                                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: 4 }}>
                                  {t('government.ui.assigned_department_team')}
                                </label>
                                <input
                                  type="text"
                                  placeholder={t('government.department_placeholder')}
                                  value={workflowAssignee}
                                  onChange={(e) => setWorkflowAssignee(e.target.value)}
                                  style={{
                                    width: '100%',
                                    padding: '8px 12px',
                                    borderRadius: 8,
                                    border: '1px solid #cbd5e1',
                                    fontSize: '0.85rem',
                                  }}
                                />
                              </div>
                            )}

                            {/* Resolution photo upload (if resolving) */}
                            {targetNextStatus === 'RESOLVED' && (
                              <div style={{ marginBottom: 14 }}>
                                <label htmlFor="workflow-after-photo" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#047857', marginBottom: 4 }}>
                                  {t('government.ui.resolution_photo_label')}
                                </label>
                                <input
                                  id="workflow-after-photo"
                                  type="file"
                                  accept={IMAGE_INPUT_ACCEPT}
                                  onChange={(e) => {
                                    const input = e.target;
                                    const file = input.files?.[0];
                                    setWorkflowAfterPhoto('');
                                    if (file) readImageFile(file).then(setWorkflowAfterPhoto).catch((err: Error) => { input.value = ''; toast.error(err.message); });
                                  }}
                                  style={{ fontSize: '0.82rem' }}
                                />
                                {safeImageSrc(workflowAfterPhoto) && (
                                  <img src={safeImageSrc(workflowAfterPhoto) ?? undefined} alt="" style={{ display: 'block', marginTop: 8, maxWidth: '100%', maxHeight: 160, borderRadius: 8 }} />
                                )}
                              </div>
                            )}

                            {/* Admin Remark Input */}
                            <div>
                              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: 4 }}>
                                {t('government.ui.official_remark')}
                              </label>
                              <textarea
                                rows={3}
                                placeholder={t('government.ui.transition_remark_placeholder')}
                                value={workflowRemark}
                                onChange={(e) => setWorkflowRemark(e.target.value)}
                                style={{
                                  width: '100%',
                                  padding: '8px 12px',
                                  borderRadius: 8,
                                  border: '1px solid #cbd5e1',
                                  fontSize: '0.85rem',
                                  resize: 'vertical',
                                }}
                              />
                            </div>
                          </div>

                          {/* Priority Update Panel */}
                          <div style={{ background: '#faf5ff', padding: 18, borderRadius: 12, border: '1px solid #e9d5ff' }}>
                            <div style={{ fontSize: '0.85rem', fontWeight: 800, color: '#6b21a8', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                              <AlertTriangle size={15} /> {t('government.ui.update_priority')}
                            </div>

                            {/* Current Priority Badge */}
                            {(() => {
                              const cp = (selectedWorkflowReport.priority || 'MEDIUM') as ComplaintPriority;
                              const cpConf = PRIORITY_CONFIG[cp] || PRIORITY_CONFIG.MEDIUM;
                              return (
                                <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.78rem', color: '#64748b' }}>
                                  {t('government.ui.current')}:
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: cpConf.bg, color: cpConf.color, border: `1px solid ${cpConf.border}`, padding: '2px 8px', borderRadius: 10, fontWeight: 800, fontSize: '0.72rem' }}>
                                    {cp === 'CRITICAL' && <AlertTriangle size={10} />}
                                    {t(`government.ui.priority_names.${cp.toLowerCase()}`)}
                                  </span>
                                </div>
                              );
                            })()}

                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                              {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as ComplaintPriority[]).map((pKey) => {
                                const pConf = PRIORITY_CONFIG[pKey];
                                const isSelected = selectedPriority === pKey;
                                return (
                                  <button
                                    key={pKey}
                                    type="button"
                                    onClick={() => setSelectedPriority(pKey)}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: 6,
                                      padding: '7px 14px',
                                      borderRadius: 10,
                                      border: isSelected ? `2px solid ${pConf.color}` : `1.5px solid ${pConf.border}`,
                                      background: isSelected ? pConf.bg : 'white',
                                      color: pConf.color,
                                      fontWeight: isSelected ? 800 : 600,
                                      fontSize: '0.8rem',
                                      cursor: 'pointer',
                                      boxShadow: isSelected ? `0 2px 8px ${pConf.color}25` : 'none',
                                    }}
                                  >
                                    {pKey === 'CRITICAL' && <AlertTriangle size={12} />}
                                    {t(`government.ui.priority_names.${pKey.toLowerCase()}`)}
                                  </button>
                                );
                              })}
                            </div>

                            <input
                              type="text"
                              placeholder={t('government.ui.optional_priority_remark')}
                              value={priorityRemark}
                              onChange={(e) => setPriorityRemark(e.target.value)}
                              style={{
                                width: '100%',
                                padding: '7px 12px',
                                borderRadius: 8,
                                border: '1px solid #d8b4fe',
                                fontSize: '0.82rem',
                                background: 'white',
                              }}
                            />
                          </div>

                          {/* Department Panel */}
                          <div style={{ background: '#f0f9ff', padding: 18, borderRadius: 12, border: '1px solid #bae6fd' }}>
                            <div style={{ fontSize: '0.85rem', fontWeight: 800, color: '#075985', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                              <Landmark size={15} /> {t('government.ui.department')}
                            </div>

                            <div style={{ fontSize: '0.78rem', color: '#64748b' }}>
                              {t('government.ui.current')}: <strong style={{ color: '#0f172a' }}>{translateDepartment(selectedWorkflowReport.department)}</strong>
                            </div>
                            <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: 2 }}>
                              {t('government.ui.provisional_department_note', { defaultValue: PROVISIONAL_DEPARTMENT_NOTE })}
                            </div>

                            {isDatabaseReportId(selectedWorkflowReport.id) ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                                <select
                                  aria-label={t('government.ui.department')}
                                  value={selectedDepartment}
                                  onChange={(e) => setSelectedDepartment(e.target.value)}
                                  style={{ width: '100%', padding: '7px 12px', borderRadius: 8, border: '1px solid #bae6fd', fontSize: '0.82rem', background: 'white' }}
                                >
                                  <option value="">{t('government.ui.select_department')}</option>
                                  {selectedWorkflowReport.department && !departmentOptions.includes(selectedWorkflowReport.department) && (
                                    <option value=                                    {translateDepartment(selectedWorkflowReport.department)} disabled>
                                      {translateDepartment(selectedWorkflowReport.department)}
                                    </option>
                                  )}
                                  {departmentOptions.map((name) => (
                                    <option key={name} value={name}>{translateDepartment(name)}</option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  placeholder={t('government.ui.department_remark_placeholder')}
                                  value={departmentRemark}
                                  onChange={(e) => setDepartmentRemark(e.target.value)}
                                  style={{ width: '100%', padding: '7px 12px', borderRadius: 8, border: '1px solid #bae6fd', fontSize: '0.82rem', background: 'white' }}
                                />
                                <button
                                  type="button"
                                  onClick={handleUpdateDepartment}
                                  disabled={isUpdatingDepartment || !selectedDepartment || selectedDepartment === selectedWorkflowReport.department}
                                  style={{
                                    alignSelf: 'flex-end',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 6,
                                    padding: '7px 14px',
                                    borderRadius: 8,
                                    border: '1.5px solid #0369a1',
                                    background: 'white',
                                    color: '#075985',
                                    fontWeight: 700,
                                    fontSize: '0.8rem',
                                    cursor: isUpdatingDepartment ? 'not-allowed' : 'pointer',
                                    opacity: isUpdatingDepartment || !selectedDepartment || selectedDepartment === selectedWorkflowReport.department ? 0.6 : 1,
                                  }}
                                >
                                  {isUpdatingDepartment ? <Loader2 size={13} className="animate-spin" /> : <Landmark size={13} />}
                                  {isUpdatingDepartment ? t('government.ui.saving_department') : t('government.ui.save_department')}
                                </button>
                              </div>
                            ) : (
                              <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: 8 }}>
                                {t('government.ui.local_demo_department_note')}
                              </div>
                            )}
                          </div>

                          {/* Complete Status History Log */}
                          <div>
                            <div style={{ fontSize: '0.85rem', fontWeight: 800, color: '#0f172a', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                              <Clock size={15} color="#2563eb" /> {t('government.ui.complete_history')}
                            </div>

                            {(!selectedWorkflowReport.status_history || selectedWorkflowReport.status_history.length === 0) ? (
                              <div style={{ padding: 12, background: '#f8fafc', borderRadius: 8, color: '#64748b', fontSize: '0.8rem' }}>
                                {t('government.ui.no_history_records')}
                              </div>
                            ) : (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 180, overflowY: 'auto', paddingRight: 4 }}>
                                {selectedWorkflowReport.status_history.map((h: ReportStatusHistory, idx: number) => {
                                  const hNorm = normalizeStatus(h.new_status);
                                  const hConf = ADMIN_STATUS_CONFIG[hNorm] || ADMIN_STATUS_CONFIG.SUBMITTED;

                                  return (
                                    <div
                                      key={h.id || idx}
                                      style={{
                                        background: 'white',
                                        border: '1px solid #e2e8f0',
                                        borderRadius: 8,
                                        padding: '8px 12px',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: 2,
                                      }}
                                    >
                                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                        <span
                                          style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 4,
                                            padding: '2px 8px',
                                            borderRadius: 10,
                                            fontSize: '0.72rem',
                                            fontWeight: 800,
                                            background: hConf.bg,
                                            color: hConf.color,
                                          }}
                                        >
                                          {hConf.icon} {t(`status.${hNorm}`, { defaultValue: hConf.label })}
                                        </span>
                                        <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                                          {formatDateTime(h.changed_at)}
                                        </span>
                                      </div>

                                      {h.remark && (
                                        <div style={{ fontSize: '0.78rem', color: '#334155', marginTop: 2 }}>
                                          &ldquo;{h.remark}&rdquo;
                                        </div>
                                      )}

                                      <div style={{ fontSize: '0.7rem', color: '#64748b' }}>
                                        {t('government.ui.updated_by')}: <strong>{h.changed_by_name ? `${h.changed_by_name} (${sanitizeRole(h.changed_by_role)})` : sanitizeRole(h.changed_by_role)}</strong>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  {/* Modal Actions */}
                  <div
                    style={{
                      padding: '16px 24px',
                      borderTop: '1px solid #e2e8f0',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'flex-end',
                      gap: 12,
                      background: '#f8fafc',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedWorkflowReport(null)}
                      disabled={isUpdatingStatus || isUpdatingPriority}
                      style={{
                        padding: '8px 16px',
                        borderRadius: 8,
                        border: '1px solid #cbd5e1',
                        background: 'white',
                        color: '#475569',
                        fontWeight: 700,
                        fontSize: '0.82rem',
                        cursor: 'pointer',
                      }}
                    >
                      {t('government.ui.cancel')}
                    </button>

                    <button
                      type="button"
                      onClick={handleUpdatePriority}
                      disabled={isUpdatingPriority || !selectedPriority}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '8px 16px',
                        borderRadius: 8,
                        border: '1.5px solid #7c3aed',
                        background: isUpdatingPriority ? '#ede9fe' : 'white',
                        color: '#6b21a8',
                        fontWeight: 700,
                        fontSize: '0.82rem',
                        cursor: isUpdatingPriority ? 'not-allowed' : 'pointer',
                        opacity: isUpdatingPriority ? 0.6 : 1,
                      }}
                    >
                      {isUpdatingPriority ? (
                        <>
                          <Loader2 size={13} className="animate-spin" /> {t('government.ui.saving_priority')}
                        </>
                      ) : (
                        <>
                          <AlertTriangle size={13} /> {t('government.ui.save_priority')}
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleUpdateWorkflow}
                      disabled={isUpdatingStatus || !targetNextStatus}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '8px 18px',
                        borderRadius: 8,
                        border: 'none',
                        background: '#2563eb',
                        color: 'white',
                        fontWeight: 800,
                        fontSize: '0.82rem',
                        cursor: isUpdatingStatus || !targetNextStatus ? 'not-allowed' : 'pointer',
                        opacity: isUpdatingStatus || !targetNextStatus ? 0.6 : 1,
                      }}
                    >
                      {isUpdatingStatus ? (
                        <>
                          <Loader2 size={14} className="animate-spin" /> {t('government.ui.saving_transition')}
                        </>
                      ) : (
                        <>
                          <Check size={14} /> {t('government.ui.apply_transition')}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* SECTION 2: Pending Issue Verifications (Preserved from original code) */}
            <div className="civic-card" style={{ padding: 24, overflowX: 'auto', marginBottom: 40 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                <h2 style={{ fontSize: '1.2rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Search size={20} color="#1a4fa0" /> {t('government.ui.pending_verifications')}
                  {unverifiedReports.length > 0 && (
                    <span style={{ background: '#ef4444', color: 'white', fontSize: '0.75rem', padding: '2px 8px', borderRadius: 12 }}>
                      {unverifiedReports.length}
                    </span>
                  )}
                </h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.9rem', color: '#475569', fontWeight: 600 }}>
                  <label>{t('government.ui.approval_threshold')}</label>
                  <input
                    type="number"
                    min="1"
                    value={approvalThreshold}
                    onChange={(e) => setApprovalThreshold(parseInt(e.target.value) || 1)}
                    style={{ width: 50, padding: '4px 8px', borderRadius: 6, border: '1px solid #cbd5e1', textAlign: 'center' }}
                  />
                </div>
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: '#475569' }}>{t('government.ui.issue')}</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: '#475569' }}>{t('government.ui.description')}</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: '#475569' }}>{t('government.ui.reports')}</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: '#475569' }}>{t('government.ui.action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {unverifiedReports.map(r => (
                    <tr key={r.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '16px 16px', fontWeight: 600 }}>
                        <div style={{ color: '#0f172a' }}>{r.title}</div>
                        <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: 2, textTransform: 'capitalize' }}>
                          {translateCategory(r.category)}
                        </div>
                      </td>
                      <td style={{ padding: '16px 16px', color: '#475569', fontSize: '0.9rem', maxWidth: 300 }}>
                        <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {r.description}
                        </div>
                        {safeImageSrc(r.photo_url) && (
                          <a href={safeImageSrc(r.photo_url) ?? undefined} target="_blank" rel="noreferrer" style={{ fontSize: '0.75rem', color: '#3b82f6', display: 'flex', alignItems: 'center', gap: 4, marginTop: 4 }}>
                            <Camera size={12} /> {t('government.ui.view_photo')}
                          </a>
                        )}
                      </td>
                      <td style={{ padding: '16px 16px', color: '#64748b' }}>
                        <div style={{ fontWeight: 700, color: (r.report_count || 1) >= approvalThreshold ? '#10b981' : '#f59e0b', fontSize: '1.1rem' }}>
                          {r.report_count || 1} / {approvalThreshold}
                        </div>
                        <div style={{ fontSize: '0.75rem' }}>{t('government.ui.users')}</div>
                      </td>
                      <td style={{ padding: '16px 16px' }}>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button 
                            onClick={() => handleVerifyReport(r.id, true)} 
                            disabled={(r.report_count || 1) < approvalThreshold}
                            title={(r.report_count || 1) < approvalThreshold ? t('government.ui.messages.approval_threshold_title', { count: approvalThreshold }) : ''}
                            style={{
                              background: (r.report_count || 1) >= approvalThreshold ? '#10b981' : '#94a3b8', 
                              color: 'white', border: 'none', padding: '6px 14px',
                              borderRadius: 6, cursor: (r.report_count || 1) >= approvalThreshold ? 'pointer' : 'not-allowed', 
                              fontSize: '0.8rem', fontWeight: 'bold'
                            }}
                          >
                            {t('government.ui.approve')}
                          </button>
                          <button onClick={() => { if(confirm(t('government.ui.messages.confirm_report_rejection'))) handleVerifyReport(r.id, false); }} style={{
                            background: '#ef4444', color: 'white', border: 'none', padding: '6px 14px',
                            borderRadius: 6, cursor: 'pointer', fontSize: '0.8rem', fontWeight: 'bold'
                          }}>
                            {t('government.ui.reject')}
                          </button>
                          {SHOW_VIDEO_CALL && (
                            <button onClick={() => {
                              toast.success(t('government.ui.messages.sms_sent'));
                              window.open(`/video-call?room=cc-report-${r.id}-${Date.now()}`, '_blank');
                            }} style={{
                              background: '#8b5cf6', color: 'white', border: 'none', padding: '6px 14px',
                              borderRadius: 6, cursor: 'pointer', fontSize: '0.8rem', fontWeight: 'bold',
                              display: 'flex', alignItems: 'center', gap: 4
                            }}>
                              <Video size={14} /> {t('government.ui.call')}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {unverifiedReports.length === 0 && (
                    <tr>
                      <td colSpan={4} style={{ padding: 20, textAlign: 'center', color: '#64748b' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                          <CheckCircle size={16} /> {t('government.ui.no_pending_verifications')}
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* SECTION: Administrative Insights & Analytics */}
            <div className="civic-card" style={{ padding: 24, marginBottom: 40 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
                <div>
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
                    <BarChart2 size={20} color="#2563eb" /> {t('government.ui.analytics_title')}
                  </h2>
                  <p style={{ fontSize: '0.82rem', color: '#64748b', margin: '4px 0 0' }}>
                    {t('government.ui.analytics_subtitle')}
                  </p>
                </div>
              </div>

              {/* KPI Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16, marginBottom: 24 }}>
                {(() => {
                  const s = analyticsData?.summary;
                  if (!s) return [];
                  const total = s.total;
                  const active = s.active;
                  const resolved = s.resolved;
                  const critical = s.critical;
                  const resolutionRate = total > 0 ? s.resolutionRate : 0;
                  const avgResolutionHours = s.avgResolutionHours;
                  const formatAvgTime = (hours: number | null) => {
                    if (hours == null) return { value: 'N/A', unit: '', context: t('analytics.kpi.no_resolved') };
                    if (hours >= 24) return { value: (hours / 24).toFixed(1), unit: t('analytics.kpi.days'), context: t('analytics.kpi.from_submission') };
                    return { value: hours.toFixed(1), unit: t('analytics.kpi.hours'), context: t('analytics.kpi.from_submission') };
                  };
                  const avgTime = formatAvgTime(avgResolutionHours);
                  return [
                    { title: t('analytics.kpi.total'), value: total.toLocaleString(), unit: '', context: total === 0 ? t('analytics.kpi.no_registered') : t('analytics.kpi.all_registered') },
                    { title: t('analytics.kpi.active'), value: active.toLocaleString(), unit: '', context: total === 0 ? t('analytics.kpi.no_backlog') : t('analytics.kpi.active_context') },
                    { title: t('analytics.kpi.resolved'), value: resolved.toLocaleString(), unit: '', context: total === 0 ? t('analytics.kpi.none_closed') : t('analytics.kpi.successfully_completed') },
                    { title: t('analytics.kpi.critical'), value: critical.toLocaleString(), unit: '', context: total === 0 ? t('analytics.kpi.no_critical') : critical > 0 ? t('analytics.kpi.immediate_action') : t('analytics.kpi.no_critical_hazards') },
                    { title: t('analytics.kpi.resolution_rate'), value: `${resolutionRate}`, unit: '%', context: total === 0 ? t('analytics.kpi.no_rate') : t('analytics.kpi.resolved_count', { resolved, total }) },
                    { title: t('analytics.kpi.average_time'), value: avgTime.value, unit: avgTime.unit, context: avgTime.context },
                  ].map((kpi, idx) => (
                    <div key={idx} className="civic-card" style={{ padding: '20px 24px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 12, boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                      <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>{kpi.title}</div>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, marginBottom: 4 }}>
                        <span style={{ fontSize: '2rem', fontWeight: 900, color: '#0f172a', lineHeight: 1 }}>{kpi.value}</span>
                        {kpi.unit && <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>{kpi.unit}</span>}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: '#94a3b8', lineHeight: 1.4 }}>{kpi.context}</div>
                    </div>
                  ));
                })()}
              </div>

              {/* Filter Bar */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', marginBottom: 24, padding: 16, background: '#f8fafc', borderRadius: 10, border: '1px solid #e2e8f0' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 160 }}>
                  <label style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>{t('analytics.filters.category')}</label>
                  <select value={filterCategory} onChange={(e) => { setFilterCategory(e.target.value); applyAnalyticsFilters(); }} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: '0.85rem', background: 'white' }}>
                    <option value="all">{t('analytics.filters.all_categories')}</option>
                    <option value="pothole">{t('report.categories.pothole')}</option>
                    <option value="streetlight">{t('report.categories.streetlight')}</option>
                    <option value="water">{t('report.categories.water')}</option>
                    <option value="sewage">{t('report.categories.sewage')}</option>
                    <option value="garbage">{t('report.categories.garbage')}</option>
                    <option value="other">{t('report.categories.other')}</option>
                  </select>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 180 }}>
                  <label style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>{t('analytics.filters.department')}</label>
                  <select value={filterDepartment} onChange={(e) => { setFilterDepartment(e.target.value); applyAnalyticsFilters(); }} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: '0.85rem', background: 'white' }}>
                    <option value="all">{t('analytics.filters.all_departments')}</option>
                    {(() => {
                      const depts = analyticsData?.byDepartment || [];
                      return depts.map(d => <option key={d.department} value={d.department}>{translateDepartment(d.department)} ({d.count})</option>);
                    })()}
                  </select>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 140 }}>
                  <label style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>{t('analytics.filters.priority')}</label>
                  <select value={filterPriority} onChange={(e) => { setFilterPriority(e.target.value); applyAnalyticsFilters(); }} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: '0.85rem', background: 'white' }}>
                    <option value="all">{t('analytics.filters.all_priorities')}</option>
                    <option value="CRITICAL">{t('government.ui.priority_names.critical')}</option>
                    <option value="HIGH">{t('government.ui.priority_names.high')}</option>
                    <option value="MEDIUM">{t('government.ui.priority_names.medium')}</option>
                    <option value="LOW">{t('government.ui.priority_names.low')}</option>
                  </select>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 160 }}>
                  <label style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>{t('analytics.filters.status')}</label>
                  <select value={filterStatus} onChange={(e) => { setFilterStatus(e.target.value); applyAnalyticsFilters(); }} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: '0.85rem', background: 'white' }}>
                    <option value="all">{t('analytics.filters.all_statuses')}</option>
                    <option value="SUBMITTED">{t('status.SUBMITTED')}</option>
                    <option value="UNDER_REVIEW">{t('status.UNDER_REVIEW')}</option>
                    <option value="VERIFIED">{t('status.VERIFIED')}</option>
                    <option value="ASSIGNED">{t('status.ASSIGNED')}</option>
                    <option value="IN_PROGRESS">{t('status.IN_PROGRESS')}</option>
                    <option value="RESOLVED">{t('status.RESOLVED')}</option>
                    <option value="REJECTED">{t('status.REJECTED')}</option>
                  </select>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 140 }}>
                  <label style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>{t('analytics.filters.start_date')}</label>
                  <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: '0.85rem' }} />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 140 }}>
                  <label style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>{t('analytics.filters.end_date')}</label>
                  <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: '0.85rem' }} />
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button onClick={() => { applyDatePreset('7d'); setTimeout(applyAnalyticsFilters, 0); }} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: 'white', fontSize: '0.75rem', fontWeight: 600, color: '#475569', cursor: 'pointer' }}>{t('analytics.filters.last_7_days')}</button>
                  <button onClick={() => { applyDatePreset('30d'); setTimeout(applyAnalyticsFilters, 0); }} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: 'white', fontSize: '0.75rem', fontWeight: 600, color: '#475569', cursor: 'pointer' }}>{t('analytics.filters.last_30_days')}</button>
                  <button onClick={() => { applyDatePreset('90d'); setTimeout(applyAnalyticsFilters, 0); }} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: 'white', fontSize: '0.75rem', fontWeight: 600, color: '#475569', cursor: 'pointer' }}>{t('analytics.filters.last_90_days')}</button>
                  <button onClick={() => { applyDatePreset('month'); setTimeout(applyAnalyticsFilters, 0); }} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: 'white', fontSize: '0.75rem', fontWeight: 600, color: '#475569', cursor: 'pointer' }}>{t('analytics.filters.this_month')}</button>
                  <button onClick={() => { applyDatePreset('all'); setTimeout(applyAnalyticsFilters, 0); }} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: 'white', fontSize: '0.75rem', fontWeight: 600, color: '#475569', cursor: 'pointer' }}>{t('analytics.filters.all_time')}</button>
                  <button onClick={resetAnalyticsFilters} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #ef4444', background: '#fef2f2', fontSize: '0.75rem', fontWeight: 700, color: '#ef4444', cursor: 'pointer' }}>
                    <RefreshCw size={12} style={{ marginRight: 4 }} /> {t('analytics.filters.reset')}
                  </button>
                </div>
              </div>

              {/* Charts */}
              <AdminAnalyticsCharts data={analyticsData} loading={analyticsLoading} error={analyticsError} />

            </div>

            {currentSession?.permissions.includes('alerts.manage') && <AlertManager />}

            {currentSession?.permissions.includes('budget.update_spent') && (
              <BudgetManager canManage={currentSession.permissions.includes('budget.manage')} />
            )}

            {currentSession?.permissions.includes('feedback.review') && <FeedbackReview />}

            {/* SECTION 3: Registered Users (Preserved from original code) */}
            <div className="civic-card" style={{ padding: 24, overflowX: 'auto' }}>
              <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: 20, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Users size={20} color="#1a4fa0" /> {t('government.ui.registered_users')}
              </h2>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: '#475569' }}>{t('government.ui.name')}</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: '#475569' }}>{t('government.ui.email')}</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: '#475569' }}>{t('government.ui.role')}</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: '#475569' }}>{t('government.ui.action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map(u => (
                    <tr key={u.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '16px 16px', fontWeight: 500 }}>{u.full_name}</td>
                      <td style={{ padding: '16px 16px', color: '#64748b' }}>{u.email}</td>
                      <td style={{ padding: '16px 16px' }}>
                        <span style={{
                          background: u.role === 'admin' ? '#fef08a' : (u.role === 'government' ? '#bfdbfe' : '#dcfce3'),
                          color: u.role === 'admin' ? '#854d0e' : (u.role === 'government' ? '#1e40af' : '#166534'),
                          padding: '4px 10px', borderRadius: 12, fontSize: '0.75rem', fontWeight: 700,
                          textTransform: 'uppercase'
                        }}>
                          {sanitizeRole(u.role)}
                        </span>
                      </td>
                      <td style={{ padding: '16px 16px' }}>
                        {u.role !== 'admin' && (
                          <button onClick={() => handleRemoveUser(u.id)} style={{
                            background: '#ef4444', color: 'white', border: 'none', padding: '6px 14px',
                            borderRadius: 6, cursor: 'pointer', fontSize: '0.8rem', fontWeight: 'bold',
                            transition: 'background 0.2s'
                          }}
                          onMouseEnter={e => e.currentTarget.style.background = '#dc2626'}
                          onMouseLeave={e => e.currentTarget.style.background = '#ef4444'}
                          >
                            {t('government.ui.remove_user')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {users.length === 0 && (
                    <tr>
                      <td colSpan={4} style={{ padding: 20, textAlign: 'center', color: '#64748b' }}>{t('government.ui.no_registered_users')}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>
    </>
  );
}
