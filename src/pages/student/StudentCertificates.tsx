import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { useCertificateCapture, CertRenderData } from '@/hooks/useCertificateCapture';
import { Loader2, Award, Lock, CheckCircle2, Circle, Download, Star, ExternalLink } from 'lucide-react';

type CertType = 'COURSE_COMPLETION' | 'INTERNSHIP';

interface CertRequest {
  id: string;
  type: CertType;
  courseName: string | null;
  feeApproved: boolean;
  ldmApproved: boolean;
  downloadable: boolean;
  readyForReview: boolean;
  reviewed: boolean;
  reviewUrl: string | null;
  certificateNo: string | null;
  generatedAt: string | null;
}

const TYPE_LABEL: Record<CertType, string> = { COURSE_COMPLETION: 'Course Completion Certificate', INTERNSHIP: 'Internship Certificate' };

function Checkpoint({ done, label }: { done: boolean; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${done ? 'text-emerald-700' : 'text-muted-foreground'}`}>
      {done ? <CheckCircle2 className="w-3 h-3" /> : <Circle className="w-3 h-3" />} {label}
    </span>
  );
}

export default function StudentCertificates() {
  const [rows, setRows] = useState<CertRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const { capture, CaptureNode } = useCertificateCapture();
  const [reviewFor, setReviewFor] = useState<CertRequest | null>(null);
  const [opened, setOpened] = useState(false);
  const [rating, setRating] = useState(0);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const load = () => api.get('/api/student-portal/certificates').then((r) => setRows(r.data.data || []));
  const openReview = (c: CertRequest) => { setReviewFor(c); setOpened(false); setRating(0); setText(''); setErr(''); };
  async function submitReview() {
    if (!reviewFor) return;
    setSaving(true); setErr('');
    try {
      await api.post(`/api/student-portal/certificates/${reviewFor.id}/review`, { rating, text });
      const id = reviewFor.id;
      setReviewFor(null);
      await load();
      download(id);
    } catch (e: unknown) {
      setErr((e as { response?: { data?: { message?: string } } }).response?.data?.message || 'Could not save your review');
    } finally { setSaving(false); }
  }

  useEffect(() => {
    api.get('/api/student-portal/certificates').then((r) => setRows(r.data.data || [])).finally(() => setLoading(false));
  }, []);

  async function download(id: string) {
    setDownloadingId(id);
    try {
      const { data } = await api.get(`/api/student-portal/certificates/${id}/render-data`);
      const renderData = data.data as CertRenderData;
      const blob = await capture(renderData);
      if (!blob) throw new Error('capture failed');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(renderData.certificateNo || 'Certificate').replace(/[^a-z0-9]+/gi, '_')}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      alert('Could not download the certificate right now — please try again in a moment.');
    } finally {
      setDownloadingId(null);
    }
  }

  if (loading) return <div className="flex justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>;

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">My Certificates</h1>

      {rows.length === 0 ? (
        <div className="bg-card rounded-xl border p-10 text-center text-muted-foreground text-sm">
          No certificates yet. Your Course Completion certificate appears here once you're moved into the Placement Pool, and your Internship certificate appears once your portfolio is approved.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {rows.map((c) => (
            <div key={c.id} className="bg-card rounded-xl border p-5">
              <div className={`w-10 h-10 rounded-lg flex items-center justify-center mb-3 ${c.downloadable ? 'bg-amber-50' : 'bg-secondary'}`}>
                {c.downloadable ? <Award className="w-5 h-5 text-amber-600" /> : <Lock className="w-5 h-5 text-muted-foreground" />}
              </div>
              <p className="text-sm font-semibold">{TYPE_LABEL[c.type]}</p>
              {c.courseName && <p className="text-xs text-muted-foreground mt-0.5">{c.courseName}</p>}

              {c.downloadable ? (
                <>
                  <p className="text-xs text-muted-foreground mt-2">Certificate No: {c.certificateNo}</p>
                  <button
                    onClick={() => download(c.id)}
                    disabled={downloadingId === c.id}
                    className="mt-3 w-full flex items-center justify-center gap-2 text-xs font-medium bg-primary text-primary-foreground px-3 py-2 rounded-lg disabled:opacity-50"
                  >
                    {downloadingId === c.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    Download
                  </button>
                </>
              ) : c.readyForReview ? (
                <>
                  <p className="text-xs text-muted-foreground mt-2">Approved. One last step: share a quick Google review to unlock your download.</p>
                  <button onClick={() => openReview(c)} className="mt-3 w-full flex items-center justify-center gap-2 text-xs font-medium bg-amber-500 text-white px-3 py-2 rounded-lg">
                    <Star className="w-3.5 h-3.5" /> Review &amp; download
                  </button>
                </>
              ) : (
                <div className="mt-3 flex flex-col gap-1.5">
                  <p className="text-xs text-muted-foreground mb-0.5">Locked — awaiting approval</p>
                  <Checkpoint done={c.feeApproved} label="Fee / Admin approval" />
                  <Checkpoint done={c.ldmApproved} label="LDM approval" />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {reviewFor && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-card rounded-xl border w-full max-w-md p-5 space-y-4">
            <h2 className="font-semibold">Review us on Google to download</h2>
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">Step 1 — open our Google review page and post your review.</p>
              {reviewFor.reviewUrl ? (
                <a href={reviewFor.reviewUrl} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)} className="inline-flex items-center gap-2 text-xs font-medium border rounded-lg px-3 py-2">
                  <ExternalLink className="w-3.5 h-3.5" /> Open Google reviews
                </a>
              ) : <p className="text-xs text-red-600">The review link is not configured yet. Please contact the academy.</p>}
            </div>
            <div className={`space-y-2 ${opened ? '' : 'opacity-50 pointer-events-none'}`}>
              <p className="text-xs text-muted-foreground">Step 2 — confirm your rating and review here (minimum 30 characters).</p>
              <div className="flex gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" onClick={() => setRating(n)}><Star className={`w-6 h-6 ${n <= rating ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground'}`} /></button>
                ))}
              </div>
              <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="Paste or write the review you posted" className="w-full border rounded-lg p-2 text-sm bg-background" />
              <p className={`text-[11px] ${text.trim().length >= 30 ? 'text-emerald-700' : 'text-muted-foreground'}`}>{text.trim().length}/30 characters</p>
            </div>
            {err && <p className="text-xs text-red-600">{err}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setReviewFor(null)} className="text-xs px-3 py-2 border rounded-lg">Cancel</button>
              <button onClick={submitReview} disabled={saving || rating < 1 || text.trim().length < 30} className="text-xs font-medium bg-primary text-primary-foreground px-3 py-2 rounded-lg disabled:opacity-50">
                {saving ? 'Saving…' : 'Submit & download'}
              </button>
            </div>
          </div>
        </div>
      )}

      {CaptureNode}
    </div>
  );
}
