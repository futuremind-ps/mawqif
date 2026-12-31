import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import type { Db } from './db.js';
import { hashPassword, signToken, verifyPassword, verifyToken, type TokenPayload } from './auth.js';
import {
  averageStayMinutes, buildCsv, computeFee, computeOverstay, isDate, isValidPlate,
  isValidSlug, isVehicleType, isViolationType, moneyAr, newSubscriptionPeriod,
  normalizeArabic, normalizePhone, normalizePlate, occupancySummary, peakHourAnalytics,
  planRenewal, plateKey, plateMatches, searchKey, subscriptionCovers, subscriptionStatus,
  ticketCode, todayISO, violationFine, zReport, SUBSCRIPTION_STATUS_AR, VEHICLE_TYPES,
  VIOLATION_TYPES, type Tariff,
} from './domain.js';

type Row = Record<string, unknown>;
const num = (v: unknown, d = 0): number => (Number.isFinite(Number(v)) ? Number(v) : d);
const int = (v: unknown, d = 0): number => Math.trunc(num(v, d));
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v.trim() : d);
const METHODS = ['cash', 'card', 'transfer'];
const methodOf = (v: unknown): string => (METHODS.includes(str(v)) ? str(v) : 'cash');

declare global { namespace Express { interface Request { auth?: TokenPayload } } }

