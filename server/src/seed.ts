import type { Db } from './db.js';
import { hashPassword } from './auth.js';
import {
  addDays, computeFee, normalizePhone, normalizePlate, plateKey, searchKey, todayISO,
} from './domain.js';

/**
 * Fictional demo data — every name, plate, phone and amount below is invented
 * for demonstration. Idempotent: only seeds an empty database.
 */
export function seedDemo(db: Db): boolean {
  const existing = db.prepare('SELECT COUNT(*) AS c FROM operators').get() as { c: number };
  if (existing.c > 0) return false;
  const today = todayISO();
  const now = Date.now();
  const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
  const H = 3600000; const M = 60000;
  const run = (sql: string, ...p: unknown[]) => db.prepare(sql).run(...(p as never[]));
  const tariff = { graceMinutes: 15, hourlyRateMinor: 500, dailyCapMinor: 3000, lostTicketFeeMinor: 5000 };

  const operatorId = Number(run(`INSERT INTO operators (name, slug, city, currency, grace_minutes,
    hourly_rate_minor, daily_cap_minor, lost_ticket_fee_minor, subscription_monthly_minor)
    VALUES (?,?,?,?,?,?,?,?,?)`,
    'مواقف المدينة', 'madina-parking', 'رام الله', 'ILS', 15, 500, 3000, 5000, 25000).lastInsertRowid);
  const userId = Number(run('INSERT INTO users (operator_id, name, email, password_hash) VALUES (?,?,?,?)',
    operatorId, 'مدير الموقف', 'demo@mawqif.app', hashPassword('demo1234')).lastInsertRowid);
  const lotId = Number(run(`INSERT INTO lots (operator_id, name, slug, address, city, open_hours,
    grace_minutes, hourly_rate_minor, daily_cap_minor, lost_ticket_fee_minor,
    subscription_monthly_minor, max_stay_minutes, overstay_fine_per_hour_minor, base_fine_minor, search_key)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    operatorId, 'موقف المدينة المركزي', 'madina', 'شارع الإرسال، قرب دوار المنارة', 'رام الله',
    'على مدار الساعة', 15, 500, 3000, 5000, 25000, 720, 1000, 5000,
    searchKey('موقف المدينة المركزي', 'madina')).lastInsertRowid);

  const zoneDefs: [string, string, string, number][] = [
    ['A', 'الطابق الأرضي', 'أرضي', 20],
    ['B', 'الطابق الأول', 'أول', 20],
    ['C', 'السطح', 'سطح', 16],
  ];
  const zoneIds: Record<string, number> = {};
  const spotIds: Record<string, number[]> = {};
  for (const [prefix, name, level, count] of zoneDefs) {
    const zid = Number(run('INSERT INTO zones (operator_id, lot_id, name, level, sort, search_key) VALUES (?,?,?,?,?,?)',
      operatorId, lotId, name, level, prefix.charCodeAt(0), searchKey(name)).lastInsertRowid);
    zoneIds[prefix] = zid; spotIds[prefix] = [];
    for (let i = 1; i <= count; i++) {
      const code = `${prefix}-${String(i).padStart(2, '0')}`;
      const status = code === 'A-01' || code === 'A-02' ? 'reserved' : code === 'C-16' ? 'maintenance' : 'active';
      const vehicle = prefix === 'C' && i <= 4 ? 'motorcycle' : 'car';
      spotIds[prefix].push(Number(run(
        'INSERT INTO spots (operator_id, lot_id, zone_id, code, vehicle_type, status) VALUES (?,?,?,?,?,?)',
        operatorId, lotId, zid, code, vehicle, status).lastInsertRowid));
    }
  }

  // Open shift since this morning; today's payments attach to it for the Z-report.
  const shiftId = Number(run(`INSERT INTO shifts (operator_id, lot_id, opened_by, opened_by_name,
    opened_at, opening_cash_minor, note) VALUES (?,?,?,?,?,?,?)`,
    operatorId, lotId, userId, 'مدير الموقف', iso(6 * H), 20000, 'وردية صباحية (تجريبية)').lastInsertRowid);

  // Subscriptions: active, expiring soon, expired, all-lots.
  const subDefs: [string, string, string, string, number, number, number | null][] = [
    // holder, phone, plate, vehicle, startOffset, endOffset, spotIndex(A)
    ['أحمد الخطيب', '0599111001', '12345 ا ب ج', 'car', -10, 20, 0],
    ['سارة حداد', '0599111002', '67890 د هـ و', 'suv', -26, 4, 1],
    ['يوسف عودة', '0599111003', '24680 ز ح ط', 'car', -40, -10, null],
    ['مريم زيدان', '0599111004', '13579 ي ك ل', 'car', -5, 25, null],
  ];
  const subIds: number[] = [];
  subDefs.forEach(([holder, phone, plate, vehicle, startOff, endOff, spotIdx], i) => {
    const normalized = normalizePlate(plate);
    const sid = Number(run(`INSERT INTO subscriptions (operator_id, lot_id, spot_id, holder_name, phone,
      plate, plate_key, vehicle_type, months, start_date, end_date, price_minor, search_key)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      operatorId, lotId, spotIdx === null ? null : spotIds.A[spotIdx], holder, normalizePhone(phone),
      normalized, plateKey(normalized), vehicle, 1, addDays(today, startOff), addDays(today, endOff),
      25000, searchKey(holder, normalized, phone)).lastInsertRowid);
    subIds.push(sid);
    run(`INSERT INTO payments (operator_id, lot_id, subscription_id, shift_id, amount_minor, method,
      kind, receipt_code, note, paid_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      operatorId, lotId, sid, i === 3 ? shiftId : null, 25000, i % 2 ? 'card' : 'cash',
      'subscription', `RC-DEMO-S${i + 1}`, `${holder} · ${normalized}`,
      i === 3 ? iso(5 * H) : `${addDays(today, startOff)}T09:00:00.000Z`);
  });

  let ticketSeq = 0;
  const insertTicket = (opts: {
    plate: string; vehicle: string; entryMsAgo: number; exitMsAgo?: number;
    zone: string; spotIdx: number; coveredSub?: number; lost?: boolean; driver?: string;
  }) => {
    ticketSeq++;
    const plate = normalizePlate(opts.plate);
    const entryAt = iso(opts.entryMsAgo);
    const exitAt = opts.exitMsAgo === undefined ? null : iso(opts.exitMsAgo);
    const fee = exitAt ? computeFee({
      entryAt, exitAt, tariff, vehicleType: opts.vehicle,
      subscriptionCovered: opts.coveredSub !== undefined, lostTicket: opts.lost,
    }) : null;
    const total = fee?.feeMinor ?? 0;
    const tid = Number(run(`INSERT INTO tickets (operator_id, lot_id, zone_id, spot_id, subscription_id,
      code, plate, plate_key, vehicle_type, driver_name, entry_at, exit_at, status, covered,
      lost_ticket, fee_minor, total_minor, paid_minor, payment_method, search_key)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      operatorId, lotId, zoneIds[opts.zone], spotIds[opts.zone][opts.spotIdx],
      opts.coveredSub !== undefined ? subIds[opts.coveredSub] : null,
      `MQ-DEMO${String(ticketSeq).padStart(2, '0')}`, plate, plateKey(plate), opts.vehicle,
      opts.driver ?? '', entryAt, exitAt,
      exitAt ? (opts.lost ? 'lost' : 'closed') : 'active',
      opts.coveredSub !== undefined ? 1 : 0, opts.lost ? 1 : 0,
      total, total, total, total > 0 ? (ticketSeq % 3 === 0 ? 'card' : 'cash') : '',
      searchKey(plate, `MQ-DEMO${ticketSeq}`)).lastInsertRowid);
    if (exitAt && total > 0)
      run(`INSERT INTO payments (operator_id, lot_id, ticket_id, shift_id, amount_minor, method, kind,
        receipt_code, note, paid_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        operatorId, lotId, tid, opts.exitMsAgo! < 6 * H ? shiftId : null, total,
        ticketSeq % 3 === 0 ? 'card' : 'cash', opts.lost ? 'lost_ticket' : 'parking',
        `RC-DEMO-T${ticketSeq}`, `${plate} · MQ-DEMO${String(ticketSeq).padStart(2, '0')}`, exitAt);
    return tid;
  };

  // Active vehicles on the board right now (one subscriber, one long stay).
  insertTicket({ plate: '١٢٣٤٥ أ ب ج', vehicle: 'car', entryMsAgo: 2 * H + 10 * M, zone: 'A', spotIdx: 0, coveredSub: 0, driver: 'أحمد الخطيب' });
  insertTicket({ plate: '54321 م ن س', vehicle: 'car', entryMsAgo: 45 * M, zone: 'A', spotIdx: 4 });
  insertTicket({ plate: '98765 ع ف ص', vehicle: 'suv', entryMsAgo: 3 * H + 20 * M, zone: 'B', spotIdx: 2 });
  insertTicket({ plate: '11223 ق ر ش', vehicle: 'van', entryMsAgo: 5 * H, zone: 'B', spotIdx: 7 });
  insertTicket({ plate: '44556 ت ث خ', vehicle: 'motorcycle', entryMsAgo: 70 * M, zone: 'C', spotIdx: 0 });
  insertTicket({ plate: '77889 ذ ض ظ', vehicle: 'car', entryMsAgo: 14 * H, zone: 'C', spotIdx: 9 }); // overstay (>12h)
  insertTicket({ plate: '31415 غ هـ و', vehicle: 'car', entryMsAgo: 25 * M, zone: 'A', spotIdx: 9 });

  // Closed history over the past week for peak-hour / revenue analytics.
  const history: [string, string, number, number][] = [
    // plate, vehicle, entryHoursAgo, stayHours
    ['10001 ا ب ج', 'car', 30, 2], ['10002 د هـ و', 'car', 29, 3], ['10003 ز ح ط', 'suv', 28, 1.5],
    ['10004 ي ك ل', 'car', 52, 4], ['10005 م ن س', 'car', 51, 2.5], ['10006 ع ف ص', 'van', 50, 6],
    ['10007 ق ر ش', 'car', 76, 1], ['10008 ت ث خ', 'car', 75, 5], ['10009 ذ ض ظ', 'truck', 74, 3],
    ['10010 غ هـ و', 'car', 100, 2], ['10011 ا ب ج', 'car', 99, 8], ['10012 د هـ و', 'motorcycle', 98, 2],
    ['10013 ز ح ط', 'car', 124, 3], ['10014 ي ك ل', 'car', 123, 26], // multi-day, daily cap
    ['10015 م ن س', 'car', 148, 2], ['10016 ع ف ص', 'suv', 147, 4],
  ];
  history.forEach(([plate, vehicle, entryH, stayH], i) => {
    insertTicket({
      plate, vehicle, entryMsAgo: entryH * H, exitMsAgo: (entryH - stayH) * H,
      zone: ['A', 'B', 'C'][i % 3], spotIdx: 3 + (i % 10),
    });
  });
  // Exits earlier in this shift + one lost ticket.
  insertTicket({ plate: '20001 ا ب ج', vehicle: 'car', entryMsAgo: 4 * H, exitMsAgo: 1 * H, zone: 'A', spotIdx: 12 });
  insertTicket({ plate: '20002 د هـ و', vehicle: 'car', entryMsAgo: 5 * H, exitMsAgo: 30 * M, zone: 'B', spotIdx: 12, lost: true });
  insertTicket({ plate: '20003 ز ح ط', vehicle: 'car', entryMsAgo: 20 * M, exitMsAgo: 10 * M, zone: 'A', spotIdx: 13 }); // grace, free

  // Violations: two open, one paid.
  const violationDefs: [string, string, string, number, string][] = [
    ['77889 ذ ض ظ', 'overstay', 'تجاوز الحد الأقصى للوقوف (12 ساعة)', 2000, 'open'],
    ['33445 م ن س', 'reserved_spot', 'وقوف في موقف محجوز لمشترك', 7500, 'open'],
    ['55667 ع ف ص', 'blocked', 'إغلاق ممر الخروج', 10000, 'paid'],
  ];
  violationDefs.forEach(([plate, type, desc, fine, status], i) => {
    const normalized = normalizePlate(plate);
    const vid = Number(run(`INSERT INTO violations (operator_id, lot_id, plate, plate_key, type,
      description, fine_minor, status, resolved_at) VALUES (?,?,?,?,?,?,?,?,?)`,
      operatorId, lotId, normalized, plateKey(normalized), type, desc, fine, status,
      status === 'paid' ? iso(2 * H) : null).lastInsertRowid);
    if (status === 'paid')
      run(`INSERT INTO payments (operator_id, lot_id, violation_id, shift_id, amount_minor, method,
        kind, receipt_code, note, paid_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        operatorId, lotId, vid, shiftId, fine, 'cash', 'fine', `RC-DEMO-V${i + 1}`,
        `${normalized} · مخالفة`, iso(2 * H));
  });

  run(`INSERT INTO notifications (operator_id, channel, recipient, template, body, status) VALUES (?,?,?,?,?,?)`,
    operatorId, 'log', normalizePhone('0599111002'), 'subscription_expiring',
    'مرحبًا سارة حداد، اشتراكك الشهري ينتهي خلال أيام — جدّدي عند مكتب الموقف. (بيانات تجريبية خيالية)', 'logged');
  run('INSERT INTO audit_log (operator_id, action, entity, detail) VALUES (?,?,?,?)',
    operatorId, 'seed.demo', 'lot', 'بيانات تجريبية خيالية بالكامل');
  return true;
}
