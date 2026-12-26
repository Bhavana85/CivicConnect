'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { BUDGET_CHANNEL } from '@/lib/features';
import { getBudgetSummary, getBudgetYears } from '@/lib/api';
import SampleDataNotice from '@/components/SampleDataNotice';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';
import { 
  BarChart2, Banknote, TrendingDown, TrendingUp, Calendar, 
  PieChart, ClipboardList, CheckCircle2, AlertTriangle, AlertCircle 
} from 'lucide-react';

ChartJS.register(CategoryScale, LinearScale, BarElement, ArcElement, Title, Tooltip, Legend);

const BUDGET_DATA: { id: number; department: string; allocated: number; spent: number; category: string }[] = [];

const DEPT_COLORS = [
  '#1a4fa0', '#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444',
];

// The same rounding in the totals and in each row, so the rows add up to the total.
function fmtCrore(crore: number, unit: string) {
  return `₹${Number(crore.toFixed(2)).toLocaleString('en-IN')} ${unit}`;
}

function pct(spent: number, allocated: number) {
  return Math.round((spent / allocated) * 100);
}

export default function BudgetDashboard() {
  const { t } = useTranslation();
  const crore = t('budgetPage.crore');
  const fmt = (value: number) => fmtCrore(value, crore);
  const [selectedDept, setSelectedDept] = useState<string>('all');
  const [budgetData, setBudgetData] = useState(BUDGET_DATA);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [years, setYears] = useState<number[]>([]);
  const [year, setYear] = useState<number | null>(null);

  const loadBudget = useCallback(async (wanted: number | null) => {
    try {
      const known = (await getBudgetYears()).data.years || [];
      const shown = wanted ?? known[0] ?? new Date().getFullYear();
      const res = await getBudgetSummary(shown);
      setYears(known);
      setYear(shown);
      setBudgetData((res.data.departments || []).map((d, i) => ({
        id: i + 1,
        department: d.department,
        allocated: parseFloat(String(d.total_allocated)) / 10000000,
        spent: parseFloat(String(d.total_spent)) / 10000000,
        category: d.department,
      })));
    } catch {
      // A failed request is an error, never an empty or invented budget.
      setBudgetData([]);
      setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBudget(null);
  }, [loadBudget]);

  // Totals and charts follow an import confirmed in another tab.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return undefined;
    const channel = new BroadcastChannel(BUDGET_CHANNEL);
    channel.onmessage = () => { loadBudget(year); };
    return () => channel.close();
  }, [loadBudget, year]);

  const retryBudget = () => {
    setIsLoading(true);
    setLoadError(false);
    loadBudget(year);
  };

  const yearLabel = (y: number) => `${y}–${String((y + 1) % 100).padStart(2, '0')}`;

  const filtered = selectedDept === 'all'
    ? budgetData
    : budgetData.filter((d) => d.department === selectedDept);

  const totalAllocated = filtered.reduce((s, d) => s + d.allocated, 0);
  const totalSpent     = filtered.reduce((s, d) => s + d.spent, 0);
  const overallPct     = totalAllocated > 0 ? pct(totalSpent, totalAllocated) : 0;

  // Bar chart data
  const barData = {
    labels: filtered.map((d) => d.department),
    datasets: [
      {
        label: t('budget.allocated'),
        data: filtered.map((d) => d.allocated),
        backgroundColor: 'rgba(26, 79, 160, 0.85)',
        borderRadius: 6,
        borderSkipped: false,
      },
      {
        label: t('budget.spent'),
        data: filtered.map((d) => d.spent),
        backgroundColor: 'rgba(16, 185, 129, 0.85)',
        borderRadius: 6,
        borderSkipped: false,
      },
    ],
  };

  const barOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top' as const,
        labels: {
          usePointStyle: true,
          padding: 20,
          font: { size: 13, weight: 'bold' as const },
        },
      },
      tooltip: {
        callbacks: {
          label: (ctx: any) => ` ${ctx.dataset.label}: ₹${ctx.raw} ${crore}`,
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { font: { size: 11 } },
      },
      y: {
        grid: { color: 'rgba(0,0,0,0.05)' },
        ticks: {
          callback: (v: any) => `₹${v} ${crore}`,
          font: { size: 11 },
        },
      },
    },
  };

  // Doughnut chart
  const doughnutData = {
    labels: budgetData.map((d) => d.department),
    datasets: [
      {
        data: budgetData.map((d) => d.allocated),
        backgroundColor: DEPT_COLORS,
        borderWidth: 2,
        borderColor: '#fff',
        hoverOffset: 8,
      },
    ],
  };

  const doughnutOptions = {
    responsive: true,
    maintainAspectRatio: false,
    cutout: '65%',
    plugins: {
      legend: {
        position: 'right' as const,
        labels: {
          usePointStyle: true,
          padding: 14,
          font: { size: 11 },
        },
      },
      tooltip: {
        callbacks: {
          label: (ctx: any) => ` ₹${ctx.raw} ${crore} (${Math.round((ctx.raw / totalAllocated) * 100)}%)`,
        },
      },
    },
  };

  return (
    <div className="page-container" style={{ paddingTop: 24, paddingBottom: 48 }}>
      {/* Header */}
      <div className="page-header animate-fade-in-up" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <BarChart2 size={28} /> {t('budget.title')}
          </h1>
          <p className="page-subtitle">{t('budget.subtitle')}</p>
          <p className="page-subtitle">{t('budget.data_notice')}</p>
        </div>
        {years.length > 1 && year !== null && (
          <label className="form-label" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {t('budget.fiscalYear')}
            <select id="budget-year" className="form-input" value={year}
              onChange={(e) => { setSelectedDept('all'); loadBudget(Number(e.target.value)); }}>
              {years.map((y) => <option key={y} value={y}>{yearLabel(y)}</option>)}
            </select>
          </label>
        )}
      </div>

      {isLoading ? (
        <div role="status" className="civic-card" style={{ padding: 32, color: 'var(--text-secondary)' }}>
          {t('common.loading')}
        </div>
      ) : loadError ? (
        <div role="alert" className="civic-card" style={{ padding: 32, color: '#b91c1c' }}>
          <p style={{ marginBottom: 12 }}>{t('budget.error')}</p>
          <button type="button" className="btn-secondary" onClick={retryBudget}>{t('common.retry')}</button>
        </div>
      ) : budgetData.length === 0 ? (
        <div className="civic-card" style={{ padding: 32, color: 'var(--text-secondary)' }}>
          {t('budget.no_verified_data')}
        </div>
      ) : (
      <>
      <SampleDataNotice texts={budgetData.map((d) => d.department)} />
      {/* Summary Stats */}
      <div className="grid-4 animate-fade-in-up delay-100" style={{ marginBottom: 28 }}>
        {[
          { label: t('budget.totalAllocated'), value: fmt(totalAllocated), icon: <Banknote size={28} />, color: '#1a4fa0' },
          { label: t('budget.totalSpent'),     value: fmt(totalSpent),     icon: <TrendingDown size={28} />, color: '#10b981' },
          { label: t('budget.utilizationRate'), value: `${overallPct}%`,   icon: <TrendingUp size={28} />, color: overallPct >= 80 ? '#10b981' : '#f59e0b' },
          { label: t('budget.fiscalYear'), value: year === null ? '' : yearLabel(year), icon: <Calendar size={28} />, color: '#8b5cf6' },
        ].map((stat) => (
          <div key={stat.label} className="stat-card" style={{ borderTop: `3px solid ${stat.color}` }}>
            <div style={{ fontSize: '1.5rem', marginBottom: 8 }}>{stat.icon}</div>
            <div className="stat-value" style={{ color: stat.color }}>{stat.value}</div>
            <div className="stat-label">{stat.label}</div>
          </div>
        ))}
      </div>

      {/* Filter */}
      <div style={{ marginBottom: 24, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <label className="form-label" style={{ marginBottom: 0 }}>{t('budget.department')}:</label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            id="filter-all"
            onClick={() => setSelectedDept('all')}
            style={{
              padding: '6px 14px',
              borderRadius: 20,
              border: '1.5px solid',
              borderColor: selectedDept === 'all' ? 'var(--color-primary)' : 'var(--border-color)',
              background: selectedDept === 'all' ? 'var(--color-primary)' : 'white',
              color: selectedDept === 'all' ? 'white' : 'var(--text-secondary)',
              fontSize: '0.8rem',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.2s',
            }}
          >
            {t('budget.allDepartments')}
          </button>
          {budgetData.map((d) => (
            <button
              key={d.department}
              id={`filter-${d.department.toLowerCase().replace(/\s+/g, '-')}`}
              onClick={() => setSelectedDept(d.department)}
              style={{
                padding: '6px 14px',
                borderRadius: 20,
                border: '1.5px solid',
                borderColor: selectedDept === d.department ? 'var(--color-primary)' : 'var(--border-color)',
                background: selectedDept === d.department ? 'var(--color-primary)' : 'white',
                color: selectedDept === d.department ? 'white' : 'var(--text-secondary)',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'all 0.2s',
              }}
            >
              {d.department}
            </button>
          ))}
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid-2 animate-fade-in-up delay-200" style={{ marginBottom: 32 }}>
        {/* Bar Chart */}
        <div className="civic-card" style={{ padding: 24 }}>
          <h2 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: 20, display: 'flex', alignItems: 'center', gap: 8 }}>
            <BarChart2 size={18} /> {t('budget.chartTitle')} ({t('budgetPage.crore_axis')})
          </h2>
          <div style={{ height: 300 }}>
            <Bar data={barData} options={barOptions} />
          </div>
        </div>

        {/* Doughnut Chart */}
        <div className="civic-card" style={{ padding: 24 }}>
          <h2 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: 20, display: 'flex', alignItems: 'center', gap: 8 }}>
            <PieChart size={18} /> {t('budget.breakdownTitle')}
          </h2>
          <div style={{ height: 300 }}>
            <Doughnut data={doughnutData} options={doughnutOptions} />
          </div>
        </div>
      </div>

      {/* Department Table */}
      <div className="civic-card animate-fade-in-up delay-300" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          style={{
            padding: '16px 24px',
            background: 'linear-gradient(135deg, #0f2d5c, #1a4fa0)',
            color: 'white',
            fontWeight: 700,
            fontSize: '0.95rem',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ClipboardList size={18} /> {t('budgetPage.breakdown')}
          </span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                {[t('budget.department'), t('budget.allocated'), t('budget.spent'), t('budget.utilizationRate'), ''].map((h, i) => (
                  <th key={`${h}-${i}`} style={{ padding: '12px 20px', textAlign: 'left', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {budgetData.map((d, i) => {
                const utilPct = pct(d.spent, d.allocated);
                return (
                  <tr
                    key={d.department}
                    style={{ borderBottom: '1px solid #f1f5f9' }}
                  >
                    <td style={{ padding: '16px 20px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div style={{ width: 12, height: 12, borderRadius: 3, background: DEPT_COLORS[i], flexShrink: 0 }} />
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{d.department}</div>
                        </div>
                      </div>
                    </td>
                    <td style={{ padding: '16px 20px', fontWeight: 600 }}>
                      {fmt(d.allocated)}
                    </td>
                    <td style={{ padding: '16px 20px', fontWeight: 600, color: '#10b981' }}>
                      {fmt(d.spent)}
                    </td>
                    <td style={{ padding: '16px 20px', minWidth: 160 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div style={{ flex: 1, height: 8, background: '#e2e8f0', borderRadius: 4, overflow: 'hidden' }}>
                          <div
                            style={{
                              height: '100%',
                              width: `${utilPct}%`,
                              background: utilPct >= 80 ? '#10b981' : utilPct >= 50 ? '#f59e0b' : '#ef4444',
                              borderRadius: 4,
                              transition: 'width 0.8s ease',
                            }}
                          />
                        </div>
                        <span style={{ fontSize: '0.8rem', fontWeight: 700, minWidth: 36, color: utilPct >= 80 ? '#10b981' : '#f59e0b' }}>
                          {utilPct}%
                        </span>
                      </div>
                    </td>
                    <td style={{ padding: '16px 20px' }}>
                      <span
                        className="badge"
                        style={{
                          background: utilPct >= 80 ? '#d1fae5' : utilPct >= 50 ? '#fef3c7' : '#fee2e2',
                          color: utilPct >= 80 ? '#065f46' : utilPct >= 50 ? '#92400e' : '#991b1b',
                        }}
                      >
                        {utilPct >= 80 ? <span style={{display:'flex', alignItems:'center', gap: 4}}><CheckCircle2 size={12} /> {t('budgetPage.on_track')}</span> : 
                         utilPct >= 50 ? <span style={{display:'flex', alignItems:'center', gap: 4}}><AlertTriangle size={12} /> {t('budgetPage.moderate')}</span> : 
                         <span style={{display:'flex', alignItems:'center', gap: 4}}><AlertCircle size={12} /> {t('budgetPage.low')}</span>}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      </>
      )}
    </div>
  );
}