export function createApp(db: Db) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const one = (sql: string, ...p: unknown[]): Row | undefined =>
    db.prepare(sql).get(...(p as never[])) as Row | undefined;
  const all = (sql: string, ...p: unknown[]): Row[] =>
    db.prepare(sql).all(...(p as never[])) as Row[];
  const run = (sql: string, ...p: unknown[]) => db.prepare(sql).run(...(p as never[]));

  // Notification channel abstraction: log-only by default. A WhatsApp Business /
  // SMS provider can implement this same shape later; Mawqif never claims a
  // message was sent when it was only logged.
  const notify = (operatorId: number, template: string, recipient: string, body: string) =>
    run('INSERT INTO notifications (operator_id, channel, recipient, template, body, status) VALUES (?,?,?,?,?,?)',
      operatorId, 'log', recipient, template, body, 'logged');
  const audit = (operatorId: number, userId: number | null, action: string, entity = '', entityId: number | null = null, detail = '') =>
    run('INSERT INTO audit_log (operator_id, user_id, action, entity, entity_id, detail) VALUES (?,?,?,?,?,?)',
      operatorId, userId, action, entity, entityId, detail);

  const operatorOf = (id: number): Row => one('SELECT * FROM operators WHERE id=?', id) ?? {};
  const pubOperator = (o: Row) => ({
    id: o.id, name: o.name, slug: o.slug, city: o.city, currency: o.currency,
    graceMinutes: o.grace_minutes, hourlyRateMinor: o.hourly_rate_minor,
    dailyCapMinor: o.daily_cap_minor, lostTicketFeeMinor: o.lost_ticket_fee_minor,
    subscriptionMonthlyMinor: o.subscription_monthly_minor,
  });
  const tariffOf = (lot: Row): Tariff => ({
    graceMinutes: num(lot.grace_minutes), hourlyRateMinor: num(lot.hourly_rate_minor),
    dailyCapMinor: num(lot.daily_cap_minor), lostTicketFeeMinor: num(lot.lost_ticket_fee_minor),
  });
  const occupiedSpotIds = (operatorId: number, lotId: number): Set<number> => new Set(
    all("SELECT spot_id FROM tickets WHERE operator_id=? AND lot_id=? AND status='active' AND spot_id IS NOT NULL", operatorId, lotId)
      .map((r) => num(r.spot_id)));
  function lotAvailability(operatorId: number, lot: Row) {
    const spots = all('SELECT * FROM spots WHERE operator_id=? AND lot_id=? ORDER BY code', operatorId, lot.id);
    const occupied = occupiedSpotIds(operatorId, num(lot.id));
    const unavailable = spots.filter((s) => String(s.status) !== 'active').length;
    const occ = occupancySummary(spots.length, occupied.size, unavailable);
    const zones = all('SELECT * FROM zones WHERE operator_id=? AND lot_id=? ORDER BY sort, id', operatorId, lot.id)
      .map((z) => {
        const zs = spots.filter((s) => num(s.zone_id) === num(z.id));
        const zOcc = zs.filter((s) => occupied.has(num(s.id))).length;
        const zUn = zs.filter((s) => String(s.status) !== 'active').length;
        return { id: z.id, name: z.name, level: z.level, note: z.note, ...occupancySummary(zs.length, zOcc, zUn) };
      });
    const activeTickets = num(one(
      "SELECT COUNT(*) AS c FROM tickets WHERE operator_id=? AND lot_id=? AND status='active'", operatorId, lot.id)?.c);
    return { ...occ, zones, activeTickets };
  }
  const pubLot = (operatorId: number, lot: Row) => ({
    id: lot.id, name: lot.name, slug: lot.slug, address: lot.address, city: lot.city,
    openHours: lot.open_hours, active: num(lot.active) === 1,
    graceMinutes: lot.grace_minutes, hourlyRateMinor: lot.hourly_rate_minor,
    dailyCapMinor: lot.daily_cap_minor, lostTicketFeeMinor: lot.lost_ticket_fee_minor,
    subscriptionMonthlyMinor: lot.subscription_monthly_minor,
    maxStayMinutes: lot.max_stay_minutes,
    overstayFinePerHourMinor: lot.overstay_fine_per_hour_minor,
    baseFineMinor: lot.base_fine_minor,
    availability: lotAvailability(operatorId, lot),
  });
  const lotOf = (operatorId: number, lotId: number): Row | undefined =>
    one('SELECT * FROM lots WHERE operator_id=? AND id=?', operatorId, lotId);

  function decorateTicket(t: Row): Row {
    const lot = one('SELECT name, slug FROM lots WHERE id=?', t.lot_id);
    const zone = t.zone_id ? one('SELECT name FROM zones WHERE id=?', t.zone_id) : undefined;
    const spot = t.spot_id ? one('SELECT code FROM spots WHERE id=?', t.spot_id) : undefined;
    const end = t.exit_at ? String(t.exit_at) : new Date().toISOString();
    const minutesParked = Math.max(0, Math.ceil((Date.parse(end) - Date.parse(String(t.entry_at))) / 60000) || 0);
    return {
      ...t, lot_name: lot?.name ?? '', lot_slug: lot?.slug ?? '',
      zone_name: zone?.name ?? '', spot_code: spot?.code ?? '',
      vehicle_label: isVehicleType(String(t.vehicle_type)) ? VEHICLE_TYPES[t.vehicle_type as keyof typeof VEHICLE_TYPES].labelAr : t.vehicle_type,
      minutes_parked: minutesParked,
      balance_minor: Math.max(0, num(t.total_minor) - num(t.paid_minor)),
    };
  }
  const ticketQr = async (t: Row): Promise<string> =>
    QRCode.toDataURL(`MAWQIF:${t.code}:${t.plate_key}`, { width: 320, margin: 1 }).catch(() => '');
  const openShiftId = (operatorId: number): number | null => {
    const s = one("SELECT id FROM shifts WHERE operator_id=? AND status='open' ORDER BY id DESC LIMIT 1", operatorId);
    return s ? num(s.id) : null;
  };
  function recordPayment(operatorId: number, p: {
    lotId?: number | null; ticketId?: number | null; subscriptionId?: number | null;
    violationId?: number | null; amountMinor: number; method: string; kind: string; note?: string;
  }): Row {
    const receipt = `RC-${randomBytes(4).toString('hex').toUpperCase()}`;
    const r = run(`INSERT INTO payments (operator_id, lot_id, ticket_id, subscription_id, violation_id, shift_id,
      amount_minor, method, kind, receipt_code, note) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      operatorId, p.lotId ?? null, p.ticketId ?? null, p.subscriptionId ?? null, p.violationId ?? null,
      openShiftId(operatorId), p.amountMinor, p.method, p.kind, receipt, p.note ?? '');
    return one('SELECT * FROM payments WHERE id=?', num(r.lastInsertRowid)) ?? {};
  }
  const decorateSubscription = (s: Row, today = todayISO()): Row => {
    const status = subscriptionStatus({ startDate: String(s.start_date), endDate: String(s.end_date) }, today);
    const lot = s.lot_id ? one('SELECT name FROM lots WHERE id=?', s.lot_id) : undefined;
    return {
      ...s, status, statusAr: SUBSCRIPTION_STATUS_AR[status], lot_name: lot?.name ?? 'كل المواقف',
      vehicle_label: isVehicleType(String(s.vehicle_type)) ? VEHICLE_TYPES[s.vehicle_type as keyof typeof VEHICLE_TYPES].labelAr : s.vehicle_type,
    };
  };

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const payload = token ? verifyToken(token) : null;
    if (!payload) return res.status(401).json({ error: 'يلزم تسجيل الدخول' });
    req.auth = payload; next();
  };
  const oid = (req: Request): number => req.auth!.operatorId;

  app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'mawqif', version: '0.1.0' }));

  // ---------- Public availability (no plates, no personal data) ----------
  app.get('/api/public/lots/:slug', (req, res) => {
    const lot = one('SELECT * FROM lots WHERE slug=? AND active=1', str(req.params.slug).toLowerCase());
    if (!lot) return res.status(404).json({ error: 'الموقف غير موجود' });
    const operator = operatorOf(num(lot.operator_id));
    const availability = lotAvailability(num(lot.operator_id), lot);
    res.set('Cache-Control', 'public, max-age=30');
    res.json({
      lot: {
        name: lot.name, slug: lot.slug, address: lot.address, city: lot.city,
        openHours: lot.open_hours, currency: operator.currency,
        tariff: {
          graceMinutes: lot.grace_minutes, hourlyRateMinor: lot.hourly_rate_minor,
          dailyCapMinor: lot.daily_cap_minor, lostTicketFeeMinor: lot.lost_ticket_fee_minor,
          subscriptionMonthlyMinor: lot.subscription_monthly_minor,
        },
      },
      availability, updatedAt: new Date().toISOString(),
    });
  });

  // ---------- Auth ----------
  app.post('/api/auth/register', (req, res) => {
    const operatorName = str(req.body?.operatorName); const slug = str(req.body?.slug).toLowerCase();
    const name = str(req.body?.name); const email = str(req.body?.email).toLowerCase();
    const password = str(req.body?.password);
    if (!operatorName || !name || !email.includes('@'))
      return res.status(400).json({ error: 'أدخل اسم المشغّل والاسم والبريد الإلكتروني' });
    if (!isValidSlug(slug)) return res.status(400).json({ error: 'رابط المشغّل: أحرف إنجليزية صغيرة وأرقام وشرطات' });
    if (password.length < 8) return res.status(400).json({ error: 'كلمة المرور 8 أحرف على الأقل' });
    if (one('SELECT id FROM operators WHERE slug=?', slug)) return res.status(409).json({ error: 'رابط المشغّل مستخدم من قبل' });
    if (one('SELECT id FROM users WHERE email=?', email)) return res.status(409).json({ error: 'البريد الإلكتروني مسجل من قبل' });
    const lotName = str(req.body?.lotName); const lotSlug = str(req.body?.lotSlug).toLowerCase();
    if (lotName && !isValidSlug(lotSlug)) return res.status(400).json({ error: 'رابط الموقف العام غير صالح' });
    if (lotSlug && one('SELECT id FROM lots WHERE slug=?', lotSlug)) return res.status(409).json({ error: 'رابط الموقف مستخدم من قبل' });
    const currency = str(req.body?.currency, 'ILS') || 'ILS';
    const op = run('INSERT INTO operators (name, slug, city, currency) VALUES (?,?,?,?)',
      operatorName, slug, str(req.body?.city), currency);
    const operatorId = num(op.lastInsertRowid);
    const u = run('INSERT INTO users (operator_id, name, email, password_hash) VALUES (?,?,?,?)',
      operatorId, name, email, hashPassword(password));
    const userId = num(u.lastInsertRowid);
    if (lotName)
      run(`INSERT INTO lots (operator_id, name, slug, city, search_key) VALUES (?,?,?,?,?)`,
        operatorId, lotName, lotSlug, str(req.body?.city), searchKey(lotName, lotSlug));
    audit(operatorId, userId, 'operator.register', 'operator', operatorId, operatorName);
    res.status(201).json({
      token: signToken({ sub: userId, operatorId, email, role: 'owner' }),
      user: { id: userId, name, email, role: 'owner' }, operator: pubOperator(operatorOf(operatorId)),
    });
  });
  app.post('/api/auth/login', (req, res) => {
    const email = str(req.body?.email).toLowerCase(); const password = str(req.body?.password);
    const user = one('SELECT * FROM users WHERE email=?', email);
    if (!user || !verifyPassword(password, String(user.password_hash)))
      return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
    res.json({
      token: signToken({ sub: num(user.id), operatorId: num(user.operator_id), email, role: String(user.role) }),
      user: { id: user.id, name: user.name, email, role: user.role },
      operator: pubOperator(operatorOf(num(user.operator_id))),
    });
  });
  app.post('/api/auth/logout', requireAuth, (_req, res) => res.json({ ok: true }));
  app.get('/api/me', requireAuth, (req, res) => {
    const user = one('SELECT id, name, email, role FROM users WHERE id=? AND operator_id=?', req.auth!.sub, oid(req));
    if (!user) return res.status(401).json({ error: 'يلزم تسجيل الدخول' });
    res.json({ user, operator: pubOperator(operatorOf(oid(req))) });
  });

  app.use('/api', (req, res, next) => {
    if (req.path.startsWith('/public/') || req.path === '/health') return next();
    return requireAuth(req, res, next);
  });

  // ---------- Operator settings ----------
  app.get('/api/operator', (req, res) => res.json({ operator: pubOperator(operatorOf(oid(req))) }));
  app.patch('/api/operator', (req, res) => {
    const b = req.body ?? {}; const o = operatorOf(oid(req));
    const slug = str(b.slug, String(o.slug)).toLowerCase();
    if (!isValidSlug(slug)) return res.status(400).json({ error: 'رابط المشغّل غير صالح' });
    if (one('SELECT id FROM operators WHERE slug=? AND id<>?', slug, oid(req)))
      return res.status(409).json({ error: 'رابط المشغّل مستخدم من قبل' });
    run(`UPDATE operators SET name=?, slug=?, city=?, currency=?, grace_minutes=?, hourly_rate_minor=?,
      daily_cap_minor=?, lost_ticket_fee_minor=?, subscription_monthly_minor=? WHERE id=?`,
      str(b.name, String(o.name)), slug, str(b.city, String(o.city)), str(b.currency, String(o.currency)),
      Math.max(0, int(b.graceMinutes, num(o.grace_minutes))),
      Math.max(0, int(b.hourlyRateMinor, num(o.hourly_rate_minor))),
      Math.max(0, int(b.dailyCapMinor, num(o.daily_cap_minor))),
      Math.max(0, int(b.lostTicketFeeMinor, num(o.lost_ticket_fee_minor))),
      Math.max(0, int(b.subscriptionMonthlyMinor, num(o.subscription_monthly_minor))), oid(req));
    audit(oid(req), req.auth!.sub, 'operator.update', 'operator', oid(req));
    res.json({ operator: pubOperator(operatorOf(oid(req))) });
  });

  // ---------- Lots / zones / spots ----------
  app.get('/api/lots', (req, res) => {
    const q = normalizeArabic(str(req.query.q));
    const rows = all('SELECT * FROM lots WHERE operator_id=? ORDER BY id', oid(req))
      .filter((l) => !q || String(l.search_key).includes(q));
    res.json({ lots: rows.map((l) => pubLot(oid(req), l)) });
  });
  app.post('/api/lots', (req, res) => {
    const b = req.body ?? {}; const o = operatorOf(oid(req));
    const name = str(b.name); const slug = str(b.slug).toLowerCase();
    if (!name) return res.status(400).json({ error: 'أدخل اسم الموقف' });
    if (!isValidSlug(slug)) return res.status(400).json({ error: 'رابط الموقف: أحرف إنجليزية صغيرة وأرقام وشرطات' });
    if (one('SELECT id FROM lots WHERE slug=?', slug)) return res.status(409).json({ error: 'رابط الموقف مستخدم من قبل' });
    const r = run(`INSERT INTO lots (operator_id, name, slug, address, city, open_hours, grace_minutes,
      hourly_rate_minor, daily_cap_minor, lost_ticket_fee_minor, subscription_monthly_minor,
      max_stay_minutes, overstay_fine_per_hour_minor, base_fine_minor, search_key)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      oid(req), name, slug, str(b.address), str(b.city, String(o.city)),
      str(b.openHours, 'على مدار الساعة') || 'على مدار الساعة',
      Math.max(0, int(b.graceMinutes, num(o.grace_minutes))),
      Math.max(0, int(b.hourlyRateMinor, num(o.hourly_rate_minor))),
      Math.max(0, int(b.dailyCapMinor, num(o.daily_cap_minor))),
      Math.max(0, int(b.lostTicketFeeMinor, num(o.lost_ticket_fee_minor))),
      Math.max(0, int(b.subscriptionMonthlyMinor, num(o.subscription_monthly_minor))),
      Math.max(0, int(b.maxStayMinutes, 0)),
      Math.max(0, int(b.overstayFinePerHourMinor, 1000)),
      Math.max(0, int(b.baseFineMinor, 5000)), searchKey(name, slug, str(b.address)));
    const lot = lotOf(oid(req), num(r.lastInsertRowid))!;
    audit(oid(req), req.auth!.sub, 'lot.create', 'lot', num(lot.id), name);
    res.status(201).json({ lot: pubLot(oid(req), lot) });
  });
  app.patch('/api/lots/:id', (req, res) => {
    const lot = lotOf(oid(req), int(req.params.id));
    if (!lot) return res.status(404).json({ error: 'الموقف غير موجود' });
    const b = req.body ?? {};
    const slug = str(b.slug, String(lot.slug)).toLowerCase();
    if (!isValidSlug(slug)) return res.status(400).json({ error: 'رابط الموقف غير صالح' });
    if (one('SELECT id FROM lots WHERE slug=? AND id<>?', slug, lot.id))
      return res.status(409).json({ error: 'رابط الموقف مستخدم من قبل' });
    const name = str(b.name, String(lot.name));
    run(`UPDATE lots SET name=?, slug=?, address=?, city=?, open_hours=?, grace_minutes=?,
      hourly_rate_minor=?, daily_cap_minor=?, lost_ticket_fee_minor=?, subscription_monthly_minor=?,
      max_stay_minutes=?, overstay_fine_per_hour_minor=?, base_fine_minor=?, active=?, search_key=? WHERE id=? AND operator_id=?`,
      name, slug, str(b.address, String(lot.address)), str(b.city, String(lot.city)),
      str(b.openHours, String(lot.open_hours)),
      Math.max(0, int(b.graceMinutes, num(lot.grace_minutes))),
      Math.max(0, int(b.hourlyRateMinor, num(lot.hourly_rate_minor))),
      Math.max(0, int(b.dailyCapMinor, num(lot.daily_cap_minor))),
      Math.max(0, int(b.lostTicketFeeMinor, num(lot.lost_ticket_fee_minor))),
      Math.max(0, int(b.subscriptionMonthlyMinor, num(lot.subscription_monthly_minor))),
      Math.max(0, int(b.maxStayMinutes, num(lot.max_stay_minutes))),
      Math.max(0, int(b.overstayFinePerHourMinor, num(lot.overstay_fine_per_hour_minor))),
      Math.max(0, int(b.baseFineMinor, num(lot.base_fine_minor))),
      b.active === undefined ? num(lot.active) : (b.active ? 1 : 0),
      searchKey(name, slug, str(b.address, String(lot.address))), lot.id, oid(req));
    audit(oid(req), req.auth!.sub, 'lot.update', 'lot', num(lot.id), name);
    res.json({ lot: pubLot(oid(req), lotOf(oid(req), num(lot.id))!) });
  });
  app.delete('/api/lots/:id', (req, res) => {
    const lot = lotOf(oid(req), int(req.params.id));
    if (!lot) return res.status(404).json({ error: 'الموقف غير موجود' });
    const refs = num(one(`SELECT (SELECT COUNT(*) FROM tickets WHERE lot_id=?) +
      (SELECT COUNT(*) FROM spots WHERE lot_id=?) + (SELECT COUNT(*) FROM zones WHERE lot_id=?) AS c`,
      lot.id, lot.id, lot.id)?.c);
    if (refs > 0) return res.status(409).json({ error: 'لا يمكن حذف موقف له مناطق/مواقف/تذاكر — عطّله بدلًا من ذلك' });
    run('DELETE FROM lots WHERE id=? AND operator_id=?', lot.id, oid(req));
    audit(oid(req), req.auth!.sub, 'lot.delete', 'lot', num(lot.id), String(lot.name));
    res.json({ ok: true });
  });

  app.get('/api/zones', (req, res) => {
    const lotId = int(req.query.lotId);
    const rows = lotId
      ? all('SELECT * FROM zones WHERE operator_id=? AND lot_id=? ORDER BY sort, id', oid(req), lotId)
      : all('SELECT * FROM zones WHERE operator_id=? ORDER BY lot_id, sort, id', oid(req));
    res.json({ zones: rows });
  });
  app.post('/api/zones', (req, res) => {
    const lot = lotOf(oid(req), int(req.body?.lotId));
    if (!lot) return res.status(404).json({ error: 'الموقف غير موجود' });
    const name = str(req.body?.name);
    if (!name) return res.status(400).json({ error: 'أدخل اسم المنطقة' });
    const r = run('INSERT INTO zones (operator_id, lot_id, name, level, note, sort, search_key) VALUES (?,?,?,?,?,?,?)',
      oid(req), lot.id, name, str(req.body?.level), str(req.body?.note), int(req.body?.sort), searchKey(name));
    audit(oid(req), req.auth!.sub, 'zone.create', 'zone', num(r.lastInsertRowid), name);
    res.status(201).json({ zone: one('SELECT * FROM zones WHERE id=? AND operator_id=?', num(r.lastInsertRowid), oid(req)) });
  });
  app.patch('/api/zones/:id', (req, res) => {
    const zone = one('SELECT * FROM zones WHERE id=? AND operator_id=?', int(req.params.id), oid(req));
    if (!zone) return res.status(404).json({ error: 'المنطقة غير موجودة' });
    const name = str(req.body?.name, String(zone.name));
    run('UPDATE zones SET name=?, level=?, note=?, sort=?, search_key=? WHERE id=? AND operator_id=?',
      name, str(req.body?.level, String(zone.level)), str(req.body?.note, String(zone.note)),
      int(req.body?.sort, num(zone.sort)), searchKey(name), zone.id, oid(req));
    res.json({ zone: one('SELECT * FROM zones WHERE id=? AND operator_id=?', zone.id, oid(req)) });
  });
  app.delete('/api/zones/:id', (req, res) => {
    const zone = one('SELECT * FROM zones WHERE id=? AND operator_id=?', int(req.params.id), oid(req));
    if (!zone) return res.status(404).json({ error: 'المنطقة غير موجودة' });
    if (num(one('SELECT COUNT(*) AS c FROM spots WHERE zone_id=?', zone.id)?.c) > 0)
      return res.status(409).json({ error: 'لا يمكن حذف منطقة لها مواقف' });
    run('UPDATE tickets SET zone_id=NULL WHERE zone_id=? AND operator_id=?', zone.id, oid(req));
    run('DELETE FROM zones WHERE id=? AND operator_id=?', zone.id, oid(req));
    res.json({ ok: true });
  });

  const decorateSpot = (s: Row, occupied: Set<number>): Row => ({
    ...s, occupied: occupied.has(num(s.id)),
    zone_name: s.zone_id ? String(one('SELECT name FROM zones WHERE id=?', s.zone_id)?.name ?? '') : '',
    vehicle_label: isVehicleType(String(s.vehicle_type)) ? VEHICLE_TYPES[s.vehicle_type as keyof typeof VEHICLE_TYPES].labelAr : s.vehicle_type,
  });
  app.get('/api/spots', (req, res) => {
    const lotId = int(req.query.lotId);
    const rows = lotId
      ? all('SELECT * FROM spots WHERE operator_id=? AND lot_id=? ORDER BY code', oid(req), lotId)
      : all('SELECT * FROM spots WHERE operator_id=? ORDER BY lot_id, code', oid(req));
    const occupiedByLot = new Map<number, Set<number>>();
    const spots = rows.map((s) => {
      const lid = num(s.lot_id);
      if (!occupiedByLot.has(lid)) occupiedByLot.set(lid, occupiedSpotIds(oid(req), lid));
      return decorateSpot(s, occupiedByLot.get(lid)!);
    });
    res.json({ spots });
  });
  app.post('/api/spots', (req, res) => {
    const lot = lotOf(oid(req), int(req.body?.lotId));
    if (!lot) return res.status(404).json({ error: 'الموقف غير موجود' });
    const zoneId = int(req.body?.zoneId) || null;
    if (zoneId && !one('SELECT id FROM zones WHERE id=? AND operator_id=? AND lot_id=?', zoneId, oid(req), lot.id))
      return res.status(404).json({ error: 'المنطقة غير موجودة في هذا الموقف' });
    const vehicleType = isVehicleType(req.body?.vehicleType) ? req.body.vehicleType : 'car';
    const status = ['active', 'reserved', 'maintenance'].includes(str(req.body?.status)) ? str(req.body?.status) : 'active';
    // Bulk: {prefix, count, startAt} creates prefix-01.. ; single: {code}
    const count = Math.min(500, Math.max(0, int(req.body?.count)));
    const codes: string[] = [];
    if (count > 0) {
      const prefix = str(req.body?.prefix, 'A') || 'A';
      const startAt = Math.max(1, int(req.body?.startAt, 1));
      for (let i = 0; i < count; i++) codes.push(`${prefix}-${String(startAt + i).padStart(2, '0')}`);
    } else if (str(req.body?.code)) codes.push(str(req.body?.code));
    if (!codes.length) return res.status(400).json({ error: 'أدخل رمز الموقف أو عددًا للإنشاء الجماعي' });
    let created = 0;
    for (const code of codes) {
      const r = run(`INSERT OR IGNORE INTO spots (operator_id, lot_id, zone_id, code, vehicle_type, status, note)
        VALUES (?,?,?,?,?,?,?)`, oid(req), lot.id, zoneId, code, vehicleType, status, str(req.body?.note));
      created += num(r.changes);
    }
    if (!created) return res.status(409).json({ error: 'رمز الموقف مستخدم من قبل في هذا الموقف' });
    audit(oid(req), req.auth!.sub, 'spot.create', 'lot', num(lot.id), `${created} موقف`);
    res.status(201).json({ created });
  });
  app.patch('/api/spots/:id', (req, res) => {
    const spot = one('SELECT * FROM spots WHERE id=? AND operator_id=?', int(req.params.id), oid(req));
    if (!spot) return res.status(404).json({ error: 'الموقف الفرعي غير موجود' });
    const code = str(req.body?.code, String(spot.code));
    if (one('SELECT id FROM spots WHERE lot_id=? AND code=? AND id<>?', spot.lot_id, code, spot.id))
      return res.status(409).json({ error: 'رمز الموقف مستخدم من قبل في هذا الموقف' });
    const zoneId = req.body?.zoneId === undefined ? spot.zone_id : (int(req.body.zoneId) || null);
    if (zoneId && !one('SELECT id FROM zones WHERE id=? AND operator_id=? AND lot_id=?', zoneId, oid(req), spot.lot_id))
      return res.status(404).json({ error: 'المنطقة غير موجودة في هذا الموقف' });
    run('UPDATE spots SET code=?, zone_id=?, vehicle_type=?, status=?, note=? WHERE id=? AND operator_id=?',
      code, zoneId,
      isVehicleType(req.body?.vehicleType) ? req.body.vehicleType : spot.vehicle_type,
      ['active', 'reserved', 'maintenance'].includes(str(req.body?.status)) ? str(req.body?.status) : spot.status,
      str(req.body?.note, String(spot.note)), spot.id, oid(req));
    const updated = one('SELECT * FROM spots WHERE id=? AND operator_id=?', spot.id, oid(req))!;
    res.json({ spot: decorateSpot(updated, occupiedSpotIds(oid(req), num(updated.lot_id))) });
  });
  app.delete('/api/spots/:id', (req, res) => {
    const spot = one('SELECT * FROM spots WHERE id=? AND operator_id=?', int(req.params.id), oid(req));
    if (!spot) return res.status(404).json({ error: 'الموقف الفرعي غير موجود' });
    if (one("SELECT id FROM tickets WHERE spot_id=? AND status='active'", spot.id))
      return res.status(409).json({ error: 'الموقف مشغول حاليًا — لا يمكن حذفه' });
    run('UPDATE tickets SET spot_id=NULL WHERE spot_id=? AND operator_id=?', spot.id, oid(req));
    run('UPDATE subscriptions SET spot_id=NULL WHERE spot_id=? AND operator_id=?', spot.id, oid(req));
    run('DELETE FROM spots WHERE id=? AND operator_id=?', spot.id, oid(req));
    res.json({ ok: true });
  });

  // ---------- Tickets: entry / board / exit ----------
  app.get('/api/tickets', (req, res) => {
    const status = str(req.query.status);
    const lotId = int(req.query.lotId);
    const q = str(req.query.q);
    let rows = all(`SELECT * FROM tickets WHERE operator_id=?
      ${status ? 'AND status=?' : ''} ${lotId ? 'AND lot_id=?' : ''}
      ORDER BY entry_at DESC LIMIT 500`,
      oid(req), ...(status ? [status] : []), ...(lotId ? [lotId] : []));
    if (q) rows = rows.filter((t) => plateMatches(q, String(t.plate)) ||
      String(t.search_key).includes(normalizeArabic(q)) || String(t.code).toLowerCase().includes(q.toLowerCase()));
    res.json({ tickets: rows.map(decorateTicket) });
  });
  app.post('/api/tickets', async (req, res) => {
    const b = req.body ?? {};
    const lot = lotOf(oid(req), int(b.lotId));
    if (!lot) return res.status(404).json({ error: 'الموقف غير موجود' });
    if (!num(lot.active)) return res.status(409).json({ error: 'الموقف معطّل حاليًا' });
    const plate = normalizePlate(str(b.plate));
    if (!isValidPlate(plate)) return res.status(400).json({ error: 'أدخل رقم لوحة صحيحًا (3 أحرف/أرقام على الأقل)' });
    const vehicleType = isVehicleType(b.vehicleType) ? b.vehicleType : 'car';
    const entryAt = b.entryAt && !Number.isNaN(Date.parse(str(b.entryAt)))
      ? new Date(str(b.entryAt)).toISOString() : new Date().toISOString();
    const key = plateKey(plate);
    if (one("SELECT id FROM tickets WHERE operator_id=? AND lot_id=? AND plate_key=? AND status='active'", oid(req), lot.id, key))
      return res.status(409).json({ error: 'هذه اللوحة داخل الموقف أصلًا — تحقق من لوحة المركبات' });
    // Subscription coverage is decided at entry and frozen on the ticket.
    const entryDate = entryAt.slice(0, 10);
    const sub = all('SELECT * FROM subscriptions WHERE operator_id=? AND plate_key=? ORDER BY end_date DESC', oid(req), key)
      .find((s) => subscriptionCovers(
        { startDate: String(s.start_date), endDate: String(s.end_date), plate: String(s.plate), lotId: s.lot_id === null ? null : num(s.lot_id) },
        plate, entryDate, num(lot.id)));
    // Spot assignment: explicit spot, else first free active spot (zone-scoped if asked).
    const occupied = occupiedSpotIds(oid(req), num(lot.id));
    let spot: Row | undefined;
    const wantedSpotId = int(b.spotId);
    const wantedZoneId = int(b.zoneId);
    if (wantedSpotId) {
      spot = one('SELECT * FROM spots WHERE id=? AND operator_id=? AND lot_id=?', wantedSpotId, oid(req), lot.id);
      if (!spot) return res.status(404).json({ error: 'الموقف الفرعي غير موجود' });
      if (occupied.has(num(spot.id))) return res.status(409).json({ error: 'الموقف الفرعي مشغول' });
      if (String(spot.status) === 'maintenance') return res.status(409).json({ error: 'الموقف الفرعي تحت الصيانة' });
      if (String(spot.status) === 'reserved' && !(sub && num(sub.spot_id) === num(spot.id)))
        return res.status(409).json({ error: 'الموقف الفرعي محجوز لمشترك' });
    } else {
      const candidates = all(`SELECT * FROM spots WHERE operator_id=? AND lot_id=? AND status='active'
        ${wantedZoneId ? 'AND zone_id=?' : ''} ORDER BY (vehicle_type=?) DESC, code`,
        oid(req), lot.id, ...(wantedZoneId ? [wantedZoneId] : []), vehicleType);
      const anySpots = num(one('SELECT COUNT(*) AS c FROM spots WHERE operator_id=? AND lot_id=?', oid(req), lot.id)?.c);
      spot = candidates.find((s) => !occupied.has(num(s.id)));
      if (!spot && anySpots > 0)
        return res.status(409).json({ error: wantedZoneId ? 'المنطقة ممتلئة' : 'الموقف ممتلئ — لا مواقف شاغرة' });
    }
    let code = ticketCode(Date.now() % 100000000 + Math.floor(Math.random() * 100000));
    while (one('SELECT id FROM tickets WHERE operator_id=? AND code=?', oid(req), code))
      code = ticketCode(Math.floor(Math.random() * 100000000));
    const r = run(`INSERT INTO tickets (operator_id, lot_id, zone_id, spot_id, subscription_id, code, plate,
      plate_key, vehicle_type, driver_name, phone, entry_at, covered, notes, search_key)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      oid(req), lot.id, spot ? spot.zone_id : (wantedZoneId || null), spot ? spot.id : null,
      sub ? sub.id : null, code, plate, key, vehicleType, str(b.driverName),
      b.phone ? normalizePhone(str(b.phone)) : '', entryAt, sub ? 1 : 0, str(b.notes),
      searchKey(plate, code, str(b.driverName)));
    const ticket = one('SELECT * FROM tickets WHERE id=? AND operator_id=?', num(r.lastInsertRowid), oid(req))!;
    audit(oid(req), req.auth!.sub, 'ticket.entry', 'ticket', num(ticket.id), `${plate} @ ${String(lot.name)}`);
    if (sub) notify(oid(req), 'subscription_entry', String(sub.phone || ''),
      `دخلت المركبة ${plate} إلى ${String(lot.name)} باشتراك شهري — بدون رسوم.`);
    res.status(201).json({ ticket: decorateTicket(ticket), qrDataUrl: await ticketQr(ticket), covered: Boolean(sub) });
  });
  const ticketOf = (req: Request): Row | undefined =>
    one('SELECT * FROM tickets WHERE id=? AND operator_id=?', int(req.params.id), oid(req));
  app.get('/api/tickets/:id', async (req, res) => {
    const t = ticketOf(req);
    if (!t) return res.status(404).json({ error: 'التذكرة غير موجودة' });
    const lot = lotOf(oid(req), num(t.lot_id))!;
    const quote = String(t.status) === 'active'
      ? computeFee({ entryAt: String(t.entry_at), exitAt: new Date().toISOString(), tariff: tariffOf(lot), vehicleType: String(t.vehicle_type), subscriptionCovered: num(t.covered) === 1 })
      : null;
    res.json({ ticket: decorateTicket(t), quote, qrDataUrl: await ticketQr(t) });
  });
  app.post('/api/tickets/:id/quote', (req, res) => {
    const t = ticketOf(req);
    if (!t) return res.status(404).json({ error: 'التذكرة غير موجودة' });
    const lot = lotOf(oid(req), num(t.lot_id))!;
    const exitAt = req.body?.exitAt && !Number.isNaN(Date.parse(str(req.body.exitAt)))
      ? new Date(str(req.body.exitAt)).toISOString() : new Date().toISOString();
    const lost = Boolean(req.body?.lostTicket);
    const fee = computeFee({
      entryAt: String(t.entry_at), exitAt, tariff: tariffOf(lot),
      vehicleType: String(t.vehicle_type), subscriptionCovered: num(t.covered) === 1, lostTicket: lost,
    });
    const overstay = num(t.covered) === 1 ? computeOverstay({ entryAt: String(t.entry_at), exitAt, maxStayMinutes: 0, finePerHourMinor: 0 })
      : computeOverstay({
        entryAt: String(t.entry_at), exitAt, maxStayMinutes: num(lot.max_stay_minutes),
        finePerHourMinor: num(lot.overstay_fine_per_hour_minor), graceMinutes: num(lot.grace_minutes),
      });
    res.json({ quote: fee, overstay, totalMinor: fee.feeMinor + overstay.fineMinor, exitAt });
  });
  app.post('/api/tickets/:id/exit', async (req, res) => {
    const t = ticketOf(req);
    if (!t) return res.status(404).json({ error: 'التذكرة غير موجودة' });
    if (String(t.status) !== 'active') return res.status(409).json({ error: 'التذكرة مغلقة أصلًا' });
    const lot = lotOf(oid(req), num(t.lot_id))!;
    const exitAt = req.body?.exitAt && !Number.isNaN(Date.parse(str(req.body.exitAt)))
      ? new Date(str(req.body.exitAt)).toISOString() : new Date().toISOString();
    if (Date.parse(exitAt) <= Date.parse(String(t.entry_at)))
      return res.status(400).json({ error: 'وقت الخروج يجب أن يكون بعد وقت الدخول' });
    const lost = Boolean(req.body?.lostTicket);
    const fee = computeFee({
      entryAt: String(t.entry_at), exitAt, tariff: tariffOf(lot),
      vehicleType: String(t.vehicle_type), subscriptionCovered: num(t.covered) === 1, lostTicket: lost,
    });
    const overstay = num(t.covered) === 1 ? { fineMinor: 0, isOverstay: false, overstayMinutes: 0, startedHours: 0 }
      : computeOverstay({
        entryAt: String(t.entry_at), exitAt, maxStayMinutes: num(lot.max_stay_minutes),
        finePerHourMinor: num(lot.overstay_fine_per_hour_minor), graceMinutes: num(lot.grace_minutes),
      });
    const totalMinor = fee.feeMinor + overstay.fineMinor;
    const paidMinor = req.body?.paidMinor === undefined ? totalMinor
      : Math.min(totalMinor, Math.max(0, int(req.body.paidMinor)));
    const payMethod = methodOf(req.body?.paymentMethod);
    run(`UPDATE tickets SET exit_at=?, status=?, lost_ticket=?, fee_minor=?, fine_minor=?,
      total_minor=?, paid_minor=?, payment_method=? WHERE id=? AND operator_id=?`,
      exitAt, lost ? 'lost' : 'closed', lost ? 1 : 0, fee.feeMinor, overstay.fineMinor,
      totalMinor, paidMinor, totalMinor > 0 ? payMethod : '', t.id, oid(req));
    let violation: Row | null = null;
    if (overstay.isOverstay && overstay.fineMinor > 0) {
      const vr = run(`INSERT INTO violations (operator_id, lot_id, ticket_id, plate, plate_key, type,
        description, fine_minor, status, resolved_at) VALUES (?,?,?,?,?,?,?,?,?,datetime('now'))`,
        oid(req), lot.id, t.id, t.plate, t.plate_key, 'overstay',
        `تجاوز الحد الأقصى للوقوف بمقدار ${overstay.overstayMinutes} دقيقة`, overstay.fineMinor,
        paidMinor >= totalMinor ? 'paid' : 'open');
      violation = one('SELECT * FROM violations WHERE id=?', num(vr.lastInsertRowid)) ?? null;
    }
    let payment: Row | null = null;
    if (paidMinor > 0)
      payment = recordPayment(oid(req), {
        lotId: num(lot.id), ticketId: num(t.id), amountMinor: paidMinor, method: payMethod,
        kind: lost ? 'lost_ticket' : 'parking',
        note: `${String(t.plate)} · ${String(t.code)}`,
      });
    audit(oid(req), req.auth!.sub, 'ticket.exit', 'ticket', num(t.id),
      `${String(t.plate)} total=${totalMinor} paid=${paidMinor}${lost ? ' lost' : ''}`);
    const updated = one('SELECT * FROM tickets WHERE id=? AND operator_id=?', t.id, oid(req))!;
    res.json({ ticket: decorateTicket(updated), fee, overstay, payment, violation, qrDataUrl: await ticketQr(updated) });
  });
  app.post('/api/tickets/:id/void', (req, res) => {
    const t = ticketOf(req);
    if (!t) return res.status(404).json({ error: 'التذكرة غير موجودة' });
    if (String(t.status) !== 'active') return res.status(409).json({ error: 'التذكرة مغلقة أصلًا' });
    run("UPDATE tickets SET status='void', exit_at=? WHERE id=? AND operator_id=?",
      new Date().toISOString(), t.id, oid(req));
    audit(oid(req), req.auth!.sub, 'ticket.void', 'ticket', num(t.id), String(t.plate));
    res.json({ ticket: decorateTicket(one('SELECT * FROM tickets WHERE id=? AND operator_id=?', t.id, oid(req))!) });
  });

  // ---------- Subscriptions ----------
  app.get('/api/subscriptions', (req, res) => {
    const q = str(req.query.q); const status = str(req.query.status);
    let rows = all('SELECT * FROM subscriptions WHERE operator_id=? ORDER BY end_date', oid(req))
      .map((s) => decorateSubscription(s));
    if (status) rows = rows.filter((s) => s.status === status);
    if (q) rows = rows.filter((s) => plateMatches(q, String(s.plate)) ||
      String(s.search_key).includes(normalizeArabic(q)));
    res.json({ subscriptions: rows });
  });
  app.post('/api/subscriptions', (req, res) => {
    const b = req.body ?? {};
    const holderName = str(b.holderName);
    const plate = normalizePlate(str(b.plate));
    if (!holderName) return res.status(400).json({ error: 'أدخل اسم المشترك' });
    if (!isValidPlate(plate)) return res.status(400).json({ error: 'أدخل رقم لوحة صحيحًا' });
    const lotId = int(b.lotId) || null;
    const lot = lotId ? lotOf(oid(req), lotId) : undefined;
    if (lotId && !lot) return res.status(404).json({ error: 'الموقف غير موجود' });
    const months = Math.min(24, Math.max(1, int(b.months, 1)));
    const startDate = isDate(b.startDate) ? b.startDate : todayISO();
    const period = newSubscriptionPeriod(months, startDate);
    const monthly = lot ? num(lot.subscription_monthly_minor) : num(operatorOf(oid(req)).subscription_monthly_minor);
    const priceMinor = b.priceMinor === undefined ? monthly * months : Math.max(0, int(b.priceMinor));
    const spotId = int(b.spotId) || null;
    if (spotId && !one('SELECT id FROM spots WHERE id=? AND operator_id=?', spotId, oid(req)))
      return res.status(404).json({ error: 'الموقف الفرعي غير موجود' });
    const r = run(`INSERT INTO subscriptions (operator_id, lot_id, spot_id, holder_name, phone, plate,
      plate_key, vehicle_type, months, start_date, end_date, price_minor, notes, search_key)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      oid(req), lotId, spotId, holderName, b.phone ? normalizePhone(str(b.phone)) : '', plate,
      plateKey(plate), isVehicleType(b.vehicleType) ? b.vehicleType : 'car', months,
      period.startDate, period.endDate, priceMinor, str(b.notes),
      searchKey(holderName, plate, str(b.phone)));
    const sub = one('SELECT * FROM subscriptions WHERE id=? AND operator_id=?', num(r.lastInsertRowid), oid(req))!;
    let payment: Row | null = null;
    if (priceMinor > 0 && b.recordPayment !== false)
      payment = recordPayment(oid(req), {
        lotId, subscriptionId: num(sub.id), amountMinor: priceMinor,
        method: methodOf(b.paymentMethod), kind: 'subscription', note: `${holderName} · ${plate}`,
      });
    notify(oid(req), 'subscription_created', String(sub.phone || ''),
      `مرحبًا ${holderName}، اشتراكك الشهري للمركبة ${plate} فعّال حتى ${period.endDate}.`);
    audit(oid(req), req.auth!.sub, 'subscription.create', 'subscription', num(sub.id), plate);
    res.status(201).json({ subscription: decorateSubscription(sub), payment });
  });
  app.patch('/api/subscriptions/:id', (req, res) => {
    const sub = one('SELECT * FROM subscriptions WHERE id=? AND operator_id=?', int(req.params.id), oid(req));
    if (!sub) return res.status(404).json({ error: 'الاشتراك غير موجود' });
    const b = req.body ?? {};
    const plate = b.plate === undefined ? String(sub.plate) : normalizePlate(str(b.plate));
    if (!isValidPlate(plate)) return res.status(400).json({ error: 'أدخل رقم لوحة صحيحًا' });
    const lotId = b.lotId === undefined ? sub.lot_id : (int(b.lotId) || null);
    if (lotId && !lotOf(oid(req), num(lotId))) return res.status(404).json({ error: 'الموقف غير موجود' });
    const holderName = str(b.holderName, String(sub.holder_name));
    run(`UPDATE subscriptions SET holder_name=?, phone=?, plate=?, plate_key=?, vehicle_type=?,
      lot_id=?, spot_id=?, price_minor=?, notes=?, search_key=? WHERE id=? AND operator_id=?`,
      holderName, b.phone === undefined ? sub.phone : normalizePhone(str(b.phone)), plate, plateKey(plate),
      isVehicleType(b.vehicleType) ? b.vehicleType : sub.vehicle_type, lotId,
      b.spotId === undefined ? sub.spot_id : (int(b.spotId) || null),
      b.priceMinor === undefined ? sub.price_minor : Math.max(0, int(b.priceMinor)),
      str(b.notes, String(sub.notes)), searchKey(holderName, plate), sub.id, oid(req));
    res.json({ subscription: decorateSubscription(one('SELECT * FROM subscriptions WHERE id=? AND operator_id=?', sub.id, oid(req))!) });
  });
  app.post('/api/subscriptions/:id/renew', (req, res) => {
    const sub = one('SELECT * FROM subscriptions WHERE id=? AND operator_id=?', int(req.params.id), oid(req));
    if (!sub) return res.status(404).json({ error: 'الاشتراك غير موجود' });
    const months = Math.min(24, Math.max(1, int(req.body?.months, 1)));
    const today = todayISO();
    const renewal = planRenewal({ startDate: String(sub.start_date), endDate: String(sub.end_date) }, months, today);
    // Keep the original start while chaining early; restart from today when expired.
    const startDate = today <= String(sub.end_date) ? String(sub.start_date) : renewal.startDate;
    const lot = sub.lot_id ? lotOf(oid(req), num(sub.lot_id)) : undefined;
    const monthly = lot ? num(lot.subscription_monthly_minor) : num(operatorOf(oid(req)).subscription_monthly_minor);
    const priceMinor = req.body?.priceMinor === undefined ? monthly * months : Math.max(0, int(req.body.priceMinor));
    run('UPDATE subscriptions SET start_date=?, end_date=?, months=months+?, price_minor=? WHERE id=? AND operator_id=?',
      startDate, renewal.endDate, months, priceMinor, sub.id, oid(req));
    let payment: Row | null = null;
    if (priceMinor > 0 && req.body?.recordPayment !== false)
      payment = recordPayment(oid(req), {
        lotId: sub.lot_id === null ? null : num(sub.lot_id), subscriptionId: num(sub.id),
        amountMinor: priceMinor, method: methodOf(req.body?.paymentMethod), kind: 'subscription',
        note: `تجديد ${String(sub.holder_name)} · ${String(sub.plate)}`,
      });
    notify(oid(req), 'subscription_renewed', String(sub.phone || ''),
      `تم تجديد اشتراك المركبة ${String(sub.plate)} حتى ${renewal.endDate}.`);
    audit(oid(req), req.auth!.sub, 'subscription.renew', 'subscription', num(sub.id), renewal.endDate);
    res.json({
      subscription: decorateSubscription(one('SELECT * FROM subscriptions WHERE id=? AND operator_id=?', sub.id, oid(req))!),
      payment, renewal,
    });
  });
  app.delete('/api/subscriptions/:id', (req, res) => {
    const sub = one('SELECT * FROM subscriptions WHERE id=? AND operator_id=?', int(req.params.id), oid(req));
    if (!sub) return res.status(404).json({ error: 'الاشتراك غير موجود' });
    run('UPDATE tickets SET subscription_id=NULL WHERE subscription_id=? AND operator_id=?', sub.id, oid(req));
    run('UPDATE payments SET subscription_id=NULL WHERE subscription_id=? AND operator_id=?', sub.id, oid(req));
    run('DELETE FROM subscriptions WHERE id=? AND operator_id=?', sub.id, oid(req));
    audit(oid(req), req.auth!.sub, 'subscription.delete', 'subscription', num(sub.id), String(sub.plate));
    res.json({ ok: true });
  });

  // ---------- Violations ----------
  app.get('/api/violations', (req, res) => {
    const status = str(req.query.status); const q = str(req.query.q);
    let rows = all(`SELECT v.*, l.name AS lot_name FROM violations v JOIN lots l ON l.id=v.lot_id
      WHERE v.operator_id=? ${status ? 'AND v.status=?' : ''} ORDER BY v.created_at DESC LIMIT 500`,
      oid(req), ...(status ? [status] : []));
    if (q) rows = rows.filter((v) => plateMatches(q, String(v.plate)));
    res.json({
      violations: rows.map((v) => ({
        ...v, type_label: isViolationType(String(v.type)) ? VIOLATION_TYPES[v.type as keyof typeof VIOLATION_TYPES].labelAr : v.type,
      })),
    });
  });
  app.post('/api/violations', (req, res) => {
    const b = req.body ?? {};
    const lot = lotOf(oid(req), int(b.lotId));
    if (!lot) return res.status(404).json({ error: 'الموقف غير موجود' });
    const plate = normalizePlate(str(b.plate));
    if (!isValidPlate(plate)) return res.status(400).json({ error: 'أدخل رقم لوحة صحيحًا' });
    const type = isViolationType(b.type) ? b.type : 'other';
    const fineMinor = b.fineMinor === undefined
      ? violationFine(type, num(lot.base_fine_minor)) : Math.max(0, int(b.fineMinor));
    const r = run(`INSERT INTO violations (operator_id, lot_id, plate, plate_key, type, description, fine_minor)
      VALUES (?,?,?,?,?,?,?)`, oid(req), lot.id, plate, plateKey(plate), type, str(b.description), fineMinor);
    audit(oid(req), req.auth!.sub, 'violation.create', 'violation', num(r.lastInsertRowid), `${plate} ${type}`);
    res.status(201).json({ violation: one('SELECT * FROM violations WHERE id=? AND operator_id=?', num(r.lastInsertRowid), oid(req)) });
  });
  app.post('/api/violations/:id/pay', (req, res) => {
    const v = one('SELECT * FROM violations WHERE id=? AND operator_id=?', int(req.params.id), oid(req));
    if (!v) return res.status(404).json({ error: 'المخالفة غير موجودة' });
    if (String(v.status) !== 'open') return res.status(409).json({ error: 'المخالفة مغلقة أصلًا' });
    run("UPDATE violations SET status='paid', resolved_at=datetime('now') WHERE id=? AND operator_id=?", v.id, oid(req));
    const payment = num(v.fine_minor) > 0 ? recordPayment(oid(req), {
      lotId: num(v.lot_id), violationId: num(v.id), amountMinor: num(v.fine_minor),
      method: methodOf(req.body?.paymentMethod), kind: 'fine', note: `${String(v.plate)} · مخالفة`,
    }) : null;
    audit(oid(req), req.auth!.sub, 'violation.pay', 'violation', num(v.id), String(v.plate));
    res.json({ violation: one('SELECT * FROM violations WHERE id=? AND operator_id=?', v.id, oid(req)), payment });
  });
  app.post('/api/violations/:id/waive', (req, res) => {
    const v = one('SELECT * FROM violations WHERE id=? AND operator_id=?', int(req.params.id), oid(req));
    if (!v) return res.status(404).json({ error: 'المخالفة غير موجودة' });
    if (String(v.status) !== 'open') return res.status(409).json({ error: 'المخالفة مغلقة أصلًا' });
    run("UPDATE violations SET status='waived', resolved_at=datetime('now') WHERE id=? AND operator_id=?", v.id, oid(req));
    audit(oid(req), req.auth!.sub, 'violation.waive', 'violation', num(v.id), String(v.plate));
    res.json({ violation: one('SELECT * FROM violations WHERE id=? AND operator_id=?', v.id, oid(req)) });
  });

  // ---------- Shifts & Z-report ----------
  const shiftPayments = (operatorId: number, shiftId: number): Row[] =>
    all('SELECT * FROM payments WHERE operator_id=? AND shift_id=? ORDER BY paid_at', operatorId, shiftId);
  const zOf = (operatorId: number, shift: Row) => zReport(
    shiftPayments(operatorId, num(shift.id)).map((p) => ({
      method: String(p.method), kind: String(p.kind), amountMinor: num(p.amount_minor),
    })),
    num(shift.opening_cash_minor),
    shift.counted_cash_minor === null ? null : num(shift.counted_cash_minor));
  app.get('/api/shifts', (req, res) => {
    const rows = all('SELECT * FROM shifts WHERE operator_id=? ORDER BY id DESC LIMIT 100', oid(req));
    res.json({ shifts: rows.map((s) => ({ ...s, z: zOf(oid(req), s) })) });
  });
  app.post('/api/shifts/open', (req, res) => {
    if (openShiftId(oid(req))) return res.status(409).json({ error: 'هناك وردية مفتوحة أصلًا — أغلقها أولًا' });
    const lotId = int(req.body?.lotId) || null;
    if (lotId && !lotOf(oid(req), lotId)) return res.status(404).json({ error: 'الموقف غير موجود' });
    const user = one('SELECT name FROM users WHERE id=? AND operator_id=?', req.auth!.sub, oid(req));
    const r = run(`INSERT INTO shifts (operator_id, lot_id, opened_by, opened_by_name, opening_cash_minor, note)
      VALUES (?,?,?,?,?,?)`, oid(req), lotId, req.auth!.sub, String(user?.name ?? ''),
      Math.max(0, int(req.body?.openingCashMinor)), str(req.body?.note));
    const shift = one('SELECT * FROM shifts WHERE id=? AND operator_id=?', num(r.lastInsertRowid), oid(req))!;
    audit(oid(req), req.auth!.sub, 'shift.open', 'shift', num(shift.id));
    res.status(201).json({ shift: { ...shift, z: zOf(oid(req), shift) } });
  });
  app.get('/api/shifts/:id/z-report', (req, res) => {
    const shift = one('SELECT * FROM shifts WHERE id=? AND operator_id=?', int(req.params.id), oid(req));
    if (!shift) return res.status(404).json({ error: 'الوردية غير موجودة' });
    res.json({ shift, z: zOf(oid(req), shift), payments: shiftPayments(oid(req), num(shift.id)) });
  });
  app.post('/api/shifts/:id/close', (req, res) => {
    const shift = one('SELECT * FROM shifts WHERE id=? AND operator_id=?', int(req.params.id), oid(req));
    if (!shift) return res.status(404).json({ error: 'الوردية غير موجودة' });
    if (String(shift.status) !== 'open') return res.status(409).json({ error: 'الوردية مغلقة أصلًا' });
    const counted = Math.max(0, int(req.body?.countedCashMinor));
    const z = zReport(shiftPayments(oid(req), num(shift.id)).map((p) => ({
      method: String(p.method), kind: String(p.kind), amountMinor: num(p.amount_minor),
    })), num(shift.opening_cash_minor), counted);
    run(`UPDATE shifts SET status='closed', closed_at=datetime('now'), counted_cash_minor=?,
      expected_cash_minor=?, variance_minor=?, note=? WHERE id=? AND operator_id=?`,
      counted, z.expectedCashMinor, z.varianceMinor,
      str(req.body?.note, String(shift.note)), shift.id, oid(req));
    audit(oid(req), req.auth!.sub, 'shift.close', 'shift', num(shift.id),
      `total=${z.totalMinor} variance=${z.varianceMinor}`);
    const closed = one('SELECT * FROM shifts WHERE id=? AND operator_id=?', shift.id, oid(req))!;
    res.json({ shift: closed, z });
  });

  // ---------- Payments, dashboard, reports ----------
  app.get('/api/payments', (req, res) => {
    const rows = all('SELECT * FROM payments WHERE operator_id=? ORDER BY paid_at DESC LIMIT 500', oid(req));
    res.json({ payments: rows });
  });
  app.get('/api/dashboard', (req, res) => {
    const operatorId = oid(req); const today = todayISO();
    const lots = all('SELECT * FROM lots WHERE operator_id=? ORDER BY id', operatorId)
      .map((l) => pubLot(operatorId, l));
    const totals = lots.reduce((acc, l) => ({
      total: acc.total + l.availability.total, occupied: acc.occupied + l.availability.occupied,
      free: acc.free + l.availability.free, activeTickets: acc.activeTickets + l.availability.activeTickets,
    }), { total: 0, occupied: 0, free: 0, activeTickets: 0 });
    const todayRevenue = num(one(
      "SELECT COALESCE(SUM(amount_minor),0) AS s FROM payments WHERE operator_id=? AND date(paid_at)=date('now')", operatorId)?.s);
    const entriesToday = num(one(
      "SELECT COUNT(*) AS c FROM tickets WHERE operator_id=? AND date(entry_at)=date('now')", operatorId)?.c);
    const exitsToday = num(one(
      "SELECT COUNT(*) AS c FROM tickets WHERE operator_id=? AND exit_at IS NOT NULL AND date(exit_at)=date('now') AND status IN ('closed','lost')", operatorId)?.c);
    const recent = all(`SELECT entry_at, exit_at FROM tickets WHERE operator_id=?
      AND entry_at >= datetime('now','-30 days')`, operatorId)
      .map((t) => ({ entryAt: String(t.entry_at), exitAt: t.exit_at ? String(t.exit_at) : null }));
    const subs = all('SELECT * FROM subscriptions WHERE operator_id=?', operatorId)
      .map((s) => decorateSubscription(s, today));
    const openViolations = one(
      "SELECT COUNT(*) AS c, COALESCE(SUM(fine_minor),0) AS s FROM violations WHERE operator_id=? AND status='open'", operatorId);
    const revenue7d = all(`SELECT date(paid_at) AS day, SUM(amount_minor) AS total FROM payments
      WHERE operator_id=? AND paid_at >= datetime('now','-7 days') GROUP BY day ORDER BY day`, operatorId);
    const openShift = one("SELECT * FROM shifts WHERE operator_id=? AND status='open' ORDER BY id DESC LIMIT 1", operatorId);
    res.json({
      lots, totals: { ...totals, pct: totals.total ? Math.round((totals.occupied / totals.total) * 100) : 0 },
      today: { revenueMinor: todayRevenue, entries: entriesToday, exits: exitsToday },
      peak: peakHourAnalytics(recent), averageStayMinutes: averageStayMinutes(recent),
      subscriptions: {
        active: subs.filter((s) => s.status === 'active' || s.status === 'expiring_soon').length,
        expiringSoon: subs.filter((s) => s.status === 'expiring_soon'),
        expired: subs.filter((s) => s.status === 'expired').length,
      },
      violations: { open: num(openViolations?.c), openFineMinor: num(openViolations?.s) },
      revenue7d, openShift: openShift ? { ...openShift, z: zOf(operatorId, openShift) } : null,
    });
  });
  const csvReply = (res: Response, filename: string, csv: string) => {
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  };
  app.get('/api/reports/tickets.csv', (req, res) => {
    const currency = String(operatorOf(oid(req)).currency);
    const rows = all(`SELECT t.*, l.name AS lot_name FROM tickets t JOIN lots l ON l.id=t.lot_id
      WHERE t.operator_id=? ORDER BY t.entry_at DESC LIMIT 5000`, oid(req));
    csvReply(res, 'mawqif-tickets.csv', buildCsv(
      ['الكود', 'اللوحة', 'الموقف', 'نوع المركبة', 'الدخول', 'الخروج', 'الحالة', 'اشتراك', 'الرسوم', 'الغرامة', 'المجموع', 'المدفوع', 'طريقة الدفع'],
      rows.map((t) => [t.code as string, t.plate as string, t.lot_name as string, t.vehicle_type as string,
        t.entry_at as string, (t.exit_at as string) ?? '', t.status as string, num(t.covered) ? 'نعم' : 'لا',
        moneyAr(num(t.fee_minor), currency), moneyAr(num(t.fine_minor), currency),
        moneyAr(num(t.total_minor), currency), moneyAr(num(t.paid_minor), currency), t.payment_method as string])));
  });
  app.get('/api/reports/payments.csv', (req, res) => {
    const currency = String(operatorOf(oid(req)).currency);
    const rows = all('SELECT * FROM payments WHERE operator_id=? ORDER BY paid_at DESC LIMIT 5000', oid(req));
    csvReply(res, 'mawqif-payments.csv', buildCsv(
      ['الإيصال', 'التاريخ', 'النوع', 'الطريقة', 'المبلغ', 'ملاحظة'],
      rows.map((p) => [p.receipt_code as string, p.paid_at as string, p.kind as string,
        p.method as string, moneyAr(num(p.amount_minor), currency), p.note as string])));
  });
  app.get('/api/reports/subscriptions.csv', (req, res) => {
    const currency = String(operatorOf(oid(req)).currency);
    const rows = all('SELECT * FROM subscriptions WHERE operator_id=? ORDER BY end_date LIMIT 5000', oid(req))
      .map((s) => decorateSubscription(s));
    csvReply(res, 'mawqif-subscriptions.csv', buildCsv(
      ['المشترك', 'الهاتف', 'اللوحة', 'الموقف', 'البداية', 'النهاية', 'الحالة', 'السعر'],
      rows.map((s) => [s.holder_name as string, s.phone as string, s.plate as string,
        s.lot_name as string, s.start_date as string, s.end_date as string,
        s.statusAr as string, moneyAr(num(s.price_minor), currency)])));
  });
  app.get('/api/reports/violations.csv', (req, res) => {
    const currency = String(operatorOf(oid(req)).currency);
    const rows = all(`SELECT v.*, l.name AS lot_name FROM violations v JOIN lots l ON l.id=v.lot_id
      WHERE v.operator_id=? ORDER BY v.created_at DESC LIMIT 5000`, oid(req));
    csvReply(res, 'mawqif-violations.csv', buildCsv(
      ['اللوحة', 'الموقف', 'النوع', 'الوصف', 'الغرامة', 'الحالة', 'التاريخ'],
      rows.map((v) => [v.plate as string, v.lot_name as string, v.type as string,
        v.description as string, moneyAr(num(v.fine_minor), currency), v.status as string, v.created_at as string])));
  });
  app.get('/api/notifications', (req, res) =>
    res.json({ notifications: all('SELECT * FROM notifications WHERE operator_id=? ORDER BY id DESC LIMIT 200', oid(req)) }));
  app.get('/api/audit', (req, res) =>
    res.json({ audit: all('SELECT * FROM audit_log WHERE operator_id=? ORDER BY id DESC LIMIT 200', oid(req)) }));

  // ---------- Static client ----------
  const distClient = join(process.cwd(), 'dist-client');
  if (existsSync(distClient)) {
    app.use(express.static(distClient));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(join(distClient, 'index.html'));
    });
  }
  app.use('/api', (_req, res) => res.status(404).json({ error: 'المسار غير موجود' }));
  return app;
}
