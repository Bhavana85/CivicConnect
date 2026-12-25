/**
 * CivicConnect: alerts on PostgreSQL.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./harness');

let h; let officer; const made = [];

test.before(async () => {
  h = await createHarness();
  await h.startServer();
  officer = await h.seedGovernmentUser('alerts-officer', 'government');
});
test.after(async () => {
  if (made.length) await h.sql.query('DELETE FROM alerts WHERE id = ANY($1)', [made]);
  await h.close();
});

test('alerts are stored in both languages, ordered by severity and deleted softly', async () => {
  const publish = async (severity) => {
    const result = await h.api('/api/alerts', {
      method: 'POST', cookie: officer.cookie,
      body: { alert_type: 'event', severity, title_en: `E2E ${severity}`, title_kn: 'ಕನ್ನಡ', body_en: 'b', body_kn: 'ಬ', ward_numbers: [7] },
    });
    assert.equal(result.status, 201);
    made.push(result.json.alert.id);
    return result.json.alert.id;
  };
  const warning = await publish('warning');
  const info = await publish('info');
  const critical = await publish('critical');
  const ids = (await h.api('/api/alerts?ward=7')).json.alerts.map((a) => a.id).filter((id) => made.includes(id));
  assert.deepEqual(ids, [critical, warning, info]);
  assert.equal((await h.api(`/api/alerts/${info}`, { method: 'DELETE', cookie: officer.cookie })).status, 200);
  const stored = (await h.sql.query('SELECT is_active, title_kn FROM alerts WHERE id = $1', [info])).rows[0];
  assert.deepEqual([stored.is_active, stored.title_kn], [false, 'ಕನ್ನಡ']);
});
