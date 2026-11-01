/**
 * CivicConnect — Admin dashboard access control tests
 *
 * The administrative support view lives behind the admin role gate. These
 * tests confirm the data layer the AdminDashboard loads refuses to serve
 * non-admin and anonymous callers, so the support information cannot be
 * reached by an unauthorized role.
 *
 * Run with: npm test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

type Role = 'citizen' | 'government' | 'admin';

function installBrowserStubs(): { reset: () => void } {
  const backing = new Map<string, string>();
  const globalScope = globalThis as unknown as Record<string, unknown>;

  globalScope.window = globalScope;
  globalScope.localStorage = {
    getItem: (key: string) => (backing.has(key) ? backing.get(key)! : null),
    setItem: (key: string, value: string) => {
      backing.set(key, value);
    },
    removeItem: (key: string) => {
      backing.delete(key);
    },
    clear: () => backing.clear(),
  };

  return {
    reset: () => {
      backing.clear();
      delete globalScope.window;
      delete globalScope.localStorage;
    },
  };
}

function signInAs(role: Role, id: number) {
  localStorage.setItem('cc_user_id', String(id));
  localStorage.setItem('cc_user_role', role);
}

interface ApiRejection {
  response?: { status?: number; data?: { error?: string } };
}

function isRejectionWithStatus(status: number) {
  return (error: unknown) => {
    const rejection = error as ApiRejection;
    assert.equal(rejection?.response?.status, status);
    return true;
  };
}

test('the admin dashboard data layer rejects an anonymous caller', async () => {
  const stubs = installBrowserStubs();
  try {
    const api = await import('./api.ts');
    await assert.rejects(() => api.getUsers(), (error: unknown) => {
      const rejection = error as ApiRejection;
      assert.equal(rejection?.response?.status, 403);
      assert.equal(rejection?.response?.data?.error, 'Unauthorized.');
      return true;
    });
  } finally {
    stubs.reset();
  }
});

test('the admin dashboard data layer rejects a signed-in citizen', async () => {
  const stubs = installBrowserStubs();
  try {
    const api = await import('./api.ts');
    signInAs('citizen', 2);
    await assert.rejects(() => api.getUsers(), isRejectionWithStatus(403));
  } finally {
    stubs.reset();
  }
});

test('the admin dashboard data layer rejects a government officer', async () => {
  const stubs = installBrowserStubs();
  try {
    const api = await import('./api.ts');
    signInAs('government', 3);
    await assert.rejects(() => api.getUsers(), isRejectionWithStatus(403));
  } finally {
    stubs.reset();
  }
});

test('an authorized admin can load the dashboard data', async () => {
  const stubs = installBrowserStubs();
  try {
    const api = await import('./api.ts');
    signInAs('admin', 1);
    const result = await api.getUsers();
    assert.ok(Array.isArray(result.data.users));
  } finally {
    stubs.reset();
  }
});

test('accounts and passwords are not kept in the browser', async () => {
  const stubs = installBrowserStubs();
  try {
    localStorage.setItem('cc_store_users', '[{"password_hash":"legacy"}]');
    localStorage.setItem('cc_store_reports', '[]');
    const api = await import('./api.ts');
    await api.getReports();
    assert.equal(localStorage.getItem('cc_store_users'), null);
  } finally {
    stubs.reset();
  }
});

test('the admin complaint list carries the citizen support aggregate', async () => {
  const stubs = installBrowserStubs();
  try {
    const api = await import('./api.ts');
    signInAs('admin', 1);
    const result = await api.getReports();
    const reports = result.data.reports as { id: number; upvotes: number }[];
    assert.ok(reports.length > 0);
    for (const report of reports) {
      assert.equal(typeof report.upvotes, 'number');
      assert.ok(report.upvotes >= 0);
    }
  } finally {
    stubs.reset();
  }
});

test('the list can be ordered by most supported on the server side', async () => {
  const stubs = installBrowserStubs();
  try {
    const api = await import('./api.ts');
    signInAs('admin', 1);
    const result = await api.getReports({ sort: 'support' });
    const counts = (result.data.reports as { upvotes: number }[]).map((r) => r.upvotes);
    const sortedDesc = [...counts].sort((a, b) => b - a);
    assert.deepEqual(counts, sortedDesc);
  } finally {
    stubs.reset();
  }
});
