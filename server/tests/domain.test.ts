import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, addMonthsClamped, averageStayMinutes, buildCsv, computeFee, computeOverstay,
  isValidPlate, isValidSlug, newSubscriptionPeriod, normalizeArabic, normalizePhone,
  normalizePlate, occupancySummary, peakHourAnalytics, planRenewal, plateKey, plateMatches,
  subscriptionCovers, subscriptionStatus, ticketCode, vehicleMultiplierPct, violationFine, zReport,
  type Tariff,
} from '../src/domain.js';

const tariff: Tariff = { graceMinutes: 15, hourlyRateMinor: 500, dailyCapMinor: 3000, lostTicketFeeMinor: 5000 };
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 0, 1, h, m)).toISOString();

test('arabic normalization: ة/ه ي/ى hamza diacritics tatweel digits', () => {
  assert.equal(normalizeArabic('مَدْرَسَةٌ'), 'مدرسه');
  assert.equal(normalizeArabic('أحمد إبراهيم'), 'احمد ابراهيم');
  assert.equal(normalizeArabic('موسىٰ'), 'موسي');
  assert.equal(normalizeArabic('موقـــف'), 'موقف');
  assert.equal(normalizeArabic('٠٥٩٩'), '0599');
});
test('phone normalization: local, intl, arabic digits', () => {
  assert.equal(normalizePhone('0599 123 456'), '970599123456');
  assert.equal(normalizePhone('+970-599-123456'), '970599123456');
  assert.equal(normalizePhone('٠٠٩٧٠٥٩٩١٢٣٤٥٦'), '970599123456');
});
test('slug + date helpers', () => {
  assert.ok(isValidSlug('madina'));
  assert.ok(!isValidSlug('Madina Lot'));
  assert.equal(addMonthsClamped('2026-01-31', 1), '2026-02-28');
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
});
test('plate normalization: arabic-indic digits to latin', () => {
  assert.equal(normalizePlate('١٢٣٤٥ أ ب ج'), '12345 ا ب ج');
  assert.equal(normalizePlate('۱۲۳۴۵'), '12345');
});
test('plate normalization: separators, case, spacing collapse', () => {
  assert.equal(normalizePlate('12-345/abc'), '12 345 ABC');
  assert.equal(normalizePlate('  12345   أ   ب  '), '12345 ا ب');
  assert.equal(normalizePlate('12345_أ.ب'), '12345 ا ب');
});
test('plate key ignores spacing and digit script', () => {
  assert.equal(plateKey('١٢٣٤٥ أ ب ج'), plateKey('12345ابج'));
  assert.equal(plateKey('12-345 ABC'), '12345ABC');
});
test('plate validity + search matching', () => {
  assert.ok(isValidPlate('12345 ا ب ج'));
  assert.ok(!isValidPlate('12'));
  assert.ok(!isValidPlate(''));
  assert.ok(plateMatches('١٢٣', '12345 ا ب ج'));
  assert.ok(plateMatches('ابج', '12345 ا ب ج'));
  assert.ok(!plateMatches('999', '12345 ا ب ج'));
  assert.ok(plateMatches('', '12345'));
});
test('ticket code shape', () => {
  assert.match(ticketCode(42), /^MQ-[A-Z2-9]{6}$/);
});
test('vehicle multipliers', () => {
  assert.equal(vehicleMultiplierPct('motorcycle'), 50);
  assert.equal(vehicleMultiplierPct('car'), 100);
  assert.equal(vehicleMultiplierPct('suv'), 150);
  assert.equal(vehicleMultiplierPct('truck'), 200);
  assert.equal(vehicleMultiplierPct('unknown'), 100);
});
test('tariff: within grace is free', () => {
  const f = computeFee({ entryAt: at(8), exitAt: at(8, 15), tariff });
  assert.equal(f.feeMinor, 0); assert.equal(f.reason, 'grace'); assert.ok(f.free);
});
test('tariff: grace minutes are subtracted, then started hours', () => {
  // 70 min - 15 grace = 55 billable -> 1 started hour
  assert.equal(computeFee({ entryAt: at(8), exitAt: at(9, 10), tariff }).feeMinor, 500);
  // 75 min - 15 = 60 -> exactly 1 hour
  assert.equal(computeFee({ entryAt: at(8), exitAt: at(9, 15), tariff }).feeMinor, 500);
  // 76 min - 15 = 61 -> 2 started hours
  const f = computeFee({ entryAt: at(8), exitAt: at(9, 16), tariff });
  assert.equal(f.feeMinor, 1000); assert.equal(f.startedHours, 2);
});
test('tariff: daily cap applies within a day', () => {
  const f = computeFee({ entryAt: at(0), exitAt: at(12), tariff }); // 12h*500=6000 > cap 3000
  assert.equal(f.feeMinor, 3000); assert.ok(f.capped);
});
test('tariff: multi-day = capped full days + remainder', () => {
  const entry = at(8);
  const exit = new Date(Date.parse(entry) + 50 * 3600000).toISOString(); // 2d2h, billable 49h45
  const f = computeFee({ entryAt: entry, exitAt: exit, tariff });
  assert.equal(f.fullDays, 2);
  assert.equal(f.feeMinor, 3000 * 2 + 1000); // remainder 1h45 -> 2 started hours
});
test('tariff: no cap when dailyCapMinor is 0', () => {
  const f = computeFee({ entryAt: at(0), exitAt: at(12), tariff: { ...tariff, dailyCapMinor: 0 } });
  assert.equal(f.feeMinor, 6000); assert.ok(!f.capped);
});
test('tariff: lost ticket is a flat fee regardless of duration/vehicle', () => {
  const f = computeFee({ entryAt: at(8), exitAt: at(8, 30), tariff, lostTicket: true, vehicleType: 'truck' });
  assert.equal(f.feeMinor, 5000); assert.equal(f.reason, 'lost_ticket');
});
test('tariff: subscription-covered pays zero, even lost', () => {
  assert.equal(computeFee({ entryAt: at(8), exitAt: at(20), tariff, subscriptionCovered: true }).feeMinor, 0);
  assert.equal(computeFee({ entryAt: at(8), exitAt: at(20), tariff, subscriptionCovered: true, lostTicket: true }).reason, 'subscription');
});
test('tariff: vehicle multiplier on hourly rate and cap', () => {
  assert.equal(computeFee({ entryAt: at(8), exitAt: at(10), tariff, vehicleType: 'motorcycle' }).feeMinor, 500);
  assert.equal(computeFee({ entryAt: at(8), exitAt: at(10), tariff, vehicleType: 'suv' }).feeMinor, 1500);
  assert.equal(computeFee({ entryAt: at(0), exitAt: at(12), tariff, vehicleType: 'truck' }).feeMinor, 6000); // cap*2
});
test('tariff: invalid range is zero', () => {
  assert.equal(computeFee({ entryAt: at(9), exitAt: at(8), tariff }).reason, 'invalid_range');
  assert.equal(computeFee({ entryAt: 'x', exitAt: at(8), tariff }).feeMinor, 0);
});
test('occupancy summary with unavailable spots', () => {
  assert.deepEqual(occupancySummary(20, 7, 2), { total: 20, occupied: 7, unavailable: 2, free: 11, pct: 35 });
  assert.equal(occupancySummary(0, 0).pct, 0);
  assert.equal(occupancySummary(10, 99).occupied, 10);
});
test('peak hour analytics', () => {
  const events = [
    { entryAt: at(8), exitAt: at(10) }, { entryAt: at(8, 30), exitAt: at(11) },
    { entryAt: at(9), exitAt: at(10, 30) }, { entryAt: at(17) },
  ];
  const p = peakHourAnalytics(events);
  assert.equal(p.buckets.length, 24);
  assert.equal(p.peakEntryHour, 8);
  assert.equal(p.peakExitHour, 10);
  assert.equal(p.totalEntries, 4); assert.equal(p.totalExits, 3);
  assert.equal(peakHourAnalytics([]).peakEntryHour, null);
});
test('average stay minutes', () => {
  assert.equal(averageStayMinutes([{ entryAt: at(8), exitAt: at(10) }, { entryAt: at(8), exitAt: at(9) }]), 90);
  assert.equal(averageStayMinutes([{ entryAt: at(8) }]), null);
});
test('subscription status states', () => {
  const s = { startDate: '2026-01-01', endDate: '2026-01-31' };
  assert.equal(subscriptionStatus(s, '2025-12-31'), 'scheduled');
  assert.equal(subscriptionStatus(s, '2026-01-10'), 'active');
  assert.equal(subscriptionStatus(s, '2026-01-28'), 'expiring_soon');
  assert.equal(subscriptionStatus(s, '2026-01-31'), 'expiring_soon');
  assert.equal(subscriptionStatus(s, '2026-02-01'), 'expired');
});
test('subscription period + renewal chaining', () => {
  assert.deepEqual(newSubscriptionPeriod(1, '2026-01-15'), { startDate: '2026-01-15', endDate: '2026-02-14' });
  const s = { startDate: '2026-01-01', endDate: '2026-01-31' };
  // early renewal chains after current end
  assert.deepEqual(planRenewal(s, 1, '2026-01-20'), { startDate: '2026-02-01', endDate: '2026-02-28' });
  // expired renewal restarts today
  assert.deepEqual(planRenewal(s, 2, '2026-03-10'), { startDate: '2026-03-10', endDate: '2026-05-09' });
});
test('subscription coverage: plate, date, lot scope', () => {
  const s = { startDate: '2026-01-01', endDate: '2026-01-31', plate: '12345 ا ب ج', lotId: 3 };
  assert.ok(subscriptionCovers(s, '١٢٣٤٥ابج', '2026-01-15', 3));
  assert.ok(!subscriptionCovers(s, '12345 ا ب ج', '2026-01-15', 4));
  assert.ok(!subscriptionCovers(s, '12345 ا ب ج', '2026-02-01', 3));
  assert.ok(!subscriptionCovers(s, '99999 ا ب ج', '2026-01-15', 3));
  assert.ok(subscriptionCovers({ ...s, lotId: null }, '12345 ا ب ج', '2026-01-15', 99));
});
test('overstay fine: flat + per started hour, with grace', () => {
  const base = { entryAt: at(0), maxStayMinutes: 720, finePerHourMinor: 1000, flatFineMinor: 2000, graceMinutes: 15 };
  assert.equal(computeOverstay({ ...base, exitAt: at(12) }).isOverstay, false);
  const o = computeOverstay({ ...base, exitAt: new Date(Date.parse(at(0)) + 14 * 3600000).toISOString() });
  assert.equal(o.overstayMinutes, 105); // 14h - 12h - 15m grace
  assert.equal(o.startedHours, 2);
  assert.equal(o.fineMinor, 2000 + 2000);
  assert.equal(computeOverstay({ ...base, maxStayMinutes: 0, exitAt: at(23) }).fineMinor, 0);
});
test('violation fine multipliers', () => {
  assert.equal(violationFine('overstay', 5000), 5000);
  assert.equal(violationFine('no_ticket', 5000), 10000);
  assert.equal(violationFine('reserved_spot', 5000), 7500);
  assert.equal(violationFine('bogus', 5000), 5000);
});
test('z-report totals by method/kind and cash variance', () => {
  const z = zReport([
    { method: 'cash', kind: 'parking', amountMinor: 1500 },
    { method: 'cash', kind: 'fine', amountMinor: 5000 },
    { method: 'card', kind: 'subscription', amountMinor: 25000 },
  ], 20000, 26000);
  assert.equal(z.totalMinor, 31500);
  assert.equal(z.byMethod.cash, 6500);
  assert.equal(z.byKind.subscription, 25000);
  assert.equal(z.expectedCashMinor, 26500);
  assert.equal(z.varianceMinor, -500);
  assert.equal(zReport([], 0).varianceMinor, null);
});
test('csv has UTF-8 BOM and quoting', () => {
  const csv = buildCsv(['اللوحة', 'ملاحظة'], [['12345', 'أ, ب'], ['x', 'قال "مرحبا"']]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"أ, ب"'));
  assert.ok(csv.includes('"قال ""مرحبا"""'));
});
