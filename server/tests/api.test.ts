import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { seedDemo } from '../src/seed.js';

const db = openDb(':memory:');
seedDemo(db);
const server = createApp(db).listen(0);
let base = '';
before(() => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
after(() => server.close());

async function call(path: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: opts.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let data: Record<string, any> = {};
  try { data = JSON.parse(text); } catch { /* csv etc */ }
  return { status: res.status, data, text, headers: res.headers };
}
let token = '';
let lotId = 0;
let ticketId = 0;

test('health', async () => {
  const r = await call('/api/health');
  assert.equal(r.status, 200); assert.equal(r.data.app, 'mawqif');
});
test('demo login + me', async () => {
  const r = await call('/api/auth/login', { method: 'POST', body: { email: 'demo@mawqif.app', password: 'demo1234' } });
  assert.equal(r.status, 200); token = r.data.token;
  assert.equal(r.data.operator.slug, 'madina-parking');
  const me = await call('/api/me', { token });
  assert.equal(me.data.operator.name, 'مواقف المدينة');
});
test('login rejects wrong password; protected routes need auth', async () => {
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: 'demo@mawqif.app', password: 'wrong-pass' } })).status, 401);
  assert.equal((await call('/api/tickets')).status, 401);
  assert.equal((await call('/api/tickets', { token: 'bad.token.here' })).status, 401);
});
test('public availability page data: free spots per zone + tariff, no plates', async () => {
  const r = await call('/api/public/lots/madina');
  assert.equal(r.status, 200);
  assert.equal(r.data.lot.name, 'موقف المدينة المركزي');
  assert.equal(r.data.lot.tariff.hourlyRateMinor, 500);
  assert.equal(r.data.availability.total, 56);
  assert.equal(r.data.availability.zones.length, 3);
  assert.ok(r.data.availability.free > 0);
  assert.ok(!r.text.includes('12345')); // never leak plates publicly
  assert.equal((await call('/api/public/lots/nope-nope')).status, 404);
});
test('dashboard reflects seed occupancy, peak hours, expiring subs', async () => {
  const r = await call('/api/dashboard', { token });
  assert.equal(r.status, 200);
  assert.equal(r.data.totals.total, 56);
  assert.equal(r.data.totals.activeTickets, 7);
  assert.equal(r.data.peak.buckets.length, 24);
  assert.ok(r.data.subscriptions.expiringSoon.length >= 1);
  assert.equal(r.data.violations.open, 2);
  assert.ok(r.data.openShift);
  lotId = r.data.lots[0].id;
});
test('lots/zones/spots listing + bulk spot creation', async () => {
  const lots = await call('/api/lots', { token });
  assert.equal(lots.data.lots[0].slug, 'madina');
  const zones = await call(`/api/zones?lotId=${lotId}`, { token });
  assert.equal(zones.data.zones.length, 3);
  const spots = await call(`/api/spots?lotId=${lotId}`, { token });
  assert.equal(spots.data.spots.length, 56);
  assert.ok(spots.data.spots.some((s: { occupied: boolean }) => s.occupied));
  const bulk = await call('/api/spots', {
    method: 'POST', token,
    body: { lotId, zoneId: zones.data.zones[2].id, prefix: 'D', count: 4 },
  });
  assert.equal(bulk.status, 201); assert.equal(bulk.data.created, 4);
  const dup = await call('/api/spots', { method: 'POST', token, body: { lotId, code: 'D-01' } });
  assert.equal(dup.status, 409);
});
test('entry ticket: plate normalization, spot assignment, QR', async () => {
  const r = await call('/api/tickets', {
    method: 'POST', token,
    body: { lotId, plate: '٩٩٨٨٧ س ع ف', vehicleType: 'car', driverName: 'سائق اختبار' },
  });
  assert.equal(r.status, 201);
  ticketId = r.data.ticket.id;
  assert.equal(r.data.ticket.plate, '99887 س ع ف');
  assert.match(r.data.ticket.code, /^MQ-/);
  assert.ok(r.data.ticket.spot_code);
  assert.ok(String(r.data.qrDataUrl).startsWith('data:image/png'));
  assert.equal(r.data.covered, false);
});
test('duplicate active plate in same lot is rejected (either digit script)', async () => {
  const r = await call('/api/tickets', { method: 'POST', token, body: { lotId, plate: '99887سعف' } });
  assert.equal(r.status, 409);
});
test('active board search matches arabic-indic query', async () => {
  const r = await call(`/api/tickets?status=active&q=${encodeURIComponent('٩٩٨')}`, { token });
  assert.equal(r.status, 200);
  assert.ok(r.data.tickets.some((t: { id: number }) => t.id === ticketId));
});
test('exit flow computes fee from entry time and records payment', async () => {
  // Backdate a fresh ticket by 3h10m -> billable 2h55 -> 3 started hours = 1500
  const entry = await call('/api/tickets', {
    method: 'POST', token,
    body: { lotId, plate: '77777 ح ط ي', entryAt: new Date(Date.now() - (3 * 60 + 10) * 60000).toISOString() },
  });
  assert.equal(entry.status, 201);
  const id = entry.data.ticket.id;
  const quote = await call(`/api/tickets/${id}/quote`, { method: 'POST', token, body: {} });
  assert.equal(quote.data.quote.feeMinor, 1500);
  const exit = await call(`/api/tickets/${id}/exit`, { method: 'POST', token, body: { paymentMethod: 'cash' } });
  assert.equal(exit.status, 200);
  assert.equal(exit.data.ticket.status, 'closed');
  assert.equal(exit.data.ticket.total_minor, 1500);
  assert.equal(exit.data.payment.amount_minor, 1500);
  assert.equal(exit.data.payment.kind, 'parking');
  const again = await call(`/api/tickets/${id}/exit`, { method: 'POST', token, body: {} });
  assert.equal(again.status, 409);
});
test('grace exit is free; lost ticket is flat fee', async () => {
  const g = await call('/api/tickets', { method: 'POST', token, body: { lotId, plate: '66666 ح ط ي' } });
  const gExit = await call(`/api/tickets/${g.data.ticket.id}/exit`, { method: 'POST', token, body: {} });
  assert.equal(gExit.data.ticket.total_minor, 0);
  assert.equal(gExit.data.fee.reason, 'grace');
  const l = await call('/api/tickets', { method: 'POST', token, body: { lotId, plate: '55555 ح ط ي' } });
  const lExit = await call(`/api/tickets/${l.data.ticket.id}/exit`, {
    method: 'POST', token, body: { lostTicket: true, paymentMethod: 'card' },
  });
  assert.equal(lExit.data.ticket.status, 'lost');
  assert.equal(lExit.data.ticket.total_minor, 5000);
  assert.equal(lExit.data.payment.kind, 'lost_ticket');
});
test('subscription-covered entry exits at zero', async () => {
  const sub = await call('/api/subscriptions', {
    method: 'POST', token,
    body: { holderName: 'مشترك اختبار', phone: '0599222001', plate: '44444 ك ل م', lotId, months: 1 },
  });
  assert.equal(sub.status, 201);
  assert.equal(sub.data.subscription.status, 'active');
  const entry = await call('/api/tickets', { method: 'POST', token, body: { lotId, plate: '٤٤٤٤٤ ك ل م' } });
  assert.equal(entry.status, 201);
  assert.equal(entry.data.covered, true);
  const exit = await call(`/api/tickets/${entry.data.ticket.id}/exit`, { method: 'POST', token, body: {} });
  assert.equal(exit.data.ticket.total_minor, 0);
  assert.equal(exit.data.fee.reason, 'subscription');
});
test('subscription renew chains end date and records payment', async () => {
  const subs = await call('/api/subscriptions', { token });
  const expiring = subs.data.subscriptions.find((s: { status: string }) => s.status === 'expiring_soon');
  assert.ok(expiring);
  const beforeEnd = expiring.end_date;
  const r = await call(`/api/subscriptions/${expiring.id}/renew`, {
    method: 'POST', token, body: { months: 1, paymentMethod: 'cash' },
  });
  assert.equal(r.status, 200);
  assert.ok(r.data.subscription.end_date > beforeEnd);
  assert.equal(r.data.payment.kind, 'subscription');
  assert.equal(r.data.payment.amount_minor, 25000);
});
test('violations: create with default fine, pay, waive', async () => {
  const v = await call('/api/violations', {
    method: 'POST', token, body: { lotId, plate: '33333 ن س ع', type: 'no_ticket', description: 'اختبار' },
  });
  assert.equal(v.status, 201);
  assert.equal(v.data.violation.fine_minor, 10000); // base 5000 x2
  const pay = await call(`/api/violations/${v.data.violation.id}/pay`, { method: 'POST', token, body: {} });
  assert.equal(pay.data.violation.status, 'paid');
  assert.equal(pay.data.payment.kind, 'fine');
  const open = await call('/api/violations?status=open', { token });
  const waive = await call(`/api/violations/${open.data.violations[0].id}/waive`, { method: 'POST', token, body: {} });
  assert.equal(waive.data.violation.status, 'waived');
});
test('overstay at exit adds fine + violation record', async () => {
  const entry = await call('/api/tickets', {
    method: 'POST', token,
    body: { lotId, plate: '22222 ن س ع', entryAt: new Date(Date.now() - 14 * 3600000).toISOString() },
  });
  assert.equal(entry.status, 201);
  const exit = await call(`/api/tickets/${entry.data.ticket.id}/exit`, { method: 'POST', token, body: {} });
  assert.equal(exit.status, 200);
  assert.ok(exit.data.overstay.isOverstay);
  assert.ok(exit.data.ticket.fine_minor > 0);
  assert.ok(exit.data.violation);
  assert.equal(exit.data.ticket.total_minor, exit.data.ticket.fee_minor + exit.data.ticket.fine_minor);
});
test('shift Z-report totals and close variance', async () => {
  const shifts = await call('/api/shifts', { token });
  const open = shifts.data.shifts.find((s: { status: string }) => s.status === 'open');
  assert.ok(open);
  const z = await call(`/api/shifts/${open.id}/z-report`, { token });
  assert.ok(z.data.z.totalMinor > 0);
  assert.ok(z.data.z.byMethod.cash > 0);
  const counted = z.data.z.expectedCashMinor - 100;
  const close = await call(`/api/shifts/${open.id}/close`, {
    method: 'POST', token, body: { countedCashMinor: counted },
  });
  assert.equal(close.status, 200);
  assert.equal(close.data.z.varianceMinor, -100);
  assert.equal(close.data.shift.status, 'closed');
  const reopen = await call('/api/shifts/open', { method: 'POST', token, body: { lotId, openingCashMinor: 10000 } });
  assert.equal(reopen.status, 201);
  const doubleOpen = await call('/api/shifts/open', { method: 'POST', token, body: {} });
  assert.equal(doubleOpen.status, 409);
});
test('csv reports carry UTF-8 BOM', async () => {
  for (const name of ['tickets', 'payments', 'subscriptions', 'violations']) {
    const r = await call(`/api/reports/${name}.csv`, { token });
    assert.equal(r.status, 200, name);
    const raw = await fetch(`${base}/api/reports/${name}.csv`, { headers: { Authorization: `Bearer ${token}` } });
    const bytes = new Uint8Array(await raw.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], name); // UTF-8 BOM bytes
    assert.match(r.headers.get('content-type') ?? '', /text\/csv/);
  }
});
test('notifications log-only + audit trail recorded', async () => {
  const n = await call('/api/notifications', { token });
  assert.ok(n.data.notifications.length >= 1);
  assert.ok(n.data.notifications.every((x: { status: string; channel: string }) => x.status === 'logged' && x.channel === 'log'));
  const a = await call('/api/audit', { token });
  assert.ok(a.data.audit.some((x: { action: string }) => x.action === 'ticket.exit'));
});
test('tenant isolation: second operator cannot see first operator data', async () => {
  const reg = await call('/api/auth/register', {
    method: 'POST',
    body: {
      operatorName: 'مواقف أخرى', slug: 'other-parking', name: 'مالك آخر',
      email: 'other@mawqif.app', password: 'password123',
      lotName: 'موقف آخر', lotSlug: 'other-lot',
    },
  });
  assert.equal(reg.status, 201);
  const other = reg.data.token;
  const tickets = await call('/api/tickets', { token: other });
  assert.equal(tickets.data.tickets.length, 0);
  const stolen = await call(`/api/tickets/${ticketId}`, { token: other });
  assert.equal(stolen.status, 404);
  const lots = await call('/api/lots', { token: other });
  assert.equal(lots.data.lots.length, 1);
  assert.equal(lots.data.lots[0].slug, 'other-lot');
  const dash = await call('/api/dashboard', { token: other });
  assert.equal(dash.data.totals.activeTickets, 0);
});
test('operator + lot settings update tariff', async () => {
  const r = await call(`/api/lots/${lotId}`, { method: 'PATCH', token, body: { hourlyRateMinor: 600 } });
  assert.equal(r.status, 200);
  assert.equal(r.data.lot.hourlyRateMinor, 600);
  const back = await call(`/api/lots/${lotId}`, { method: 'PATCH', token, body: { hourlyRateMinor: 500 } });
  assert.equal(back.data.lot.hourlyRateMinor, 500);
  const op = await call('/api/operator', { method: 'PATCH', token, body: { city: 'الخليل' } });
  assert.equal(op.data.operator.city, 'الخليل');
});
