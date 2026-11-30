import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Star, CheckCircle2, AlertCircle } from 'lucide-react';
import api from '../../api/axiosInstance';

const LABELS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

export default function Feedback() {
  const { token } = useParams();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    api.get(`/feedback/form/${encodeURIComponent(token)}`)
      .then(({ data }) => { setInfo(data); if (data.alreadySubmitted) setDone(true); })
      .catch((e) => setError(e.response?.data?.message || 'This feedback link is invalid or has expired.'));
  }, [token]);

  const submit = async (e) => {
    e.preventDefault();
    if (!rating) { setError('Please choose a star rating.'); return; }
    setSubmitting(true);
    setError('');
    try {
      await api.post(`/feedback/form/${encodeURIComponent(token)}`, { rating, comment });
      setDone(true);
    } catch (err) {
      if (err.response?.status === 409) setDone(true);
      else setError(err.response?.data?.message || 'Could not send your feedback. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        {!info && !error && <p className="text-center text-sm text-slate-500">Loading…</p>}

        {!info && error && (
          <div className="text-center">
            <AlertCircle className="mx-auto h-10 w-10 text-amber-500" />
            <p className="mt-3 text-sm text-slate-700">{error}</p>
          </div>
        )}

        {info && done && (
          <div className="text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
            <h1 className="mt-3 text-xl font-semibold text-slate-900">Thank you!</h1>
            <p className="mt-1 text-sm text-slate-600">Your feedback has been shared with our team.</p>
          </div>
        )}

        {info && !done && (
          <form onSubmit={submit} className="space-y-5">
            <div className="text-center">
              <h1 className="text-xl font-semibold text-slate-900">How was your visit?</h1>
              <p className="mt-1 text-sm text-slate-500">
                {info.customerName ? `Hi ${info.customerName}, ` : ''}tell us about your appointment for {info.service}.
              </p>
            </div>

            <div className="text-center">
              <div className="flex justify-center gap-1" onMouseLeave={() => setHover(0)}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-label={`${n} star${n > 1 ? 's' : ''}`}
                    onMouseEnter={() => setHover(n)}
                    onClick={() => setRating(n)}
                    className="p-1"
                  >
                    <Star className={`h-9 w-9 ${(hover || rating) >= n ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`} />
                  </button>
                ))}
              </div>
              <p className="mt-1 h-5 text-sm text-slate-600">{LABELS[hover || rating]}</p>
            </div>

            <label className="block text-sm font-medium text-slate-700">
              Comments <span className="font-normal text-slate-400">(optional)</span>
              <textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={2000}
                rows={4}
                placeholder="What went well? What could we improve?"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>

            {error && <p className="text-sm text-red-600">{error}</p>}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-teal-700 px-4 py-2.5 font-medium text-white disabled:opacity-60"
            >
              {submitting ? 'Sending…' : 'Send feedback'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
