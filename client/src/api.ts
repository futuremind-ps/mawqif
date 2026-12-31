const TOKEN_KEY = 'mawqif-token';
export const getToken = () => localStorage.getItem(TOKEN_KEY) ?? '';
export const setToken = (t: string) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Any = any;

export async function api<T = Any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || 'حدث خطأ غير متوقع');
  return data;
}
export async function downloadCsv(path: string, filename: string) {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error('تعذّر تنزيل التقرير');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
export const money = (minor: number, currency = 'ILS') => {
  const symbol = currency === 'ILS' ? '₪' : currency === 'JOD' ? 'د.أ' : currency === 'EGP' ? 'ج.م' : currency;
  return `${((minor ?? 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${symbol}`;
};
export const toMinor = (v: string) => Math.round((parseFloat(v) || 0) * 100);
export const STATUS_LABEL: Record<string, string> = {
  active: 'داخل الموقف', closed: 'خرجت', lost: 'تذكرة مفقودة', void: 'ملغاة',
  expiring_soon: 'ينتهي قريبًا', expired: 'منتهي', scheduled: 'لم يبدأ',
  open: 'مفتوحة', paid: 'مدفوعة', waived: 'معفاة', reserved: 'محجوز',
  maintenance: 'صيانة', cash: 'نقدًا', card: 'بطاقة', transfer: 'تحويل',
  parking: 'وقوف', subscription: 'اشتراك', fine: 'مخالفة', lost_ticket: 'تذكرة مفقودة',
};
export const VEHICLE_LABEL: Record<string, string> = {
  motorcycle: 'دراجة نارية', car: 'سيارة', suv: 'دفع رباعي', van: 'فان / بيك أب', truck: 'شاحنة', bus: 'حافلة',
};
export const VIOLATION_LABEL: Record<string, string> = {
  overstay: 'تجاوز مدة الوقوف', no_ticket: 'بدون تذكرة', reserved_spot: 'وقوف في موقف محجوز',
  wrong_zone: 'منطقة غير مخصصة', blocked: 'إغلاق ممر / مدخل', other: 'أخرى',
};
export const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
