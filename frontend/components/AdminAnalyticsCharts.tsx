'use client';

import React from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
  ChartOptions,
} from 'chart.js';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import { useTranslation } from 'react-i18next';
import {
  BarChart3,
  PieChart,
  Activity,
  Building2,
  TrendingUp,
  Inbox,
  AlertTriangle,
} from 'lucide-react';
import { AnalyticsData } from '@/lib/api';

// Register required Chart.js components
ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

interface AdminAnalyticsChartsProps {
  data: AnalyticsData | null;
  loading: boolean;
  error?: string | null;
}

export default function AdminAnalyticsCharts({
  data,
  loading,
  error,
}: AdminAnalyticsChartsProps) {
  const { t } = useTranslation();
  // If loading skeleton
  if (loading) {
    return (
      <div style={{ marginBottom: 36 }}>
        <div style={{ marginBottom: 16 }}>
          <div style={{ width: 220, height: 22, background: '#e2e8f0', borderRadius: 6 }} className="animate-pulse" />
          <div style={{ width: 340, height: 14, background: '#f1f5f9', borderRadius: 4, marginTop: 6 }} className="animate-pulse" />
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))',
            gap: 20,
          }}
        >
          {[0, 1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              style={{
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: 14,
                padding: 24,
                minHeight: 320,
                gridColumn: idx === 4 ? '1 / -1' : undefined,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 20 }}>
                <div style={{ width: 140, height: 16, background: '#e2e8f0', borderRadius: 4 }} className="animate-pulse" />
                <div style={{ width: 24, height: 24, borderRadius: 6, background: '#f1f5f9' }} className="animate-pulse" />
              </div>
              <div style={{ width: '100%', height: 220, background: '#f8fafc', borderRadius: 10 }} className="animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  // If error
  if (error) {
    return null; // Error banner is already displayed by KPI section
  }

  // Check if completely empty database
  const totalComplaints = data?.summary?.total ?? 0;
  const filters = data?.filters;
  const hasActiveFilters = filters ? Object.keys(filters).some(k => (filters as Record<string, unknown>)[k]) : false;
  if (!data || totalComplaints === 0) {
    return (
      <div
        className="civic-card"
        style={{
          padding: '48px 24px',
          textAlign: 'center',
          marginBottom: 36,
          background: '#ffffff',
          borderRadius: 14,
          border: '1px dashed #cbd5e1',
        }}
      >
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: '50%',
            background: '#f1f5f9',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 16px',
            color: '#64748b',
          }}
        >
          <Inbox size={28} />
        </div>
        <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: '#1e293b', margin: 0 }}>
          {hasActiveFilters ? t('analytics.no_filter_matches') : t('analytics.no_data')}
        </h3>
        <p style={{ color: '#64748b', fontSize: '0.88rem', maxWidth: 440, margin: '8px auto 0' }}>
          {hasActiveFilters
            ? t('analytics.adjust_filters')
            : t('analytics.data_will_appear')}
        </p>
      </div>
    );
  }

  // ── 1. Category Chart Data ────────────────────────────────────────────────
  const categoryLabelsMap: Record<string, string> = {
    pothole: t('report.categories.pothole'),
    streetlight: t('report.categories.streetlight'),
    water: t('report.categories.water'),
    sewage: t('report.categories.sewage'),
    garbage: t('report.categories.garbage'),
    other: t('government.ui.category_labels.other'),
  };
  const categoryKeys = ['pothole', 'streetlight', 'water', 'sewage', 'garbage', 'other'];
  const categoryLabels = categoryKeys.map((k) => categoryLabelsMap[k] || k);
  const categoryCounts = categoryKeys.map((k) => data.byCategory?.[k] || 0);

  const categoryChartData = {
    labels: categoryLabels,
    datasets: [
      {
        label: t('analytics.complaints'),
        data: categoryCounts,
        backgroundColor: [
          'rgba(37, 99, 235, 0.85)',   // Blue
          'rgba(245, 158, 11, 0.85)',  // Amber
          'rgba(6, 182, 212, 0.85)',   // Cyan
          'rgba(147, 51, 234, 0.85)',  // Purple
          'rgba(16, 185, 129, 0.85)',  // Emerald
          'rgba(100, 116, 139, 0.85)', // Slate
        ],
        borderColor: [
          '#1d4ed8',
          '#d97706',
          '#0891b2',
          '#7e22ce',
          '#059669',
          '#475569',
        ],
        borderWidth: 1.5,
        borderRadius: 6,
        maxBarThickness: 36,
      },
    ],
  };

  const categoryOptions: ChartOptions<'bar'> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (ctx) => ` ${t('analytics.complaints')}: ${ctx.parsed.y}`,
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { font: { size: 11, weight: 600 } },
      },
      y: {
        beginAtZero: true,
        ticks: { stepSize: 1, precision: 0 },
        grid: { color: '#f1f5f9' },
      },
    },
  };

  // ── 2. Status Chart Data (Doughnut) ──────────────────────────────────────
  const statusKeys = ['SUBMITTED', 'UNDER_REVIEW', 'VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'REJECTED'];
  const statusRawCounts = statusKeys.map((k) => data.byStatus?.[k] || 0);

  // Filter out zero statuses for doughnut cleanliness unless all are zero
  const nonZeroStatusIndices = statusRawCounts
    .map((c, i) => (c > 0 ? i : -1))
    .filter((i) => i !== -1);
  const activeStatusIndices = nonZeroStatusIndices.length > 0 ? nonZeroStatusIndices : statusKeys.map((_, i) => i);

  const statusColors = [
    '#3b82f6', // Submitted (Blue)
    '#f59e0b', // Under Review (Amber)
    '#06b6d4', // Verified (Cyan)
    '#a855f7', // Assigned (Purple)
    '#6366f1', // In Progress (Indigo)
    '#10b981', // Resolved (Emerald)
    '#ef4444', // Rejected (Red)
  ];

  const statusChartData = {
    labels: activeStatusIndices.map((i) => t(`status.${statusKeys[i]}`)),
    datasets: [
      {
        data: activeStatusIndices.map((i) => statusRawCounts[i]),
        backgroundColor: activeStatusIndices.map((i) => statusColors[i]),
        borderColor: '#ffffff',
        borderWidth: 2,
        hoverOffset: 6,
      },
    ],
  };

  const statusOptions: ChartOptions<'doughnut'> = {
    responsive: true,
    maintainAspectRatio: false,
    cutout: '62%',
    plugins: {
      legend: {
        position: 'right' as const,
        labels: { boxWidth: 12, padding: 10, font: { size: 11, weight: 600 } },
      },
      tooltip: {
        callbacks: {
          label: (ctx) => {
            const val = ctx.parsed;
            const pct = totalComplaints > 0 ? ((val / totalComplaints) * 100).toFixed(1) : '0';
            return ` ${ctx.label}: ${val} (${pct}%)`;
          },
        },
      },
    },
  };

  // ── 3. Priority Chart Data ────────────────────────────────────────────────
  const priorityKeys = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
  const priorityLabels = priorityKeys.map((priority) => t(`government.ui.priority_names.${priority.toLowerCase()}`));
  const priorityCounts = priorityKeys.map((p) => data.byPriority?.[p] || 0);
  const priorityColors = [
    'rgba(239, 68, 68, 0.85)',   // Critical (Red)
    'rgba(249, 115, 22, 0.85)',  // High (Orange)
    'rgba(59, 130, 246, 0.85)',  // Medium (Blue)
    'rgba(100, 116, 139, 0.85)', // Low (Slate)
  ];
  const priorityBorders = ['#dc2626', '#ea580c', '#2563eb', '#475569'];

  const priorityChartData = {
    labels: priorityLabels,
    datasets: [
      {
        label: t('analytics.complaints'),
        data: priorityCounts,
        backgroundColor: priorityColors,
        borderColor: priorityBorders,
        borderWidth: 1.5,
        borderRadius: 6,
        maxBarThickness: 42,
      },
    ],
  };

  const priorityOptions: ChartOptions<'bar'> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (ctx) => ` ${ctx.label} ${t('government.ui.priority_suffix')}: ${ctx.parsed.y}`,
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { font: { size: 11, weight: 700 } },
      },
      y: {
        beginAtZero: true,
        ticks: { stepSize: 1, precision: 0 },
        grid: { color: '#f1f5f9' },
      },
    },
  };

  // ── 4. Department Distribution (Horizontal Bar) ──────────────────────────
  const depts = data.byDepartment || [];
  const departmentKeys: Record<string, string> = {
    'Roads & Infrastructure': 'government.ui.departments.roads',
    Electricity: 'government.ui.departments.electricity',
    'Water Supply': 'government.ui.departments.water',
    'Drainage & Sewage': 'government.ui.departments.drainage',
    'Waste Management': 'government.ui.departments.waste',
    Other: 'government.ui.departments.other',
  };
  const deptLabels = depts.length > 0
    ? depts.map((d) => departmentKeys[d.department] ? t(departmentKeys[d.department], { defaultValue: d.department }) : d.department)
    : [t('analytics.unassigned')];
  const deptCounts = depts.length > 0 ? depts.map((d) => d.count) : [0];

  const deptChartData = {
    labels: deptLabels,
    datasets: [
      {
        label: t('analytics.assigned_complaints'),
        data: deptCounts,
        backgroundColor: 'rgba(79, 70, 229, 0.85)', // Indigo
        borderColor: '#4338ca',
        borderWidth: 1.5,
        borderRadius: 6,
        maxBarThickness: 24,
      },
    ],
  };

  const deptOptions: ChartOptions<'bar'> = {
    indexAxis: 'y' as const,
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (ctx) => ` ${t('analytics.complaints')}: ${ctx.parsed.x}`,
        },
      },
    },
    scales: {
      x: {
        beginAtZero: true,
        ticks: { stepSize: 1, precision: 0 },
        grid: { color: '#f1f5f9' },
      },
      y: {
        grid: { display: false },
        ticks: { font: { size: 11, weight: 600 } },
      },
    },
  };

  // ── 5. Complaints Over Time (Line / Area Chart) ───────────────────────────
  const overTimeData = data.overTime || [];
  const timeLabels = overTimeData.length > 0 ? overTimeData.map((d) => d.date) : [t('analytics.no_data_label')];
  const timeCounts = overTimeData.length > 0 ? overTimeData.map((d) => d.count) : [0];
  const granularityKey = data.granularity ? `analytics.granularities.${data.granularity}` : 'analytics.timeline';
  const granularityLabel = t(granularityKey, { defaultValue: data.granularity || t('analytics.timeline') });

  const overTimeChartData = {
    labels: timeLabels,
    datasets: [
      {
        label: t('analytics.new_complaints'),
        data: timeCounts,
        borderColor: '#2563eb',
        backgroundColor: 'rgba(37, 99, 235, 0.12)',
        fill: true,
        tension: 0.35,
        pointBackgroundColor: '#2563eb',
        pointBorderColor: '#ffffff',
        pointBorderWidth: 2,
        pointRadius: 4,
        pointHoverRadius: 6,
      },
    ],
  };

  const overTimeOptions: ChartOptions<'line'> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (ctx) => ` ${t('analytics.complaints')}: ${ctx.parsed.y}`,
        },
      },
    },
    scales: {
      x: {
        grid: { color: '#f8fafc' },
        ticks: { font: { size: 11 } },
      },
      y: {
        beginAtZero: true,
        ticks: { stepSize: 1, precision: 0 },
        grid: { color: '#f1f5f9' },
      },
    },
  };

  return (
    <div style={{ marginBottom: 36 }}>
      {/* Section Header */}
      <div style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
          <BarChart3 size={22} color="#1a4fa0" /> {t('analytics.title')}
        </h2>
        <p style={{ fontSize: '0.84rem', color: '#64748b', margin: '3px 0 0' }}>
          {t('analytics.subtitle')}
        </p>
      </div>

      {/* Grid: 2 columns on desktop, 1 on mobile */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))',
          gap: 20,
        }}
      >
        {/* CHART 1: Complaints by Category */}
        <div
          className="civic-card"
          style={{
            background: '#ffffff',
            borderRadius: 14,
            padding: '20px 22px',
            border: '1px solid #e2e8f0',
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
            <div>
              <h3 style={{ fontSize: '0.95rem', fontWeight: 800, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
                <BarChart3 size={16} color="#2563eb" /> {t('analytics.category_title')}
              </h3>
              <p style={{ fontSize: '0.75rem', color: '#64748b', margin: '2px 0 0' }}>
                {t('analytics.category_subtitle')}
              </p>
            </div>
            <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#2563eb', background: '#eff6ff', padding: '3px 8px', borderRadius: 6 }}>
              {t('analytics.bar_chart')}
            </span>
          </div>
          <div style={{ height: 260, position: 'relative' }}>
            <Bar data={categoryChartData} options={categoryOptions} />
          </div>
        </div>

        {/* CHART 2: Complaints by Status */}
        <div
          className="civic-card"
          style={{
            background: '#ffffff',
            borderRadius: 14,
            padding: '20px 22px',
            border: '1px solid #e2e8f0',
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
            <div>
              <h3 style={{ fontSize: '0.95rem', fontWeight: 800, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
                <PieChart size={16} color="#059669" /> {t('analytics.status_title')}
              </h3>
              <p style={{ fontSize: '0.75rem', color: '#64748b', margin: '2px 0 0' }}>
                {t('analytics.status_subtitle')}
              </p>
            </div>
            <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#059669', background: '#ecfdf5', padding: '3px 8px', borderRadius: 6 }}>
              {t('analytics.doughnut_chart')}
            </span>
          </div>
          <div style={{ height: 260, position: 'relative' }}>
            <Doughnut data={statusChartData} options={statusOptions} />
          </div>
        </div>

        {/* CHART 3: Complaints by Priority */}
        <div
          className="civic-card"
          style={{
            background: '#ffffff',
            borderRadius: 14,
            padding: '20px 22px',
            border: '1px solid #e2e8f0',
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
            <div>
              <h3 style={{ fontSize: '0.95rem', fontWeight: 800, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
                <Activity size={16} color="#dc2626" /> {t('analytics.priority_title')}
              </h3>
              <p style={{ fontSize: '0.75rem', color: '#64748b', margin: '2px 0 0' }}>
                {t('analytics.priority_subtitle')}
              </p>
            </div>
            <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#dc2626', background: '#fef2f2', padding: '3px 8px', borderRadius: 6 }}>
              {t('analytics.priority_tiers')}
            </span>
          </div>
          <div style={{ height: 260, position: 'relative' }}>
            <Bar data={priorityChartData} options={priorityOptions} />
          </div>
        </div>

        {/* CHART 4: Complaints by Department */}
        <div
          className="civic-card"
          style={{
            background: '#ffffff',
            borderRadius: 14,
            padding: '20px 22px',
            border: '1px solid #e2e8f0',
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
            <div>
              <h3 style={{ fontSize: '0.95rem', fontWeight: 800, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
                <Building2 size={16} color="#4338ca" /> {t('analytics.department_title')}
              </h3>
              <p style={{ fontSize: '0.75rem', color: '#64748b', margin: '2px 0 0' }}>
                {t('analytics.department_subtitle')}
              </p>
            </div>
            <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#4338ca', background: '#e0e7ff', padding: '3px 8px', borderRadius: 6 }}>
              {t('analytics.department_load')}
            </span>
          </div>
          <div style={{ height: 260, position: 'relative' }}>
            <Bar data={deptChartData} options={deptOptions} />
          </div>
        </div>

        {/* CHART 5: Complaints Over Time (Full Width) */}
        <div
          className="civic-card"
          style={{
            background: '#ffffff',
            borderRadius: 14,
            padding: '20px 22px',
            border: '1px solid #e2e8f0',
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
            display: 'flex',
            flexDirection: 'column',
            gridColumn: '1 / -1',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h3 style={{ fontSize: '0.95rem', fontWeight: 800, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
                <TrendingUp size={16} color="#2563eb" /> {t('analytics.timeline_title')}
              </h3>
              <p style={{ fontSize: '0.75rem', color: '#64748b', margin: '2px 0 0' }}>
                {t('analytics.timeline_subtitle', { granularity: granularityLabel })}
              </p>
            </div>
            <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#2563eb', background: '#eff6ff', padding: '3px 8px', borderRadius: 6 }}>
              {t('analytics.area_chart')}
            </span>
          </div>
          <div style={{ height: 260, position: 'relative' }}>
            <Line data={overTimeChartData} options={overTimeOptions} />
          </div>
        </div>
      </div>
    </div>
  );
}
