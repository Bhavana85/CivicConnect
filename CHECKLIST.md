# CivicConnect Analytics Dashboard - Implementation Checklist

## Backend Tasks
- [ ] 1. Mount analytics router in `backend/src/index.js`
- [ ] 2. Mount notifications router in `backend/src/index.js`
- [ ] 3. Add support endpoints to `backend/src/routes/reports.js` (POST/DELETE/GET /:id/support, GET /:id/support/count)
- [ ] 3b. Verify support tests pass (25/25)

## Frontend Types & API
- [ ] 4. Export `AnalyticsData`, `AnalyticsSummary`, `AnalyticsFilters` from `frontend/lib/api.ts`
- [ ] 5. Add `getAnalyticsDashboardData` function to `frontend/lib/api.ts`

## Admin Dashboard Integration
- [ ] 6. Add analytics state to `AdminDashboard` in `frontend/app/page.tsx`
- [ ] 7. Add KPI cards section
- [ ] 8. Add filter bar (date, category, department, priority, status, reset)
- [ ] 9. Add `AdminAnalyticsCharts` component
- [ ] 10. Add Civic Insights section
- [ ] 11. Add filter integration (filters update KPIs, charts, insights)
- [ ] 12. Add loading/error/empty states

## Frontend Build
- [ ] 13. Verify frontend builds successfully (`npm run build`)

## Testing
- [ ] 14. Run backend tests (target: 25/25 pass)
- [ ] 15. Run frontend build (target: success)
- [ ] 16. Manual smoke test: login as admin, verify dashboard loads