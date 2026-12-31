// Mawqif domain engine — pure, dependency-free. All money is integer minor units.
// Dates are ISO calendar dates (YYYY-MM-DD) handled in UTC; timestamps are ISO strings.

export const todayISO = (d = new Date()): string => d.toISOString().slice(0, 10);
const parseDay = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
export const isDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseDay(s));
export function addDays(iso: string, days: number): string {
  return new Date(parseDay(iso) + days * 86400000).toISOString().slice(0, 10);
}
export const diffDays = (from: string, to: string): number =>
  Math.round((parseDay(to) - parseDay(from)) / 86400000);
/** Add months, clamping to month end (Jan 31 + 1mo = Feb 28/29). */
export function addMonthsClamped(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const total = (m - 1) + months;
  const ny = y + Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// ---------- Arabic text, phone, slugs ----------
export function normalizeArabic(input: string): string {
  return (input || '')
    .replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
    .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[إأآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
export const searchKey = (...parts: (string | null | undefined)[]): string =>
  normalizeArabic(parts.filter(Boolean).join(' '));
export function normalizePhone(input: string): string {
  let p = normalizeArabic(input || '').replace(/[\s\-()]/g, '');
  if (p.startsWith('+')) p = p.slice(1);
  if (p.startsWith('00')) p = p.slice(2);
  if (/^0\d{8,9}$/.test(p)) p = `970${p.slice(1)}`;
  return p;
}
export const isValidPhone = (input: string): boolean => /^\d{9,15}$/.test(normalizePhone(input));
export const isValidSlug = (s: string): boolean => /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(s);

// ---------- License plates ----------
/**
 * Normalize a plate for display/storage: Arabic-Indic (٠-٩) and Eastern
 * (۰-۹) digits become Latin, Latin letters upper-case, separators
 * (- _ . / \) become single spaces, Arabic letter variants fold
 * (إأآ→ا, ة→ه, ى→ي) and diacritics/tatweel drop. Arabic letters are
 * kept as written (spaced or joined) — only spacing collapses.
 * "١٢٣٤٥-أ ب ج" -> "12345 ا ب ج" ; "12-345 abc" -> "12 345 ABC".
 */
export function normalizePlate(input: string): string {
  return (input || '')
    .replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
    .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[-_./\\|]+/g, ' ')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}
/** Space-free matching key: "12345 ا ب ج" and "١٢٣٤٥ابج" share one key. */
export const plateKey = (input: string): string => normalizePlate(input).replace(/\s+/g, '');
export const isValidPlate = (input: string): boolean => {
  const key = plateKey(input || '');
  return key.length >= 3 && key.length <= 16 && /[0-9A-Z؀-ۿ]/.test(key);
};
/** Search matching: query key is a substring of the plate key (either digit script). */
export function plateMatches(query: string, plate: string): boolean {
  const q = plateKey(query || '');
  if (!q) return true;
  return plateKey(plate || '').includes(q);
}
export function ticketCode(seed: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let n = Math.abs(seed) + 104729; let out = '';
  for (let i = 0; i < 6; i++) { out += chars[n % chars.length]; n = Math.floor(n / chars.length) + 37 * (i + 1); }
  return `MQ-${out}`;
}

// ---------- Vehicle types & tariff engine ----------
export type VehicleType = 'motorcycle' | 'car' | 'suv' | 'van' | 'truck' | 'bus';
export const VEHICLE_TYPES: Record<VehicleType, { labelAr: string; multiplierPct: number }> = {
  motorcycle: { labelAr: 'دراجة نارية', multiplierPct: 50 },
  car: { labelAr: 'سيارة', multiplierPct: 100 },
  suv: { labelAr: 'دفع رباعي', multiplierPct: 150 },
  van: { labelAr: 'فان / بيك أب', multiplierPct: 150 },
  truck: { labelAr: 'شاحنة', multiplierPct: 200 },
  bus: { labelAr: 'حافلة', multiplierPct: 200 },
};
export const isVehicleType = (s: unknown): s is VehicleType =>
  typeof s === 'string' && s in VEHICLE_TYPES;
export const vehicleMultiplierPct = (t: string): number =>
  isVehicleType(t) ? VEHICLE_TYPES[t].multiplierPct : 100;

export interface Tariff {
  graceMinutes: number;        // first minutes free
  hourlyRateMinor: number;     // per started hour (car baseline)
  dailyCapMinor: number;       // per 24h block cap (car baseline); 0 = no cap
  lostTicketFeeMinor: number;  // flat fee when the ticket is lost
}
export interface FeeInput {
  entryAt: string; exitAt: string; tariff: Tariff;
  vehicleType?: string; subscriptionCovered?: boolean; lostTicket?: boolean;
}
export interface FeeBreakdown {
  minutes: number; billableMinutes: number; startedHours: number;
  fullDays: number; remainderHours: number; multiplierPct: number;
  feeMinor: number; capped: boolean; free: boolean;
  reason: 'grace' | 'subscription' | 'lost_ticket' | 'tariff' | 'invalid_range';
}
/**
 * Parking fee. Rules, in order:
 * 1. Subscription-covered vehicles pay 0 (even with a lost ticket).
 * 2. Lost ticket = flat fee, no multiplier, regardless of duration.
 * 3. Stays within the grace minutes are free; beyond grace, the grace
 *    minutes are subtracted and the rest is billed per *started* hour.
 * 4. Each 24h block of billable time is capped at the daily cap
 *    (cap scales with the vehicle multiplier; 0 = uncapped).
 * 5. Vehicle multiplier applies to hourly rate and cap, rounded to
 *    integer minor units once per block.
 */
export function computeFee(input: FeeInput): FeeBreakdown {
  const multiplierPct = vehicleMultiplierPct(input.vehicleType ?? 'car');
  const entry = Date.parse(input.entryAt); const exit = Date.parse(input.exitAt);
  const base = { multiplierPct, startedHours: 0, fullDays: 0, remainderHours: 0, capped: false };
  if (Number.isNaN(entry) || Number.isNaN(exit) || exit <= entry)
    return { ...base, minutes: 0, billableMinutes: 0, feeMinor: 0, free: true, reason: 'invalid_range' };
  const minutes = Math.ceil((exit - entry) / 60000);
  if (input.subscriptionCovered)
    return { ...base, minutes, billableMinutes: 0, feeMinor: 0, free: true, reason: 'subscription' };
  if (input.lostTicket)
    return { ...base, minutes, billableMinutes: minutes, feeMinor: Math.max(0, input.tariff.lostTicketFeeMinor), free: false, reason: 'lost_ticket' };
  const grace = Math.max(0, input.tariff.graceMinutes);
  if (minutes <= grace)
    return { ...base, minutes, billableMinutes: 0, feeMinor: 0, free: true, reason: 'grace' };
  const billableMinutes = minutes - grace;
  const hourly = Math.max(0, input.tariff.hourlyRateMinor);
  const cap = Math.max(0, input.tariff.dailyCapMinor);
  const scaled = (minor: number) => Math.round((minor * multiplierPct) / 100);
  const blockFee = (hours: number): { fee: number; capped: boolean } => {
    const raw = scaled(hours * hourly);
    if (cap > 0 && raw > scaled(cap)) return { fee: scaled(cap), capped: true };
    return { fee: raw, capped: false };
  };
  const fullDays = Math.floor(billableMinutes / 1440);
  const remainderMinutes = billableMinutes - fullDays * 1440;
  const remainderHours = remainderMinutes > 0 ? Math.ceil(remainderMinutes / 60) : 0;
  let feeMinor = 0; let capped = false;
  for (let d = 0; d < fullDays; d++) { const b = blockFee(24); feeMinor += b.fee; capped = capped || b.capped; }
  if (remainderHours > 0) { const b = blockFee(remainderHours); feeMinor += b.fee; capped = capped || b.capped; }
  return {
    minutes, billableMinutes, startedHours: fullDays * 24 + remainderHours,
    fullDays, remainderHours, multiplierPct, feeMinor, capped,
    free: feeMinor === 0, reason: 'tariff',
  };
}

// ---------- Occupancy & peak-hour analytics ----------
export interface Occupancy { total: number; occupied: number; unavailable: number; free: number; pct: number }
export function occupancySummary(total: number, occupied: number, unavailable = 0): Occupancy {
  const t = Math.max(0, total);
  const occ = Math.min(t, Math.max(0, occupied));
  const un = Math.min(t - occ, Math.max(0, unavailable));
  return { total: t, occupied: occ, unavailable: un, free: t - occ - un, pct: t === 0 ? 0 : Math.round((occ / t) * 100) };
}
export interface HourBucket { hour: number; entries: number; exits: number }
export interface PeakAnalytics { buckets: HourBucket[]; peakEntryHour: number | null; peakExitHour: number | null; totalEntries: number; totalExits: number }
/** Entry/exit counts by UTC hour of day (0-23) with peak hours. */
export function peakHourAnalytics(events: { entryAt: string; exitAt?: string | null }[]): PeakAnalytics {
  const buckets: HourBucket[] = Array.from({ length: 24 }, (_, hour) => ({ hour, entries: 0, exits: 0 }));
  let totalEntries = 0; let totalExits = 0;
  for (const e of events) {
    const en = new Date(e.entryAt);
    if (!Number.isNaN(en.getTime())) { buckets[en.getUTCHours()].entries++; totalEntries++; }
    if (e.exitAt) {
      const ex = new Date(e.exitAt);
      if (!Number.isNaN(ex.getTime())) { buckets[ex.getUTCHours()].exits++; totalExits++; }
    }
  }
  const peak = (key: 'entries' | 'exits'): number | null => {
    let best: number | null = null;
    for (const b of buckets) if (b[key] > 0 && (best === null || b[key] > buckets[best][key])) best = b.hour;
    return best;
  };
  return { buckets, peakEntryHour: peak('entries'), peakExitHour: peak('exits'), totalEntries, totalExits };
}
/** Average stay in minutes over closed tickets; null when none. */
export function averageStayMinutes(stays: { entryAt: string; exitAt?: string | null }[]): number | null {
  const mins = stays.filter((s) => s.exitAt)
    .map((s) => (Date.parse(s.exitAt as string) - Date.parse(s.entryAt)) / 60000)
    .filter((m) => Number.isFinite(m) && m > 0);
  if (!mins.length) return null;
  return Math.round(mins.reduce((a, b) => a + b, 0) / mins.length);
}

// ---------- Monthly subscriptions ----------
export type SubscriptionStatus = 'scheduled' | 'active' | 'expiring_soon' | 'expired';
export interface SubscriptionLike { startDate: string; endDate: string }
export function subscriptionStatus(s: SubscriptionLike, today: string, warnDays = 7): SubscriptionStatus {
  if (today < s.startDate) return 'scheduled';
  if (today > s.endDate) return 'expired';
  if (diffDays(today, s.endDate) <= warnDays) return 'expiring_soon';
  return 'active';
}
export const SUBSCRIPTION_STATUS_AR: Record<SubscriptionStatus, string> = {
  scheduled: 'لم يبدأ بعد', active: 'فعّال', expiring_soon: 'ينتهي قريبًا', expired: 'منتهي',
};
/** Renewal chains after the current end date while still valid; restarts today when expired. */
export function planRenewal(s: SubscriptionLike, months: number, today: string): { startDate: string; endDate: string } {
  const m = Math.max(1, Math.floor(months));
  const startDate = today <= s.endDate ? addDays(s.endDate, 1) : today;
  return { startDate, endDate: addDays(addMonthsClamped(startDate, m), -1) };
}
export function newSubscriptionPeriod(months: number, startDate: string): { startDate: string; endDate: string } {
  const m = Math.max(1, Math.floor(months));
  return { startDate, endDate: addDays(addMonthsClamped(startDate, m), -1) };
}
/** Does this subscription cover a plate at a lot on a date? lotId null = all lots. */
export function subscriptionCovers(
  s: SubscriptionLike & { plate: string; lotId?: number | null },
  plate: string, date: string, lotId?: number | null,
): boolean {
  if (plateKey(s.plate) !== plateKey(plate)) return false;
  if (date < s.startDate || date > s.endDate) return false;
  if (s.lotId != null && lotId != null && s.lotId !== lotId) return false;
  return true;
}

// ---------- Overstay & violation fines ----------
export interface OverstayInput {
  entryAt: string; exitAt: string; maxStayMinutes: number; // 0 = no limit
  finePerHourMinor: number; flatFineMinor?: number; graceMinutes?: number;
}
export interface OverstayResult { overstayMinutes: number; startedHours: number; fineMinor: number; isOverstay: boolean }
/** Fine for exceeding the lot's maximum stay: flat fine + per started overstay hour. */
export function computeOverstay(input: OverstayInput): OverstayResult {
  const none = { overstayMinutes: 0, startedHours: 0, fineMinor: 0, isOverstay: false };
  if (!input.maxStayMinutes || input.maxStayMinutes <= 0) return none;
  const entry = Date.parse(input.entryAt); const exit = Date.parse(input.exitAt);
  if (Number.isNaN(entry) || Number.isNaN(exit) || exit <= entry) return none;
  const stayed = Math.ceil((exit - entry) / 60000);
  const overstayMinutes = stayed - input.maxStayMinutes - Math.max(0, input.graceMinutes ?? 0);
  if (overstayMinutes <= 0) return none;
  const startedHours = Math.ceil(overstayMinutes / 60);
  return {
    overstayMinutes, startedHours, isOverstay: true,
    fineMinor: Math.max(0, input.flatFineMinor ?? 0) + startedHours * Math.max(0, input.finePerHourMinor),
  };
}
export type ViolationType = 'overstay' | 'no_ticket' | 'reserved_spot' | 'wrong_zone' | 'blocked' | 'other';
export const VIOLATION_TYPES: Record<ViolationType, { labelAr: string; multiplierPct: number }> = {
  overstay: { labelAr: 'تجاوز مدة الوقوف', multiplierPct: 100 },
  no_ticket: { labelAr: 'بدون تذكرة', multiplierPct: 200 },
  reserved_spot: { labelAr: 'وقوف في موقف محجوز', multiplierPct: 150 },
  wrong_zone: { labelAr: 'منطقة غير مخصصة', multiplierPct: 100 },
  blocked: { labelAr: 'إغلاق ممر / مدخل', multiplierPct: 200 },
  other: { labelAr: 'أخرى', multiplierPct: 100 },
};
export const isViolationType = (s: unknown): s is ViolationType =>
  typeof s === 'string' && s in VIOLATION_TYPES;
/** Default fine for a violation type from the lot's base fine. */
export function violationFine(type: string, baseFineMinor: number): number {
  const pct = isViolationType(type) ? VIOLATION_TYPES[type].multiplierPct : 100;
  return Math.round((Math.max(0, baseFineMinor) * pct) / 100);
}

// ---------- Shift close (Z-report) ----------
export interface ZPayment { method: string; kind: string; amountMinor: number }
export interface ZReport {
  count: number; totalMinor: number;
  byMethod: Record<string, number>; byKind: Record<string, number>;
  cashMinor: number; openingCashMinor: number; expectedCashMinor: number;
  countedCashMinor: number | null; varianceMinor: number | null;
}
export function zReport(payments: ZPayment[], openingCashMinor = 0, countedCashMinor: number | null = null): ZReport {
  const byMethod: Record<string, number> = {}; const byKind: Record<string, number> = {};
  let totalMinor = 0;
  for (const p of payments) {
    byMethod[p.method] = (byMethod[p.method] ?? 0) + p.amountMinor;
    byKind[p.kind] = (byKind[p.kind] ?? 0) + p.amountMinor;
    totalMinor += p.amountMinor;
  }
  const cashMinor = byMethod.cash ?? 0;
  const expectedCashMinor = openingCashMinor + cashMinor;
  return {
    count: payments.length, totalMinor, byMethod, byKind, cashMinor,
    openingCashMinor, expectedCashMinor, countedCashMinor,
    varianceMinor: countedCashMinor === null ? null : countedCashMinor - expectedCashMinor,
  };
}

// ---------- CSV (UTF-8 BOM so Excel renders Arabic) ----------
export const csvCell = (v: string | number | null | undefined): string => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function buildCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  return '\uFEFF' + [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
export const moneyAr = (minor: number, currency = 'ILS'): string => {
  const symbol = currency === 'ILS' ? '₪' : currency === 'JOD' ? 'د.أ' : currency === 'EGP' ? 'ج.م' : currency;
  return `${(minor / 100).toFixed(2)} ${symbol}`;
};
