import { useCallback, useContext, useEffect, useState } from 'react';
import { MessageSquare, RefreshCw, Star, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import { AdminLayout } from '../../layouts/AdminLayout';
import { AuthContext } from '../../context/AuthContext';
import api from '../../api/axiosInstance';

const Stars = ({ value }) => (
  <span className="inline-flex" aria-label={`${value} out of 5`}>
    {[1, 2, 3, 4, 5].map((n) => (
      <Star key={n} className={`h-4 w-4 ${n <= value ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`} />
    ))}
  </span>
);

export default function FeedbackManagement() {
  const { permissions = [] } = useContext(AuthContext) || {};
  const canManage = permissions.includes('appointments.manage');
  const [rating, setRating] = useState('all');
  const [reviewed, setReviewed] = useState('all');
  const [providerId, setProviderId] = useState('all');
  const [providers, setProviders] = useState([]);
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], pages: 1, total: 0, stats: null });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/providers').then(({ data: d }) => setProviders(Array.isArray(d) ? d : d?.providers || [])).catch(() => {});
  }, []);
  useEffect(() => { setPage(1); }, [rating, reviewed, providerId]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: d } = await api.get('/feedback', {
        params: {
          page,
          ...(rating !== 'all' && { rating }),
          ...(reviewed !== 'all' && { reviewed }),
          ...(providerId !== 'all' && { providerId }),
        },
      });
      setData(d);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not load feedback');
    } finally {
      setLoading(false);
    }
  }, [page, rating, reviewed, providerId]);

  useEffect(() => { load(); }, [load]);

  const toggleReviewed = async (item) => {
    try {
      await api.patch(`/feedback/${item._id}/reviewed`, { reviewed: !item.isReviewed });
      load();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not update feedback');
    }
  };

  const stats = data.stats;
  const maxDist = stats ? Math.max(1, ...Object.values(stats.distribution)) : 1;

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900"><MessageSquare className="h-6 w-6" /> Customer feedback</h1>
            <p className="text-sm text-slate-500">Ratings and comments customers send after a completed appointment.</p>
          </div>
          <button onClick={load} className="rounded-lg border border-slate-300 p-2.5" title="Refresh"><RefreshCw className="h-4 w-4" /></button>
        </div>

        {stats && (
          <div className="grid gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Average rating</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{stats.average || '—'}<span className="text-sm font-normal text-slate-500"> / 5</span></p>
              <p className="text-xs text-slate-500">{data.total} responses</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Not yet reviewed</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{stats.unreviewed}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Low ratings (1–2★)</p>
              <p className="mt-1 text-2xl font-semibold text-red-600">{stats.complaints}</p>
            </div>
            <div className="space-y-1 rounded-xl border border-slate-200 bg-white p-4">
              {[5, 4, 3, 2, 1].map((n) => (
                <div key={n} className="flex items-center gap-2 text-xs text-slate-600">
                  <span className="w-3">{n}</span>
                  <div className="h-2 flex-1 rounded bg-slate-100"><div className="h-2 rounded bg-amber-400" style={{ width: `${(stats.distribution[n] / maxDist) * 100}%` }} /></div>
                  <span className="w-6 text-right">{stats.distribution[n]}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <label className="text-sm font-medium text-slate-700">Rating
            <select value={rating} onChange={(e) => setRating(e.target.value)} className="ml-2 rounded-lg border border-slate-300 px-3 py-2">
              <option value="all">All</option>
              {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} star{n > 1 ? 's' : ''}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Location
            <select value={providerId} onChange={(e) => setProviderId(e.target.value)} className="ml-2 rounded-lg border border-slate-300 px-3 py-2">
              <option value="all">All</option>
              {providers.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Review status
            <select value={reviewed} onChange={(e) => setReviewed(e.target.value)} className="ml-2 rounded-lg border border-slate-300 px-3 py-2">
              <option value="all">All</option><option value="false">Not reviewed</option><option value="true">Reviewed</option>
            </select>
          </label>
        </div>

        <div className="space-y-3">
          {loading && <p className="text-sm text-slate-500">Loading…</p>}
          {!loading && data.items.length === 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">No feedback yet.</div>
          )}
          {data.items.map((f) => (
            <div key={f._id} className={`rounded-xl border bg-white p-4 ${f.flaggedAsComplaint && !f.isReviewed ? 'border-red-200' : 'border-slate-200'}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <Stars value={f.rating} />
                  <p className="mt-1 font-medium text-slate-900">{f.isAnonymous ? 'Anonymous' : f.customerName || 'Customer'}</p>
                  <p className="text-xs text-slate-500">
                    {f.providerId?.name || 'Service'}
                    {f.appointmentId?.tokenLabel && ` · token ${f.appointmentId.tokenLabel}`}
                    {` · ${new Date(f.createdAt).toLocaleString()}`}
                  </p>
                </div>
                {canManage && (
                  <button
                    onClick={() => toggleReviewed(f)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-sm ${f.isReviewed ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-300 text-slate-700'}`}
                  >
                    <Check className="h-4 w-4" /> {f.isReviewed ? 'Reviewed' : 'Mark reviewed'}
                  </button>
                )}
              </div>
              <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700">{f.comment || <span className="text-slate-400">No comment left.</span>}</p>
            </div>
          ))}
        </div>

        {data.pages > 1 && (
          <div className="flex items-center justify-center gap-3 text-sm">
            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-lg border border-slate-300 px-3 py-1.5 disabled:opacity-40">Previous</button>
            <span>Page {page} of {data.pages}</span>
            <button disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)} className="rounded-lg border border-slate-300 px-3 py-1.5 disabled:opacity-40">Next</button>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
