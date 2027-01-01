import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  FileJson,
  FileSpreadsheet,
  MessageSquareText,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { dataService } from '../../services/dataService';
import InfoHint from './InfoHint';
import type {
  AdminAlphaFeedbackResponse,
  AlphaFeedbackAnswerValue,
  AlphaFeedbackQuestion,
  AlphaFeedbackSubmissionRecord,
} from '../../types';

interface AlphaFeedbackPanelProps {
  selectedPlatform: string;
  canDelete: boolean;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

function formatAnswerValue(value: AlphaFeedbackAnswerValue | undefined): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : '—';
  const str = String(value).trim();
  return str || '—';
}

function escapeCsvCell(raw: unknown): string {
  let str = raw === null || raw === undefined ? '' : String(raw);
  // Protect spreadsheet tools against CSV formula injection on untrusted text inputs
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function AlphaFeedbackPanel({
  selectedPlatform,
  canDelete,
  onNotify,
}: AlphaFeedbackPanelProps) {
  const [data, setData] = useState<AdminAlphaFeedbackResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await dataService.getAdminAlphaFeedback(selectedPlatform);
      setData(res);
      if (res.submissions.length <= 20) {
        const nextExpanded: Record<string, boolean> = {};
        for (const s of res.submissions) nextExpanded[s.id] = true;
        setExpandedIds(nextExpanded);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load alpha feedback.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    setConfirmDeleteId(null);
  }, [selectedPlatform]);

  const submissions = data?.submissions ?? [];
  const form = data?.form;

  const filteredSubmissions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return submissions;
    return submissions.filter((sub) => {
      if (sub.username.toLowerCase().includes(q)) return true;
      if (sub.email.toLowerCase().includes(q)) return true;
      if (sub.appVersion.toLowerCase().includes(q)) return true;
      return Object.values(sub.answers).some((val) =>
        formatAnswerValue(val as AlphaFeedbackAnswerValue).toLowerCase().includes(q)
      );
    });
  }, [submissions, search]);

  const allQuestionsForExport = useMemo(() => {
    const byId = new Map<string, AlphaFeedbackQuestion>();
    for (const q of form?.questions ?? []) {
      byId.set(q.id, q);
    }
    for (const sub of submissions) {
      for (const q of sub.questionsSnapshot ?? []) {
        if (!byId.has(q.id)) byId.set(q.id, q);
      }
    }
    return Array.from(byId.values());
  }, [form, submissions]);

  const handleExportJson = () => {
    if (!data || submissions.length === 0) return;
    const stamp = new Date().toISOString().slice(0, 10);
    const payload = {
      exportedAt: new Date().toISOString(),
      platformId: selectedPlatform,
      form: data.form,
      total: submissions.length,
      submissions,
    };
    triggerDownload(
      `alpha-feedback-${selectedPlatform}-${stamp}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
    onNotify(`Exported ${submissions.length} response(s) as JSON.`, 'success');
  };

  const handleExportCsv = () => {
    if (submissions.length === 0) return;
    const stamp = new Date().toISOString().slice(0, 10);
    const headers = [
      'Submission ID',
      'Platform',
      'Username',
      'Email',
      'Submitted At',
      'App Version',
      ...allQuestionsForExport.map((q) => q.label),
    ];

    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const sub of submissions) {
      const row = [
        sub.id,
        sub.platformId,
        sub.username,
        sub.email,
        sub.createdAt,
        sub.appVersion,
        ...allQuestionsForExport.map((q) => formatAnswerValue(sub.answers[q.id])),
      ];
      lines.push(row.map(escapeCsvCell).join(','));
    }

    // UTF-8 BOM ensures Excel parses unicode characters properly
    const csvContent = `\uFEFF${lines.join('\r\n')}`;
    triggerDownload(
      `alpha-feedback-${selectedPlatform}-${stamp}.csv`,
      csvContent,
      'text/csv;charset=utf-8'
    );
    onNotify(`Exported ${submissions.length} response(s) as CSV.`, 'success');
  };

  const handleDelete = async (submission: AlphaFeedbackSubmissionRecord) => {
    setDeletingId(submission.id);
    try {
      await dataService.deleteAdminAlphaFeedback(selectedPlatform, submission.id);
      setData((prev) =>
        prev
          ? {
              ...prev,
              submissions: prev.submissions.filter((item) => item.id !== submission.id),
              total: Math.max(0, prev.total - 1),
            }
          : prev
      );
      setConfirmDeleteId(null);
      onNotify(`Deleted submission from @${submission.username}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete submission.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const latestAt = submissions[0]?.createdAt
    ? new Date(submissions[0].createdAt).toLocaleString()
    : '—';

  return (
    <div className="space-y-5">
      {/* Header & Bulk Export */}
      <div className="glass-card-purple rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 text-[0.6rem] font-extrabold uppercase tracking-widest text-[#00d4ff]">
              <MessageSquareText size={12} /> Temporary Alpha Tool
            </span>
            <h3 className="text-base sm:text-lg font-extrabold uppercase tracking-wider text-white inline-flex items-center gap-1.5">
              Alpha Feedback Responses
              <InfoHint
                label="Alpha Feedback Exports"
                text="Exports merge both current form questions and historical questionsSnapshot entries so older submissions never lose columns. CSV cells are formula-escaped automatically."
              />
            </h3>
            <p className="text-xs text-gray-400">
              View one-time tester feedback submitted from the left-side popup and export all responses in one file.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="glass-card px-3 py-2 rounded-xl text-xs font-bold uppercase text-gray-300 hover:text-white flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={submissions.length === 0}
              className="px-3.5 py-2 rounded-xl bg-[#00ff88]/15 hover:bg-[#00ff88]/25 border border-[#00ff88]/40 text-[#00ff88] text-xs font-extrabold uppercase flex items-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <FileSpreadsheet size={14} /> Export CSV
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              disabled={submissions.length === 0}
              className="px-3.5 py-2 rounded-xl bg-[#00d4ff]/15 hover:bg-[#00d4ff]/25 border border-[#00d4ff]/40 text-[#00d4ff] text-xs font-extrabold uppercase flex items-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <FileJson size={14} /> Export JSON
            </button>
          </div>
        </div>

        {/* Summary Metrics */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="glass-card rounded-xl p-3.5">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400 tracking-wider block">
              Total Submissions
            </span>
            <span className="text-xl font-extrabold font-mono text-white">
              {data?.total ?? 0}
            </span>
          </div>
          <div className="glass-card rounded-xl p-3.5">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400 tracking-wider flex items-center gap-1">
              Form Status
              <InfoHint
                label="Feedback Form States"
                text="Live = active popup collecting responses; Awaiting Questions = popup shows 'Coming Soon'; Closed = hidden from testers."
              />
            </span>
            <span
              className={`text-sm font-extrabold uppercase ${
                !form?.enabled
                  ? 'text-red-300'
                  : form.questions.length === 0
                    ? 'text-amber-300'
                    : 'text-[#00ff88]'
              }`}
            >
              {!form?.enabled
                ? 'Closed'
                : form.questions.length === 0
                  ? 'Awaiting Questions'
                  : `Live · ${form.questions.length} Question${form.questions.length === 1 ? '' : 's'}`}
            </span>
          </div>
          <div className="glass-card rounded-xl p-3.5">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400 tracking-wider block">
              Latest Response
            </span>
            <span className="text-xs font-mono text-gray-200">{latestAt}</span>
          </div>
        </div>

        {form && form.questions.length === 0 && (
          <div className="rounded-xl bg-amber-500/12 border border-amber-500/35 px-4 py-3 text-xs text-amber-200">
            No questions are configured yet. Signed-in users can see the left-side popup with a &ldquo;Coming Soon&rdquo; notice until the questions are added to the form definition.
          </div>
        )}
      </div>

      {/* Filter & Submissions List */}
      <div className="glass-card-purple rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search username, email, or answer..."
              className="w-full bg-black/40 border border-white/10 focus:border-[#00d4ff] rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder:text-gray-500 outline-none"
            />
          </div>
          <span className="text-[0.65rem] font-bold uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
            <Download size={12} /> Showing {filteredSubmissions.length} of {submissions.length}
          </span>
        </div>

        {loading && !data ? (
          <p className="text-xs text-gray-400 py-10 text-center">Loading alpha feedback...</p>
        ) : filteredSubmissions.length === 0 ? (
          <p className="text-xs text-gray-500 py-10 text-center">
            {submissions.length === 0
              ? `No alpha feedback submissions yet on ${selectedPlatform.toUpperCase()}.`
              : 'No submissions match your search.'}
          </p>
        ) : (
          <div className="space-y-3">
            {filteredSubmissions.map((sub) => {
              const isExpanded = Boolean(expandedIds[sub.id]);
              const qList =
                sub.questionsSnapshot.length > 0 ? sub.questionsSnapshot : allQuestionsForExport;

              return (
                <div
                  key={sub.id}
                  className="glass-card rounded-2xl border border-white/10 overflow-hidden"
                >
                  <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => toggleExpand(sub.id)}
                      className="flex-1 min-w-0 text-left flex items-center gap-3"
                    >
                      <span className="text-gray-400 shrink-0">
                        {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-white truncate">
                            @{sub.username}
                          </span>
                          {sub.appVersion && (
                            <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-[0.55rem] text-gray-300">
                              {sub.appVersion}
                            </span>
                          )}
                        </div>
                        <span className="text-[0.65rem] text-gray-400 block truncate">
                          {sub.email || sub.userId} · {new Date(sub.createdAt).toLocaleString()}
                        </span>
                      </div>
                    </button>

                    {canDelete && (
                      <div className="flex items-center gap-2 shrink-0">
                        {confirmDeleteId === sub.id ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleDelete(sub)}
                              disabled={deletingId === sub.id}
                              className="px-2.5 py-1.5 rounded-lg bg-red-500/25 border border-red-500/50 text-red-200 text-[0.65rem] font-extrabold uppercase disabled:opacity-50"
                            >
                              {deletingId === sub.id ? 'Deleting...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-gray-300 text-[0.65rem] font-bold uppercase"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(sub.id)}
                            title="Delete submission"
                            className="p-2 rounded-lg text-gray-500 hover:text-red-300 hover:bg-red-500/10 transition-colors"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="border-t border-white/10 px-4 py-4 bg-black/25 space-y-3">
                      {qList.length === 0 ? (
                        Object.entries(sub.answers).map(([k, v]) => (
                          <div key={k} className="space-y-0.5">
                            <span className="text-[0.65rem] font-bold uppercase tracking-wider text-gray-400">
                              {k}
                            </span>
                            <p className="text-xs text-white whitespace-pre-wrap break-words">
                              {formatAnswerValue(v as AlphaFeedbackAnswerValue)}
                            </p>
                          </div>
                        ))
                      ) : (
                        qList.map((q, idx) => (
                          <div key={q.id} className="space-y-1">
                            <span className="text-[0.65rem] font-bold text-[#00d4ff] block">
                              Q{idx + 1}. {q.label}
                            </span>
                            <p className="text-xs text-gray-100 whitespace-pre-wrap break-words bg-white/[0.03] border border-white/5 rounded-lg px-3 py-2">
                              {formatAnswerValue(sub.answers[q.id])}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
