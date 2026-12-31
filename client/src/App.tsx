import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  api, downloadCsv, getToken, money, setToken, toMinor, STATUS_LABEL, VEHICLE_LABEL,
  VIOLATION_LABEL, type Any,
} from './api';
import { Badge, Empty, ErrorState, Field, Modal, Spinner, Stat, ToastProvider, useToast } from './ui';
import LotPublic from './LotPublic';

function useLoad<T = Any>(path: string, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try { setData(await api<T>(path)); setError(''); }
    catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => { reload(); }, [reload]);
  return { data, error, loading, reload };
}
const fmtDT = (iso?: string) => (iso ? new Date(iso).toLocaleString('ar', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fmtDur = (min: number) => (min < 60 ? `${min} دقيقة` : `${Math.floor(min / 60)} س ${min % 60} د`);
const major = (minor: number) => String((minor ?? 0) / 100);

function Landing({ go }: { go: (v: 'login' | 'register') => void }) {
  const features: [string, string, string][] = [
    ['🎟️', 'تذكرة دخول بـ QR', 'رقم اللوحة بالأرقام العربية أو اللاتينية، تعيين موقف شاغر تلقائيًا، وتذكرة قابلة للطباعة عند البوابة.'],
    ['🧮', 'محرك تعرفة عادل', 'دقائق سماح مجانية، احتساب بالساعة المبدوءة، حد أقصى يومي، أيام متعددة، تذكرة مفقودة، ومضاعفات حسب نوع المركبة.'],
    ['🅿️', 'صفحة توفر عامة', 'رابط /lot/اسم-الموقف يعرض الشواغر لكل منطقة والتعرفة مباشرة — بدون تسجيل دخول وبدون كشف أي لوحات.'],
    ['📅', 'اشتراكات شهرية', 'مشترك يدخل ويخرج بدون رسوم، تنبيهات انتهاء، تجديد متسلسل، ومواقف محجوزة للمشتركين.'],
    ['⚠️', 'مخالفات وتجاوز مدة', 'غرامات تجاوز الحد الأقصى تُحسب عند الخروج، وسجل مخالفات مع الدفع أو الإعفاء.'],
    ['🧾', 'إغلاق وردية Z', 'فتح وردية بعهدة نقدية، وتقرير Z بمجاميع النقد والبطاقة والتحويل وفرق الصندوق.'],
  ];
  return (
    <div className="hero">
      <div className="brand">موقف<small>Mawqif · FutureMind</small></div>
      <div className="lane" />
      <h1>إدارة المواقف <span>بالعربية أولًا</span></h1>
      <p>تذاكر دخول وخروج، اشتراكات شهرية، وصفحة توفر عامة — بدون فوضى البوابة.
        مصمم لواقع المواقف في فلسطين والمنطقة: نقد وبطاقة، لوحات عربية، وورديات تُغلق بتقرير Z.</p>
      <div className="actions">
        <button className="btn" onClick={() => go('register')}>ابدأ موقفك مجانًا</button>
        <button className="btn ghost" onClick={() => go('login')}>تسجيل الدخول</button>
        <a className="btn ghost" href="/lot/madina">شاهد التوفر المباشر (تجريبي)</a>
      </div>
      <div className="grid">
        {features.map(([icon, title, body]) => (
          <div className="card feature" key={title}>
            <div className="icon">{icon}</div><h3>{title}</h3><p className="muted">{body}</p>
          </div>
        ))}
      </div>
      <p className="muted" style={{ marginTop: '2rem' }}>
        تجريبي: demo@mawqif.app / demo1234 — بيانات خيالية بالكامل. مفتوح المصدر برخصة MIT من FutureMind Technologies.
      </p>
    </div>
  );
}

function AuthForm({ mode, go, onDone }: {
  mode: 'login' | 'register'; go: (v: 'landing' | 'login' | 'register') => void; onDone: () => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState<Record<string, string>>({ currency: 'ILS' });
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api(`/api/auth/${mode}`, { method: 'POST', body: form });
      setToken(r.token); onDone();
    } catch (err) { toast((err as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  return (
    <div className="auth-wrap">
      <div className="brand" style={{ textAlign: 'center' }}>موقف<small>{mode === 'login' ? 'تسجيل الدخول' : 'إنشاء حساب مشغّل'}</small></div>
      <div className="lane" />
      <form className="card" onSubmit={submit}>
        <div className="form-grid">
          {mode === 'register' && <>
            <Field label="اسم المشغّل / الشركة"><input required value={form.operatorName ?? ''} onChange={set('operatorName')} placeholder="مواقف المدينة" /></Field>
            <Field label="رابط المشغّل (إنجليزي)"><input required dir="ltr" value={form.slug ?? ''} onChange={set('slug')} placeholder="madina-parking" /></Field>
            <Field label="اسمك"><input required value={form.name ?? ''} onChange={set('name')} /></Field>
            <Field label="المدينة"><input value={form.city ?? ''} onChange={set('city')} /></Field>
            <Field label="اسم أول موقف"><input value={form.lotName ?? ''} onChange={set('lotName')} placeholder="موقف المدينة المركزي" /></Field>
            <Field label="رابط الموقف العام /lot/…"><input dir="ltr" value={form.lotSlug ?? ''} onChange={set('lotSlug')} placeholder="madina" /></Field>
            <Field label="العملة">
              <select value={form.currency} onChange={set('currency')}>
                <option value="ILS">شيكل ₪</option><option value="JOD">دينار د.أ</option>
                <option value="EGP">جنيه ج.م</option><option value="USD">دولار $</option>
              </select>
            </Field>
          </>}
          <Field label="البريد الإلكتروني"><input required type="email" dir="ltr" value={form.email ?? ''} onChange={set('email')} /></Field>
          <Field label="كلمة المرور"><input required type="password" dir="ltr" value={form.password ?? ''} onChange={set('password')} /></Field>
        </div>
        <button className="btn" disabled={busy} style={{ marginTop: '1rem', width: '100%', justifyContent: 'center' }}>
          {busy ? 'جارٍ…' : mode === 'login' ? 'دخول' : 'إنشاء الحساب'}
        </button>
        {mode === 'login' && <p className="muted">تجريبي: demo@mawqif.app / demo1234</p>}
      </form>
      <p style={{ textAlign: 'center' }}>
        {mode === 'login'
          ? <button className="icon-btn" onClick={() => go('register')}>ليس لديك حساب؟ أنشئ حسابًا</button>
          : <button className="icon-btn" onClick={() => go('login')}>لديك حساب؟ سجّل الدخول</button>}
        {' · '}<button className="icon-btn" onClick={() => go('landing')}>الرئيسية</button>
      </p>
    </div>
  );
}

type Page = 'dashboard' | 'board' | 'lots' | 'subscriptions' | 'violations' | 'shifts' | 'reports' | 'settings';
const NAV: [Page, string][] = [
  ['dashboard', '📊 اللوحة'], ['board', '🚗 المركبات'], ['lots', '🅿️ المواقف والمناطق'],
  ['subscriptions', '📅 الاشتراكات'], ['violations', '⚠️ المخالفات'], ['shifts', '🧾 الورديات Z'],
  ['reports', '📥 التقارير'], ['settings', '⚙️ الإعدادات'],
];

export default function App() {
  return <ToastProvider><Root /></ToastProvider>;
}

function Root() {
  const [view, setView] = useState<'landing' | 'login' | 'register' | 'app'>(getToken() ? 'app' : 'landing');
  const [page, setPage] = useState<Page>('dashboard');
  const me = useLoad(view === 'app' ? '/api/me' : '/api/health', [view]);
  const lotMatch = window.location.pathname.match(/^\/lot\/([a-z0-9-]+)\/?$/);
  if (lotMatch) return <LotPublic slug={lotMatch[1]} />;
  if (view !== 'app') {
    return view === 'landing'
      ? <Landing go={setView} />
      : <AuthForm mode={view} go={setView} onDone={() => setView('app')} />;
  }
  if (me.loading) return <Spinner />;
  if (me.error || !me.data?.operator) {
    return <div className="auth-wrap"><ErrorState text={me.error || 'انتهت الجلسة'} retry={() => { setToken(''); setView('login'); }} /></div>;
  }
  const operator = me.data.operator;
  const logout = async () => { await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined); setToken(''); setView('landing'); };
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">موقف<small>{operator.name}</small></div>
        <div className="lane" style={{ margin: '.4rem 0' }} />
        {NAV.map(([p, label]) => (
          <button key={p} className={`nav-btn ${page === p ? 'active' : ''}`} onClick={() => setPage(p)}>{label}</button>
        ))}
        <div className="spacer" style={{ flex: 1 }} />
        <button className="nav-btn" onClick={logout}>🚪 <span className="logout-label">خروج ({me.data.user.name})</span></button>
      </aside>
      <main className="main">
        {page === 'dashboard' && <Dashboard operator={operator} go={setPage} />}
        {page === 'board' && <Board operator={operator} />}
        {page === 'lots' && <Lots operator={operator} />}
        {page === 'subscriptions' && <Subscriptions operator={operator} />}
        {page === 'violations' && <Violations operator={operator} />}
        {page === 'shifts' && <Shifts operator={operator} />}
        {page === 'reports' && <Reports />}
        {page === 'settings' && <Settings operator={operator} reloadMe={me.reload} />}
      </main>
    </div>
  );
}

function Dashboard({ operator, go }: { operator: Any; go: (p: Page) => void }) {
  const { data, error, loading, reload } = useLoad('/api/dashboard');
  if (loading) return <Spinner />;
  if (error) return <ErrorState text={error} retry={reload} />;
  const maxEntries = Math.max(1, ...data.peak.buckets.map((b: Any) => b.entries));
  return (
    <>
      <div className="page-head"><h2>لوحة الموقف</h2>
        <button className="btn" onClick={() => go('board')}>🎟️ إصدار تذكرة دخول</button></div>
      <div className="grid">
        <Stat label="مواقف شاغرة" value={`${data.totals.free} / ${data.totals.total}`} hint={`إشغال ${data.totals.pct}%`} />
        <Stat label="مركبات داخل الآن" value={data.totals.activeTickets} hint={`دخول اليوم ${data.today.entries} · خروج ${data.today.exits}`} />
        <Stat label="إيراد اليوم" value={money(data.today.revenueMinor, operator.currency)} />
        <Stat label="اشتراكات فعّالة" value={data.subscriptions.active} hint={`${data.subscriptions.expiringSoon.length} ينتهي قريبًا · ${data.subscriptions.expired} منتهي`} />
        <Stat label="مخالفات مفتوحة" value={data.violations.open} hint={money(data.violations.openFineMinor, operator.currency)} />
        <Stat label="متوسط مدة الوقوف" value={data.averageStayMinutes ? fmtDur(data.averageStayMinutes) : '—'} hint="آخر 30 يومًا" />
      </div>
      <div className="grid2" style={{ marginTop: '1rem' }}>
        <div className="card">
          <h3>الإشغال حسب الموقف</h3>
          {data.lots.length === 0 && <Empty text="لا مواقف بعد — أضف موقفك الأول" />}
          {data.lots.map((l: Any) => (
            <div key={l.id} style={{ marginBottom: '.9rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <strong>{l.name}</strong>
                <span className="muted">{l.availability.free} شاغر / {l.availability.total} · <a href={`/lot/${l.slug}`} target="_blank" rel="noreferrer">/lot/{l.slug}</a></span>
              </div>
              <div className="progress"><div style={{ width: `${l.availability.pct}%` }} /></div>
              <div className="muted" style={{ fontSize: '.85rem' }}>
                {l.availability.zones.map((z: Any) => `${z.name}: ${z.free}/${z.total}`).join(' · ')}
              </div>
            </div>
          ))}
        </div>
        <div className="card">
          <h3>ساعات الذروة (دخول، آخر 30 يومًا)</h3>
          <div className="peak-bars">
            {data.peak.buckets.map((b: Any) => (
              <div key={b.hour} title={`${b.hour}:00 — دخول ${b.entries}، خروج ${b.exits}`}
                className={b.hour === data.peak.peakEntryHour ? 'peak' : ''}
                style={{ height: `${Math.max(4, (b.entries / maxEntries) * 100)}%` }} />
            ))}
          </div>
          <p className="muted">
            ذروة الدخول: {data.peak.peakEntryHour === null ? '—' : `${data.peak.peakEntryHour}:00`} ·
            ذروة الخروج: {data.peak.peakExitHour === null ? '—' : `${data.peak.peakExitHour}:00`} ·
            مجموع الدخول {data.peak.totalEntries}
          </p>
          <h3>إيراد آخر 7 أيام</h3>
          {data.revenue7d.length === 0 && <Empty text="لا إيراد بعد" />}
          <table><tbody>
            {data.revenue7d.map((r: Any) => (
              <tr key={r.day}><td>{r.day}</td><td>{money(r.total, operator.currency)}</td></tr>
            ))}
          </tbody></table>
        </div>
      </div>
      {data.subscriptions.expiringSoon.length > 0 && (
        <div className="card" style={{ marginTop: '1rem' }}>
          <h3>اشتراكات تنتهي خلال أسبوع</h3>
          <table><tbody>
            {data.subscriptions.expiringSoon.map((s: Any) => (
              <tr key={s.id}><td>{s.holder_name}</td><td><span className="plate">{s.plate}</span></td><td>ينتهي {s.end_date}</td></tr>
            ))}
          </tbody></table>
        </div>
      )}
      {data.openShift
        ? <p className="muted">وردية مفتوحة منذ {fmtDT(data.openShift.opened_at)} — مجموعها حتى الآن {money(data.openShift.z.totalMinor, operator.currency)}.</p>
        : <p className="muted">لا وردية مفتوحة — افتح وردية من صفحة الورديات لتتبع النقد وتقرير Z.</p>}
    </>
  );
}

function TicketPrint({ ticket, qr, operator, onClose }: { ticket: Any; qr: string; operator: Any; onClose: () => void }) {
  return (
    <Modal title="تذكرة الدخول" onClose={onClose}>
      <div className="print-area">
        <div className="lot-name">{ticket.lot_name}</div>
        <div className="muted">{operator.name}</div>
        {qr && <img src={qr} alt="QR التذكرة" />}
        <div><span className="plate" style={{ fontSize: '1.3rem' }}>{ticket.plate}</span></div>
        <div className="code">{ticket.code}</div>
        <p>الدخول: {fmtDT(ticket.entry_at)}
          {ticket.spot_code && <> · الموقف: <strong>{ticket.spot_code}</strong></>}
          {ticket.zone_name && <> · {ticket.zone_name}</>}
          {ticket.covered ? <> · <strong>اشتراك شهري — بدون رسوم</strong></> : null}
        </p>
        <p className="muted">احتفظ بالتذكرة — فقدانها يخضع لرسوم التذكرة المفقودة.</p>
      </div>
      <div className="row-actions no-print" style={{ marginTop: '1rem' }}>
        <button className="btn" onClick={() => window.print()}>🖨️ طباعة</button>
        <button className="btn ghost" onClick={onClose}>إغلاق</button>
      </div>
    </Modal>
  );
}

function Board({ operator }: { operator: Any }) {
  const toast = useToast();
  const lots = useLoad('/api/lots');
  const [lotId, setLotId] = useState(0);
  const [q, setQ] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const tickets = useLoad(`/api/tickets?status=${showClosed ? '' : 'active'}${lotId ? `&lotId=${lotId}` : ''}`, [lotId, showClosed]);
  const [form, setForm] = useState({ plate: '', vehicleType: 'car', driverName: '', phone: '' });
  const [printed, setPrinted] = useState<{ ticket: Any; qr: string } | null>(null);
  const [exiting, setExiting] = useState<Any>(null);
  const [quote, setQuote] = useState<Any>(null);
  const [payMethod, setPayMethod] = useState('cash');
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!lotId && lots.data?.lots?.length) setLotId(lots.data.lots[0].id); }, [lots.data, lotId]);

  const enter = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api('/api/tickets', { method: 'POST', body: { lotId, ...form } });
      toast(r.covered ? 'دخل المشترك — بدون رسوم' : 'صدرت تذكرة الدخول');
      setForm({ plate: '', vehicleType: 'car', driverName: '', phone: '' });
      setPrinted({ ticket: r.ticket, qr: r.qrDataUrl });
      tickets.reload(); lots.reload();
    } catch (err) { toast((err as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  const openExit = async (t: Any) => {
    setExiting(t); setLost(false); setPayMethod('cash'); setQuote(null);
    try { setQuote(await api(`/api/tickets/${t.id}/quote`, { method: 'POST', body: {} })); }
    catch (err) { toast((err as Error).message, 'err'); }
  };
  const refreshQuote = async (lostTicket: boolean) => {
    setLost(lostTicket);
    if (exiting) setQuote(await api(`/api/tickets/${exiting.id}/quote`, { method: 'POST', body: { lostTicket } }).catch(() => null));
  };
  const doExit = async () => {
    setBusy(true);
    try {
      const r = await api(`/api/tickets/${exiting.id}/exit`, {
        method: 'POST', body: { paymentMethod: payMethod, lostTicket: lost },
      });
      toast(`خرجت المركبة — المجموع ${money(r.ticket.total_minor, operator.currency)}`);
      setExiting(null); tickets.reload(); lots.reload();
    } catch (err) { toast((err as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  const rows = (tickets.data?.tickets ?? []).filter((t: Any) =>
    !q || String(t.plate).includes(q) || String(t.code).toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className="page-head"><h2>لوحة المركبات</h2>
        <label className="muted"><input type="checkbox" style={{ width: 'auto' }} checked={showClosed}
          onChange={(e) => setShowClosed(e.target.checked)} /> إظهار الخارجة أيضًا</label></div>
      <form className="card" onSubmit={enter}>
        <h3>🎟️ دخول مركبة</h3>
        <div className="form-grid">
          <Field label="الموقف">
            <select value={lotId} onChange={(e) => setLotId(Number(e.target.value))}>
              {(lots.data?.lots ?? []).map((l: Any) => (
                <option key={l.id} value={l.id}>{l.name} ({l.availability.free} شاغر)</option>
              ))}
            </select>
          </Field>
          <Field label="رقم اللوحة (عربي أو لاتيني)">
            <input required className="checkin-big" value={form.plate} placeholder="١٢٣٤٥ أ ب ج"
              onChange={(e) => setForm({ ...form, plate: e.target.value })} />
          </Field>
          <Field label="نوع المركبة">
            <select value={form.vehicleType} onChange={(e) => setForm({ ...form, vehicleType: e.target.value })}>
              {Object.entries(VEHICLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="اسم السائق (اختياري)"><input value={form.driverName} onChange={(e) => setForm({ ...form, driverName: e.target.value })} /></Field>
          <Field label="الهاتف (اختياري)"><input dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
        </div>
        <button className="btn" disabled={busy || !lotId} style={{ marginTop: '1rem' }}>إصدار تذكرة + تعيين موقف</button>
        {lots.data?.lots?.length === 0 && <p className="muted">لا مواقف بعد — أضف موقفًا من صفحة المواقف والمناطق.</p>}
      </form>
      <div className="toolbar" style={{ marginTop: '1rem' }}>
        <input placeholder="بحث برقم اللوحة أو كود التذكرة…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {tickets.loading ? <Spinner /> : tickets.error ? <ErrorState text={tickets.error} retry={tickets.reload} /> : (
        <div className="table-wrap"><table>
          <thead><tr><th>اللوحة</th><th>الكود</th><th>الموقف / المنطقة</th><th>الدخول</th><th>المدة</th><th>الحالة</th><th>المجموع</th><th /></tr></thead>
          <tbody>
            {rows.map((t: Any) => (
              <tr key={t.id}>
                <td><span className="plate">{t.plate}</span>{t.covered ? ' 📅' : ''}<div className="muted">{t.vehicle_label}{t.driver_name ? ` · ${t.driver_name}` : ''}</div></td>
                <td dir="ltr">{t.code}</td>
                <td>{t.spot_code || '—'}{t.zone_name ? ` · ${t.zone_name}` : ''}<div className="muted">{t.lot_name}</div></td>
                <td>{fmtDT(t.entry_at)}</td><td>{fmtDur(t.minutes_parked)}</td>
                <td><Badge status={t.status} /></td>
                <td>{t.status === 'active' ? '—' : money(t.total_minor, operator.currency)}</td>
                <td>{t.status === 'active' && (
                  <div className="row-actions">
                    <button className="btn small" onClick={() => openExit(t)}>خروج ودفع</button>
                    <button className="btn ghost small" onClick={async () => {
                      const r = await api(`/api/tickets/${t.id}`);
                      setPrinted({ ticket: r.ticket, qr: r.qrDataUrl });
                    }}>التذكرة</button>
                  </div>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>{rows.length === 0 && <Empty text="لا مركبات مطابقة" />}</div>
      )}
      {printed && <TicketPrint ticket={printed.ticket} qr={printed.qr} operator={operator} onClose={() => setPrinted(null)} />}
      {exiting && (
        <Modal title={`خروج ${exiting.plate}`} onClose={() => setExiting(null)}>
          {!quote ? <Spinner /> : (
            <>
              <table><tbody>
                <tr><td>الدخول</td><td>{fmtDT(exiting.entry_at)}</td></tr>
                <tr><td>المدة</td><td>{fmtDur(quote.quote.minutes)} ({quote.quote.startedHours} ساعة مبدوءة)</td></tr>
                <tr><td>رسوم الوقوف</td><td>{money(quote.quote.feeMinor, operator.currency)}
                  {quote.quote.reason === 'grace' && ' — ضمن السماح'}
                  {quote.quote.reason === 'subscription' && ' — اشتراك شهري'}
                  {quote.quote.capped && ' — بالحد اليومي'}</td></tr>
                {quote.overstay.fineMinor > 0 && <tr><td>غرامة تجاوز المدة</td><td>{money(quote.overstay.fineMinor, operator.currency)}</td></tr>}
                <tr><td><strong>المجموع</strong></td><td><strong>{money(quote.totalMinor, operator.currency)}</strong></td></tr>
              </tbody></table>
              <div className="form-grid" style={{ marginTop: '1rem' }}>
                <Field label="طريقة الدفع">
                  <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                    <option value="cash">نقدًا</option><option value="card">بطاقة</option><option value="transfer">تحويل</option>
                  </select>
                </Field>
                <label className="field"><span>تذكرة مفقودة؟</span>
                  <input type="checkbox" style={{ width: 'auto' }} checked={lost} onChange={(e) => refreshQuote(e.target.checked)} />
                </label>
              </div>
              <div className="row-actions" style={{ marginTop: '1rem' }}>
                <button className="btn" disabled={busy} onClick={doExit}>تأكيد الخروج والدفع</button>
                <button className="btn ghost" onClick={() => setExiting(null)}>إلغاء</button>
              </div>
            </>
          )}
        </Modal>
      )}
    </>
  );
}

function Lots({ operator }: { operator: Any }) {
  const toast = useToast();
  const lots = useLoad('/api/lots');
  const [selected, setSelected] = useState(0);
  const [editing, setEditing] = useState<Any>(null);
  const [zoneName, setZoneName] = useState('');
  const [bulk, setBulk] = useState({ prefix: 'A', count: '10', zoneId: '' });
  const lot = (lots.data?.lots ?? []).find((l: Any) => l.id === selected) ?? lots.data?.lots?.[0];
  const spots = useLoad(lot ? `/api/spots?lotId=${lot.id}` : '/api/spots', [lot?.id]);
  const zones = useLoad(lot ? `/api/zones?lotId=${lot.id}` : '/api/zones', [lot?.id]);
  const saveLot = async (e: FormEvent) => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const body = {
      name: f.get('name'), slug: f.get('slug'), address: f.get('address'), city: f.get('city'),
      openHours: f.get('openHours'),
      graceMinutes: Number(f.get('graceMinutes')), hourlyRateMinor: toMinor(String(f.get('hourly'))),
      dailyCapMinor: toMinor(String(f.get('dailyCap'))), lostTicketFeeMinor: toMinor(String(f.get('lostFee'))),
      subscriptionMonthlyMinor: toMinor(String(f.get('monthly'))),
      maxStayMinutes: Number(f.get('maxStayHours')) * 60,
      overstayFinePerHourMinor: toMinor(String(f.get('overstayFine'))),
      baseFineMinor: toMinor(String(f.get('baseFine'))),
    };
    try {
      if (editing?.id) await api(`/api/lots/${editing.id}`, { method: 'PATCH', body });
      else await api('/api/lots', { method: 'POST', body });
      toast('حُفظ الموقف'); setEditing(null); lots.reload();
    } catch (err) { toast((err as Error).message, 'err'); }
  };
  if (lots.loading) return <Spinner />;
  if (lots.error) return <ErrorState text={lots.error} retry={lots.reload} />;
  return (
    <>
      <div className="page-head"><h2>المواقف والمناطق والمواقف الفرعية</h2>
        <button className="btn" onClick={() => setEditing({})}>+ موقف جديد</button></div>
      <div className="grid">
        {(lots.data.lots as Any[]).map((l) => (
          <div className="card" key={l.id} style={lot?.id === l.id ? { borderColor: 'var(--amber)' } : undefined}>
            <h3>{l.name} {!l.active && <Badge status="void" />}</h3>
            <p className="muted">{l.address} · {l.city}<br />
              شاغر {l.availability.free}/{l.availability.total} · ساعة {money(l.hourlyRateMinor, operator.currency)} ·
              سماح {l.graceMinutes}د · حد يومي {money(l.dailyCapMinor, operator.currency)}</p>
            <p><a href={`/lot/${l.slug}`} target="_blank" rel="noreferrer">صفحة التوفر العامة /lot/{l.slug}</a></p>
            <div className="row-actions">
              <button className="btn small" onClick={() => setSelected(l.id)}>المناطق والمواقف</button>
              <button className="btn ghost small" onClick={() => setEditing(l)}>تعديل والتعرفة</button>
              <button className="btn ghost small" onClick={async () => {
                await api(`/api/lots/${l.id}`, { method: 'PATCH', body: { active: !l.active } });
                lots.reload();
              }}>{l.active ? 'تعطيل' : 'تفعيل'}</button>
            </div>
          </div>
        ))}
      </div>
      {lot && (
        <>
          <h3 style={{ marginTop: '1.4rem' }}>مناطق ومواقف «{lot.name}»</h3>
          <div className="grid2">
            <form className="card" onSubmit={async (e) => {
              e.preventDefault();
              try { await api('/api/zones', { method: 'POST', body: { lotId: lot.id, name: zoneName } }); setZoneName(''); zones.reload(); lots.reload(); }
              catch (err) { toast((err as Error).message, 'err'); }
            }}>
              <h3>منطقة جديدة</h3>
              <div className="toolbar"><input placeholder="الطابق الأول / منطقة B…" value={zoneName} onChange={(e) => setZoneName(e.target.value)} required />
                <button className="btn">إضافة</button></div>
              <p className="muted">{(zones.data?.zones ?? []).map((z: Any) => z.name).join(' · ') || 'لا مناطق بعد'}</p>
            </form>
            <form className="card" onSubmit={async (e) => {
              e.preventDefault();
              try {
                const r = await api('/api/spots', { method: 'POST', body: { lotId: lot.id, prefix: bulk.prefix, count: Number(bulk.count), zoneId: Number(bulk.zoneId) || undefined } });
                toast(`أُنشئ ${r.created} موقف`); spots.reload(); lots.reload();
              } catch (err) { toast((err as Error).message, 'err'); }
            }}>
              <h3>إنشاء مواقف جماعي</h3>
              <div className="form-grid">
                <Field label="البادئة"><input value={bulk.prefix} onChange={(e) => setBulk({ ...bulk, prefix: e.target.value })} /></Field>
                <Field label="العدد"><input type="number" min="1" max="500" value={bulk.count} onChange={(e) => setBulk({ ...bulk, count: e.target.value })} /></Field>
                <Field label="المنطقة"><select value={bulk.zoneId} onChange={(e) => setBulk({ ...bulk, zoneId: e.target.value })}>
                  <option value="">بدون منطقة</option>
                  {(zones.data?.zones ?? []).map((z: Any) => <option key={z.id} value={z.id}>{z.name}</option>)}
                </select></Field>
              </div>
              <button className="btn" style={{ marginTop: '.8rem' }}>إنشاء</button>
            </form>
          </div>
          <div className="card" style={{ marginTop: '1rem' }}>
            <h3>خريطة المواقف</h3>
            <div className="spot-grid">
              {(spots.data?.spots ?? []).map((s: Any) => (
                <div key={s.id} className={`spot ${s.occupied ? 'occupied' : s.status}`} title={`${s.zone_name} · ${s.vehicle_label}`}>
                  {s.code}<small>{s.occupied ? 'مشغول' : STATUS_LABEL[s.status] ?? 'شاغر'}</small>
                </div>
              ))}
            </div>
            {(spots.data?.spots ?? []).length === 0 && <Empty text="لا مواقف فرعية — أنشئها جماعيًا أعلاه" />}
            <p className="muted">لتعيين موقف محجوز أو صيانة عدّله من API أو احذفه وأعد إنشاءه؛ المواقف المشغولة لا تُحذف.</p>
          </div>
        </>
      )}
      {editing && (
        <Modal title={editing.id ? 'تعديل الموقف والتعرفة' : 'موقف جديد'} onClose={() => setEditing(null)}>
          <form onSubmit={saveLot}><div className="form-grid">
            <Field label="الاسم"><input name="name" required defaultValue={editing.name ?? ''} /></Field>
            <Field label="الرابط العام /lot/…"><input name="slug" required dir="ltr" defaultValue={editing.slug ?? ''} /></Field>
            <Field label="العنوان"><input name="address" defaultValue={editing.address ?? ''} /></Field>
            <Field label="المدينة"><input name="city" defaultValue={editing.city ?? operator.city} /></Field>
            <Field label="ساعات العمل"><input name="openHours" defaultValue={editing.openHours ?? 'على مدار الساعة'} /></Field>
            <Field label="دقائق السماح"><input name="graceMinutes" type="number" min="0" defaultValue={editing.graceMinutes ?? operator.graceMinutes} /></Field>
            <Field label="سعر الساعة"><input name="hourly" type="number" step="0.01" min="0" defaultValue={major(editing.hourlyRateMinor ?? operator.hourlyRateMinor)} /></Field>
            <Field label="الحد اليومي (0 = بدون)"><input name="dailyCap" type="number" step="0.01" min="0" defaultValue={major(editing.dailyCapMinor ?? operator.dailyCapMinor)} /></Field>
            <Field label="رسوم تذكرة مفقودة"><input name="lostFee" type="number" step="0.01" min="0" defaultValue={major(editing.lostTicketFeeMinor ?? operator.lostTicketFeeMinor)} /></Field>
            <Field label="الاشتراك الشهري"><input name="monthly" type="number" step="0.01" min="0" defaultValue={major(editing.subscriptionMonthlyMinor ?? operator.subscriptionMonthlyMinor)} /></Field>
            <Field label="أقصى مدة وقوف (ساعات، 0 = بدون)"><input name="maxStayHours" type="number" min="0" defaultValue={(editing.maxStayMinutes ?? 0) / 60} /></Field>
            <Field label="غرامة تجاوز / ساعة"><input name="overstayFine" type="number" step="0.01" min="0" defaultValue={major(editing.overstayFinePerHourMinor ?? 1000)} /></Field>
            <Field label="غرامة مخالفة أساسية"><input name="baseFine" type="number" step="0.01" min="0" defaultValue={major(editing.baseFineMinor ?? 5000)} /></Field>
          </div>
          <button className="btn" style={{ marginTop: '1rem' }}>حفظ</button></form>
        </Modal>
      )}
    </>
  );
}

function Subscriptions({ operator }: { operator: Any }) {
  const toast = useToast();
  const [q, setQ] = useState(''); const [status, setStatus] = useState('');
  const subs = useLoad(`/api/subscriptions${status ? `?status=${status}` : ''}`, [status]);
  const lots = useLoad('/api/lots');
  const [creating, setCreating] = useState(false);
  const rows = (subs.data?.subscriptions ?? []).filter((s: Any) =>
    !q || String(s.plate).includes(q) || String(s.holder_name).includes(q));
  return (
    <>
      <div className="page-head"><h2>الاشتراكات الشهرية</h2>
        <button className="btn" onClick={() => setCreating(true)}>+ اشتراك جديد</button></div>
      <div className="toolbar">
        <input placeholder="بحث بالاسم أو اللوحة…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">كل الحالات</option><option value="active">فعّال</option>
          <option value="expiring_soon">ينتهي قريبًا</option><option value="expired">منتهي</option>
          <option value="scheduled">لم يبدأ</option>
        </select>
      </div>
      {subs.loading ? <Spinner /> : subs.error ? <ErrorState text={subs.error} retry={subs.reload} /> : (
        <div className="table-wrap"><table>
          <thead><tr><th>المشترك</th><th>اللوحة</th><th>الموقف</th><th>الفترة</th><th>الحالة</th><th>السعر</th><th /></tr></thead>
          <tbody>{rows.map((s: Any) => (
            <tr key={s.id}>
              <td>{s.holder_name}<div className="muted" dir="ltr">{s.phone}</div></td>
              <td><span className="plate">{s.plate}</span><div className="muted">{s.vehicle_label}</div></td>
              <td>{s.lot_name}</td><td>{s.start_date} ← {s.end_date}</td>
              <td><Badge status={s.status} /></td><td>{money(s.price_minor, operator.currency)}</td>
              <td><div className="row-actions">
                <button className="btn small" onClick={async () => {
                  const r = await api(`/api/subscriptions/${s.id}/renew`, { method: 'POST', body: { months: 1 } });
                  toast(`جُدّد حتى ${r.subscription.end_date}`); subs.reload();
                }}>تجديد شهر</button>
                <button className="btn danger small" onClick={async () => {
                  if (!confirm('حذف الاشتراك؟')) return;
                  await api(`/api/subscriptions/${s.id}`, { method: 'DELETE' }); subs.reload();
                }}>حذف</button>
              </div></td>
            </tr>))}
          </tbody></table>{rows.length === 0 && <Empty text="لا اشتراكات مطابقة" />}</div>
      )}
      {creating && (
        <Modal title="اشتراك شهري جديد" onClose={() => setCreating(false)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.target as HTMLFormElement);
            try {
              await api('/api/subscriptions', { method: 'POST', body: {
                holderName: f.get('holderName'), phone: f.get('phone'), plate: f.get('plate'),
                vehicleType: f.get('vehicleType'), lotId: Number(f.get('lotId')) || undefined,
                months: Number(f.get('months')), paymentMethod: f.get('paymentMethod'),
              } });
              toast('أُنشئ الاشتراك وسُجّل الدفع'); setCreating(false); subs.reload();
            } catch (err) { toast((err as Error).message, 'err'); }
          }}><div className="form-grid">
            <Field label="اسم المشترك"><input name="holderName" required /></Field>
            <Field label="الهاتف"><input name="phone" dir="ltr" /></Field>
            <Field label="رقم اللوحة"><input name="plate" required placeholder="١٢٣٤٥ أ ب ج" /></Field>
            <Field label="نوع المركبة"><select name="vehicleType">
              {Object.entries(VEHICLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></Field>
            <Field label="الموقف"><select name="lotId"><option value="">كل المواقف</option>
              {(lots.data?.lots ?? []).map((l: Any) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></Field>
            <Field label="الأشهر"><input name="months" type="number" min="1" max="24" defaultValue="1" /></Field>
            <Field label="طريقة الدفع"><select name="paymentMethod">
              <option value="cash">نقدًا</option><option value="card">بطاقة</option><option value="transfer">تحويل</option>
            </select></Field>
          </div><button className="btn" style={{ marginTop: '1rem' }}>إنشاء وتسجيل الدفع</button></form>
        </Modal>
      )}
    </>
  );
}

function Violations({ operator }: { operator: Any }) {
  const toast = useToast();
  const [status, setStatus] = useState('open');
  const violations = useLoad(`/api/violations${status ? `?status=${status}` : ''}`, [status]);
  const lots = useLoad('/api/lots');
  const [creating, setCreating] = useState(false);
  const act = async (id: number, action: 'pay' | 'waive') => {
    try { await api(`/api/violations/${id}/${action}`, { method: 'POST', body: {} }); toast('تم'); violations.reload(); }
    catch (err) { toast((err as Error).message, 'err'); }
  };
  return (
    <>
      <div className="page-head"><h2>المخالفات</h2>
        <button className="btn" onClick={() => setCreating(true)}>+ مخالفة جديدة</button></div>
      <div className="toolbar"><select value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="open">مفتوحة</option><option value="paid">مدفوعة</option>
        <option value="waived">معفاة</option><option value="">الكل</option>
      </select></div>
      {violations.loading ? <Spinner /> : violations.error ? <ErrorState text={violations.error} retry={violations.reload} /> : (
        <div className="table-wrap"><table>
          <thead><tr><th>اللوحة</th><th>النوع</th><th>الوصف</th><th>الغرامة</th><th>الحالة</th><th>التاريخ</th><th /></tr></thead>
          <tbody>{(violations.data.violations as Any[]).map((v) => (
            <tr key={v.id}>
              <td><span className="plate">{v.plate}</span><div className="muted">{v.lot_name}</div></td>
              <td>{v.type_label}</td><td>{v.description}</td>
              <td>{money(v.fine_minor, operator.currency)}</td>
              <td><Badge status={v.status} /></td><td>{fmtDT(v.created_at)}</td>
              <td>{v.status === 'open' && <div className="row-actions">
                <button className="btn small" onClick={() => act(v.id, 'pay')}>دفع</button>
                <button className="btn ghost small" onClick={() => act(v.id, 'waive')}>إعفاء</button>
              </div>}</td>
            </tr>))}
          </tbody></table>{violations.data.violations.length === 0 && <Empty text="لا مخالفات" />}</div>
      )}
      {creating && (
        <Modal title="مخالفة جديدة" onClose={() => setCreating(false)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.target as HTMLFormElement);
            try {
              await api('/api/violations', { method: 'POST', body: {
                lotId: Number(f.get('lotId')), plate: f.get('plate'), type: f.get('type'), description: f.get('description'),
              } });
              toast('سُجّلت المخالفة'); setCreating(false); violations.reload();
            } catch (err) { toast((err as Error).message, 'err'); }
          }}><div className="form-grid">
            <Field label="الموقف"><select name="lotId">
              {(lots.data?.lots ?? []).map((l: Any) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></Field>
            <Field label="رقم اللوحة"><input name="plate" required /></Field>
            <Field label="النوع"><select name="type">
              {Object.entries(VIOLATION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></Field>
            <Field label="الوصف"><input name="description" /></Field>
          </div>
          <p className="muted">تُحسب الغرامة تلقائيًا من الغرامة الأساسية للموقف × مضاعف النوع.</p>
          <button className="btn">تسجيل</button></form>
        </Modal>
      )}
    </>
  );
}

function Shifts({ operator }: { operator: Any }) {
  const toast = useToast();
  const shifts = useLoad('/api/shifts');
  const lots = useLoad('/api/lots');
  const [opening, setOpening] = useState('');
  const [counted, setCounted] = useState('');
  const open = (shifts.data?.shifts ?? []).find((s: Any) => s.status === 'open');
  const zTable = (z: Any) => (
    <table><tbody>
      <tr><td>عدد الدفعات</td><td>{z.count}</td></tr>
      <tr><td>المجموع</td><td>{money(z.totalMinor, operator.currency)}</td></tr>
      {Object.entries(z.byMethod).map(([k, v]) => (
        <tr key={k}><td>{STATUS_LABEL[k] ?? k}</td><td>{money(v as number, operator.currency)}</td></tr>))}
      {Object.entries(z.byKind).map(([k, v]) => (
        <tr key={k}><td className="muted">{STATUS_LABEL[k] ?? k}</td><td className="muted">{money(v as number, operator.currency)}</td></tr>))}
      <tr><td>عهدة الافتتاح</td><td>{money(z.openingCashMinor, operator.currency)}</td></tr>
      <tr><td>النقد المتوقع</td><td>{money(z.expectedCashMinor, operator.currency)}</td></tr>
      {z.varianceMinor !== null && <tr><td>فرق الصندوق</td><td>{money(z.varianceMinor, operator.currency)}</td></tr>}
    </tbody></table>
  );
  return (
    <>
      <div className="page-head"><h2>الورديات وتقرير Z</h2></div>
      {shifts.loading ? <Spinner /> : shifts.error ? <ErrorState text={shifts.error} retry={shifts.reload} /> : (
        <div className="grid2">
          <div className="card">
            {open ? <>
              <h3>وردية مفتوحة — {open.opened_by_name}</h3>
              <p className="muted">منذ {fmtDT(open.opened_at)}</p>
              {zTable(open.z)}
              <div className="toolbar" style={{ marginTop: '1rem' }}>
                <input type="number" step="0.01" min="0" placeholder="النقد المعدود فعليًا"
                  value={counted} onChange={(e) => setCounted(e.target.value)} />
                <button className="btn" onClick={async () => {
                  try {
                    const r = await api(`/api/shifts/${open.id}/close`, {
                      method: 'POST', body: { countedCashMinor: toMinor(counted) },
                    });
                    toast(`أُغلقت الوردية — الفرق ${money(r.z.varianceMinor, operator.currency)}`);
                    setCounted(''); shifts.reload();
                  } catch (err) { toast((err as Error).message, 'err'); }
                }}>إغلاق الوردية (Z)</button>
              </div>
            </> : <>
              <h3>فتح وردية</h3>
              <div className="toolbar">
                <input type="number" step="0.01" min="0" placeholder="عهدة نقدية افتتاحية"
                  value={opening} onChange={(e) => setOpening(e.target.value)} />
                <button className="btn" onClick={async () => {
                  try {
                    await api('/api/shifts/open', { method: 'POST', body: {
                      lotId: lots.data?.lots?.[0]?.id, openingCashMinor: toMinor(opening),
                    } });
                    toast('فُتحت الوردية'); setOpening(''); shifts.reload();
                  } catch (err) { toast((err as Error).message, 'err'); }
                }}>فتح</button>
              </div>
              <p className="muted">كل دفعات الخروج والاشتراكات والمخالفات تُربط بالوردية المفتوحة تلقائيًا.</p>
            </>}
          </div>
          <div className="card">
            <h3>سجل الورديات</h3>
            {(shifts.data.shifts as Any[]).map((s) => (
              <div key={s.id} style={{ borderBottom: '1px solid var(--line)', padding: '.6rem 0' }}>
                <strong>#{s.id}</strong> <Badge status={s.status} /> {s.opened_by_name}
                <div className="muted">{fmtDT(s.opened_at)} ← {s.closed_at ? fmtDT(s.closed_at) : '…'} ·
                  مجموع {money(s.z.totalMinor, operator.currency)}
                  {s.z.varianceMinor !== null && <> · فرق {money(s.z.varianceMinor, operator.currency)}</>}
                </div>
              </div>
            ))}
            {shifts.data.shifts.length === 0 && <Empty text="لا ورديات بعد" />}
          </div>
        </div>
      )}
    </>
  );
}

function Reports() {
  const toast = useToast();
  const notifications = useLoad('/api/notifications');
  const audit = useLoad('/api/audit');
  const dl = (name: string) => downloadCsv(`/api/reports/${name}.csv`, `mawqif-${name}.csv`)
    .catch((e) => toast((e as Error).message, 'err'));
  return (
    <>
      <div className="page-head"><h2>التقارير والسجلات</h2></div>
      <div className="card">
        <h3>تصدير CSV (يفتح في Excel بالعربية)</h3>
        <div className="row-actions">
          <button className="btn ghost" onClick={() => dl('tickets')}>التذاكر</button>
          <button className="btn ghost" onClick={() => dl('payments')}>الدفعات</button>
          <button className="btn ghost" onClick={() => dl('subscriptions')}>الاشتراكات</button>
          <button className="btn ghost" onClick={() => dl('violations')}>المخالفات</button>
        </div>
      </div>
      <div className="grid2" style={{ marginTop: '1rem' }}>
        <div className="card">
          <h3>سجل الإشعارات (تسجيل فقط — لا يُرسل شيء)</h3>
          {(notifications.data?.notifications ?? []).map((n: Any) => (
            <p key={n.id}><Badge status="open" /> {n.body}<div className="muted">{n.template} · {fmtDT(n.created_at)}</div></p>
          ))}
          {notifications.data?.notifications?.length === 0 && <Empty text="لا إشعارات" />}
        </div>
        <div className="card">
          <h3>سجل التدقيق</h3>
          <table><tbody>
            {(audit.data?.audit ?? []).slice(0, 30).map((a: Any) => (
              <tr key={a.id}><td dir="ltr">{a.action}</td><td>{a.detail}</td><td className="muted">{fmtDT(a.created_at)}</td></tr>
            ))}
          </tbody></table>
        </div>
      </div>
    </>
  );
}

function Settings({ operator, reloadMe }: { operator: Any; reloadMe: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({
    name: operator.name, slug: operator.slug, city: operator.city, currency: operator.currency,
    graceMinutes: operator.graceMinutes, hourly: major(operator.hourlyRateMinor),
    dailyCap: major(operator.dailyCapMinor), lostFee: major(operator.lostTicketFeeMinor),
    monthly: major(operator.subscriptionMonthlyMinor),
  });
  const set = (k: string) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  return (
    <>
      <div className="page-head"><h2>إعدادات المشغّل</h2></div>
      <form className="card" onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api('/api/operator', { method: 'PATCH', body: {
            name: form.name, slug: form.slug, city: form.city, currency: form.currency,
            graceMinutes: Number(form.graceMinutes), hourlyRateMinor: toMinor(form.hourly),
            dailyCapMinor: toMinor(form.dailyCap), lostTicketFeeMinor: toMinor(form.lostFee),
            subscriptionMonthlyMinor: toMinor(form.monthly),
          } });
          toast('حُفظت الإعدادات'); reloadMe();
        } catch (err) { toast((err as Error).message, 'err'); }
      }}>
        <p className="muted">هذه التعرفة الافتراضية للمواقف الجديدة؛ لكل موقف تعرفته الخاصة من صفحة المواقف والمناطق.</p>
        <div className="form-grid">
          <Field label="اسم المشغّل"><input value={form.name} onChange={set('name')} /></Field>
          <Field label="رابط المشغّل"><input dir="ltr" value={form.slug} onChange={set('slug')} /></Field>
          <Field label="المدينة"><input value={form.city} onChange={set('city')} /></Field>
          <Field label="العملة"><select value={form.currency} onChange={set('currency')}>
            <option value="ILS">شيكل ₪</option><option value="JOD">دينار د.أ</option>
            <option value="EGP">جنيه ج.م</option><option value="USD">دولار $</option>
          </select></Field>
          <Field label="دقائق السماح"><input type="number" min="0" value={form.graceMinutes} onChange={set('graceMinutes')} /></Field>
          <Field label="سعر الساعة"><input type="number" step="0.01" min="0" value={form.hourly} onChange={set('hourly')} /></Field>
          <Field label="الحد اليومي"><input type="number" step="0.01" min="0" value={form.dailyCap} onChange={set('dailyCap')} /></Field>
          <Field label="رسوم تذكرة مفقودة"><input type="number" step="0.01" min="0" value={form.lostFee} onChange={set('lostFee')} /></Field>
          <Field label="الاشتراك الشهري"><input type="number" step="0.01" min="0" value={form.monthly} onChange={set('monthly')} /></Field>
        </div>
        <button className="btn" style={{ marginTop: '1rem' }}>حفظ</button>
      </form>
    </>
  );
}
