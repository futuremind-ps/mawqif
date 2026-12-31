import { useCallback, useEffect, useState } from 'react';
import { money, type Any } from './api';
import { Empty, ErrorState, Spinner } from './ui';

/** Public availability page /lot/:slug — free spots per zone + tariff, no login. */
export default function LotPublic({ slug }: { slug: string }) {
  const [data, setData] = useState<Any>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/public/lots/${slug}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'الموقف غير موجود');
      setData(body); setError('');
    } catch (e) { setError((e as Error).message); }
  }, [slug]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000); // refresh availability every 30s
    return () => clearInterval(t);
  }, [load]);

  if (error && !data) return <div className="portal-wrap"><ErrorState text={error} retry={load} /></div>;
  if (!data) return <div className="portal-wrap"><Spinner /></div>;
  const { lot, availability } = data;
  const t = lot.tariff;
  return (
    <div className="portal-wrap">
      <div className="brand" style={{ textAlign: 'center' }}>موقف<small>التوفر المباشر</small></div>
      <div className="lane" />
      <div className="card" style={{ textAlign: 'center' }}>
        <h1>{lot.name}</h1>
        <p className="muted">{lot.address}{lot.city ? ` · ${lot.city}` : ''} · {lot.openHours}</p>
        <div className="big-free">{availability.free}</div>
        <p>موقف شاغر من أصل {availability.total} ({availability.pct}% إشغال)</p>
        <div className="progress"><div style={{ width: `${availability.pct}%` }} /></div>
        <p className="muted" style={{ fontSize: '.8rem' }}>
          آخر تحديث: {new Date(data.updatedAt).toLocaleTimeString('ar')} — تُحدَّث الصفحة تلقائيًا
        </p>
      </div>
      <h3 style={{ marginTop: '1.2rem' }}>الشواغر حسب المنطقة</h3>
      {availability.zones.length === 0 && <Empty text="لا مناطق معرفة بعد" />}
      <div className="grid">
        {availability.zones.map((z: Any) => (
          <div className="card" key={z.id}>
            <h3>{z.name}{z.level ? ` · ${z.level}` : ''}</h3>
            <div className="stat-value">{z.free} <small className="muted">/ {z.total} شاغر</small></div>
            <div className="progress"><div style={{ width: `${z.pct}%` }} /></div>
          </div>
        ))}
      </div>
      <h3 style={{ marginTop: '1.2rem' }}>التعرفة</h3>
      <div className="card">
        <table>
          <tbody>
            <tr><td>أول {t.graceMinutes} دقيقة</td><td>مجانًا</td></tr>
            <tr><td>كل ساعة مبدوءة</td><td>{money(t.hourlyRateMinor, lot.currency)}</td></tr>
            {t.dailyCapMinor > 0 && <tr><td>الحد الأقصى اليومي</td><td>{money(t.dailyCapMinor, lot.currency)}</td></tr>}
            <tr><td>تذكرة مفقودة</td><td>{money(t.lostTicketFeeMinor, lot.currency)}</td></tr>
            <tr><td>اشتراك شهري</td><td>{money(t.subscriptionMonthlyMinor, lot.currency)}</td></tr>
          </tbody>
        </table>
        <p className="muted" style={{ fontSize: '.85rem' }}>
          الدراجات النارية نصف التعرفة، والدفع الرباعي والفان مرة ونصف، والشاحنات والحافلات الضعف.
          المشتركون شهريًا يدخلون ويخرجون بدون رسوم إضافية.
        </p>
      </div>
    </div>
  );
}
