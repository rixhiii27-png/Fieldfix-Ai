import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  FileSearch,
  HelpCircle,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import type {
  DiagnosticReportRecord,
  StoredFaultEventRecord,
  TroubleshootingGuideRecord,
} from '../types/fieldfix';
import {
  fetchDiagnosticReportById,
  fetchEquipmentDiagnostics,
  fetchEquipmentTroubleshooting,
  runDiagnosticAgent,
  runTroubleshootingAgent,
} from '../lib/apiClient';
import { StatusBadge } from './ui/StatusBadge';

interface Phase5DiagnosticsPanelProps {
  equipmentId: string;
  equipmentName: string;
  equipmentFaultEvents: StoredFaultEventRecord[];
  requestedFaultEventId?: string | null;
  onClearRequestedFault?: () => void;
}

export const Phase5DiagnosticsPanel: React.FC<Phase5DiagnosticsPanelProps> = ({
  equipmentId,
  equipmentName,
  equipmentFaultEvents,
  requestedFaultEventId,
  onClearRequestedFault,
}) => {
  const realFaultEvents = equipmentFaultEvents.filter((f) => f.sourceCollection !== 'anomalies');

  const [selectedFaultId, setSelectedFaultId] = useState<string>(realFaultEvents[0]?.faultId || '');
  const [diagnostics, setDiagnostics] = useState<DiagnosticReportRecord[]>([]);
  const [guides, setGuides] = useState<TroubleshootingGuideRecord[]>([]);
  const [activeDiagId, setActiveDiagId] = useState<string | null>(null);
  const [activeGuideId, setActiveGuideId] = useState<string | null>(null);

  const [loadingSaved, setLoadingSaved] = useState(false);
  const [diagBusy, setDiagBusy] = useState(false);
  const [guideBusy, setGuideBusy] = useState(false);
  const [includeAi, setIncludeAi] = useState(true);
  const [uploadedOnly, setUploadedOnly] = useState(false);

  const [showFullReport, setShowFullReport] = useState(true);
  const [showTechRefs, setShowTechRefs] = useState(false);

  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (requestedFaultEventId && realFaultEvents.some((f) => f.faultId === requestedFaultEventId)) {
      setSelectedFaultId(requestedFaultEventId);
    } else if (!selectedFaultId && realFaultEvents[0]) {
      setSelectedFaultId(realFaultEvents[0].faultId);
    }
  }, [requestedFaultEventId, realFaultEvents, selectedFaultId]);

  useEffect(() => {
    let mounted = true;
    setLoadingSaved(true);
    setErrorMsg(null);
    setFeedback(null);

    Promise.all([
      fetchEquipmentDiagnostics(equipmentId, { limit: 10 }),
      fetchEquipmentTroubleshooting(equipmentId, { limit: 10 }),
    ])
      .then(([diagRes, guideRes]) => {
        if (!mounted) return;
        setDiagnostics(diagRes.diagnosticReports);
        setGuides(guideRes.troubleshootingGuides);
        setActiveDiagId(diagRes.diagnosticReports[0]?.diagnosticId || null);
        setActiveGuideId(guideRes.troubleshootingGuides[0]?.guideId || null);
      })
      .catch((err) => {
        if (mounted) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Unable to load saved Diagnostic Reports and Troubleshooting Guides.'
          );
        }
      })
      .finally(() => {
        if (mounted) setLoadingSaved(false);
      });

    return () => {
      mounted = false;
    };
  }, [equipmentId]);

  const activeDiagnostic =
    diagnostics.find((d) => d.diagnosticId === activeDiagId) || diagnostics[0] || null;
  const activeGuide =
    guides.find(
      (g) =>
        g.guideId === activeGuideId ||
        (activeDiagnostic && g.diagnosticId === activeDiagnostic.diagnosticId)
    ) ||
    guides[0] ||
    null;

  const handleRunDiagnostic = async (forceRegenerate = false) => {
    const targetFaultId = selectedFaultId || realFaultEvents[0]?.faultId;
    if (!targetFaultId) {
      setErrorMsg(
        'No persisted Fault Event exists for this equipment yet. Run Fault Detection first to generate an input fault event.'
      );
      return;
    }
    setDiagBusy(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await runDiagnosticAgent({
        faultEventId: targetFaultId,
        includeAiSynthesis: includeAi,
        forceRegenerate,
        uploadedDocsOnly: uploadedOnly,
      });
      const report = res.diagnosticReport;
      setDiagnostics((prev) => [
        report,
        ...prev.filter((d) => d.diagnosticId !== report.diagnosticId),
      ]);
      setActiveDiagId(report.diagnosticId);
      setShowFullReport(true);
      setFeedback({
        ok: true,
        text: res.deduplicated
          ? `Loaded existing Diagnostic Report ${report.diagnosticId} (deduplicated against unchanged fault/telemetry state).`
          : `Diagnostic Report ${report.diagnosticId} saved to Firestore (${report.status}, AI synthesis: ${report.aiSynthesisStatus}).`,
      });
      onClearRequestedFault?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Diagnostic Agent execution failed.');
    } finally {
      setDiagBusy(false);
    }
  };

  const handleViewDiagnosticReport = async (diagnosticId: string) => {
    setErrorMsg(null);
    setShowFullReport(true);
    try {
      const fresh = await fetchDiagnosticReportById(diagnosticId);
      setDiagnostics((prev) => [
        fresh.diagnosticReport,
        ...prev.filter((d) => d.diagnosticId !== fresh.diagnosticReport.diagnosticId),
      ]);
      setActiveDiagId(fresh.diagnosticReport.diagnosticId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch diagnostic report.');
    }
  };

  const handleGenerateTroubleshooting = async (forceRegenerate = false) => {
    if (!activeDiagnostic) {
      setErrorMsg('Run Diagnostic first so the Troubleshooting Agent receives a persisted Diagnostic Report.');
      return;
    }
    setGuideBusy(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await runTroubleshootingAgent({
        diagnosticId: activeDiagnostic.diagnosticId,
        includeAiSynthesis: includeAi,
        forceRegenerate,
        uploadedDocsOnly: uploadedOnly,
      });
      const guide = res.troubleshootingGuide;
      setGuides((prev) => [guide, ...prev.filter((g) => g.guideId !== guide.guideId)]);
      setActiveGuideId(guide.guideId);
      setFeedback({
        ok: true,
        text: res.deduplicated
          ? `Loaded existing Troubleshooting Guide ${guide.guideId} (deduplicated for Diagnostic ${activeDiagnostic.diagnosticId}).`
          : `Troubleshooting Guide ${guide.guideId} saved to Firestore (${guide.status}, AI synthesis: ${guide.aiSynthesisStatus}).`,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Troubleshooting Agent execution failed.');
    } finally {
      setGuideBusy(false);
    }
  };

  return (
    <div className="rounded-lg p-3.5 bg-[#12100E] border border-[#5E503F]/55 space-y-3">
      {/* Header & Agent Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#5E503F]/45">
        <div>
          <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#C68B45] inline-flex items-center gap-1.5">
            <FileSearch className="w-3.5 h-3.5" />
            Phase 5 · Diagnostic Intelligence &amp; Technician Guidance
          </span>
          <p className="text-[10px] text-[#A9927D] mt-0.5">
            Real Firestore pipeline: Fault Event → Diagnostic Agent → Troubleshooting Agent ({equipmentName})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-[10px] font-mono-tabular text-[#A9927D] cursor-pointer">
            <input
              type="checkbox"
              checked={includeAi}
              onChange={(e) => setIncludeAi(e.target.checked)}
              className="accent-[#A9927D]"
            />
            Gemini Synthesis
          </label>
          <label className="inline-flex items-center gap-1.5 text-[10px] font-mono-tabular text-[#A9927D] cursor-pointer">
            <input
              type="checkbox"
              checked={uploadedOnly}
              onChange={(e) => setUploadedOnly(e.target.checked)}
              className="accent-[#C68B45]"
            />
            Uploaded Docs Only
          </label>
        </div>
      </div>

      {/* Fault Event Input Selector & Action Buttons */}
      <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2">
        <select
          value={selectedFaultId}
          onChange={(e) => setSelectedFaultId(e.target.value)}
          disabled={realFaultEvents.length === 0 || diagBusy}
          aria-label="Select fault event for diagnostic investigation"
          className="flex-1 min-w-[200px] rounded-md bg-[#0A0908] border border-[#5E503F]/60 px-2.5 py-1.5 font-mono-tabular text-[11px] text-[#F2F4F3] disabled:opacity-50"
        >
          {realFaultEvents.length === 0 ? (
            <option value="">No persisted Fault Events for this unit</option>
          ) : (
            realFaultEvents.map((fe) => (
              <option key={fe.faultId} value={fe.faultId}>
                [{String(fe.severity).toUpperCase()}] {fe.faultCategory} · {fe.faultId.slice(0, 14)}
              </option>
            ))
          )}
        </select>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={diagBusy || realFaultEvents.length === 0}
            onClick={() => handleRunDiagnostic(false)}
            className="ff-btn-primary px-3 py-1.5 text-[11px] disabled:opacity-50 cursor-pointer"
          >
            {diagBusy ? 'Diagnosing...' : 'Run Diagnostic'}
          </button>

          <button
            type="button"
            disabled={guideBusy || !activeDiagnostic}
            onClick={() => handleGenerateTroubleshooting(false)}
            className="ff-btn-secondary px-3 py-1.5 text-[11px] disabled:opacity-50 cursor-pointer"
          >
            {guideBusy ? 'Generating...' : 'Generate Troubleshooting Guidance'}
          </button>

          {activeDiagnostic && (
            <button
              type="button"
              onClick={() =>
                showFullReport
                  ? setShowFullReport(false)
                  : handleViewDiagnosticReport(activeDiagnostic.diagnosticId)
              }
              className="ff-btn-secondary px-2.5 py-1.5 font-mono-tabular text-[10px] cursor-pointer"
            >
              {showFullReport ? 'Hide Report' : 'View Diagnostic Report'}
            </button>
          )}

          {activeDiagnostic && (
            <button
              type="button"
              onClick={() => setShowTechRefs((v) => !v)}
              className="ff-btn-secondary px-2.5 py-1.5 font-mono-tabular text-[10px] cursor-pointer inline-flex items-center gap-1"
            >
              <BookOpen className="w-3 h-3" />
              View Technical References ({activeDiagnostic.technicalReferences.length})
            </button>
          )}
        </div>
      </div>

      {/* Status / Error Feedback */}
      {errorMsg && (
        <div className="rounded-md p-2.5 bg-[#49111C]/45 border border-[#C84B59]/55 text-[11px] text-[#E07A86] break-words">
          {errorMsg}
        </div>
      )}
      {feedback && (
        <div
          className={`rounded-md p-2 border text-[11px] break-words ${
            feedback.ok
              ? 'bg-[#6B9E78]/10 border-[#6B9E78]/45 text-[#6B9E78]'
              : 'bg-[#49111C]/40 border-[#C84B59]/50 text-[#E07A86]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {loadingSaved ? (
        <p className="font-mono-tabular text-[11px] text-[#A9927D]">
          Loading persisted Diagnostic Reports and Troubleshooting Guides from Firestore...
        </p>
      ) : !activeDiagnostic ? (
        <div className="rounded-md p-3 bg-[#0A0908] border border-dashed border-[#5E503F]/60 text-[11px] text-[#A9927D]">
          No Diagnostic Report saved for this unit yet. Select a persisted Fault Event above and click{' '}
          <strong className="text-[#F2F4F3]">Run Diagnostic</strong> to investigate actual stored telemetry and documentation.
        </div>
      ) : (
        <div className="space-y-3">
          {/* DIAGNOSTIC INTELLIGENCE SECTION */}
          {showFullReport && (
            <div className="rounded-md p-3.5 bg-[#0A0908] border border-[#5E503F]/50 space-y-3 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#5E503F]/45">
                <div className="flex flex-wrap items-center gap-1.5 font-mono-tabular text-[10px]">
                  <span className="text-[#C68B45] font-semibold uppercase">
                    Diagnostic Intelligence
                  </span>
                  <StatusBadge
                    label={activeDiagnostic.status}
                    tone={
                      activeDiagnostic.status === 'ESCALATED'
                        ? 'critical'
                        : activeDiagnostic.status === 'INSUFFICIENT_EVIDENCE'
                          ? 'warning'
                          : 'info'
                    }
                    compact
                  />
                  <span className="rounded px-1.5 py-0.5 bg-[#12100E] border border-[#5E503F]/50 text-[#A9927D]">
                    AI: {activeDiagnostic.aiSynthesisStatus}
                  </span>
                </div>
                <span className="font-mono-tabular text-[10px] text-[#8A7A68]">
                  {activeDiagnostic.diagnosticId} · Fault: {activeDiagnostic.faultEventId}
                </span>
              </div>

              {/* Escalation Banner */}
              {activeDiagnostic.escalationRequired && (
                <div className="rounded-md p-2.5 bg-[#49111C]/45 border border-[#C84B59]/55 text-[#F2F4F3] flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-[#E07A86] shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-mono-tabular text-[10px] uppercase font-semibold text-[#E07A86]">
                      Escalation Required
                    </p>
                    <p className="text-[11px] leading-relaxed">
                      {activeDiagnostic.escalationReason ||
                        'Keep clear of affected electrical/battery equipment and escalate immediately to qualified, authorized personnel.'}
                    </p>
                  </div>
                </div>
              )}

              {/* Observed Condition */}
              <div className="rounded-md p-2.5 bg-[#12100E] border border-[#6B9E78]/45 space-y-1">
                <p className="font-mono-tabular text-[10px] uppercase text-[#6B9E78] font-semibold flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  Confirmed Observation (From Persisted Records)
                </p>
                <p className="text-[#F2F4F3] leading-relaxed break-words">
                  {activeDiagnostic.observedCondition}
                </p>
                <p className="font-mono-tabular text-[10px] text-[#8A7A68]">
                  Source Fault: {activeDiagnostic.faultCategory} ({activeDiagnostic.faultSeverity}) · Data Source:{' '}
                  {activeDiagnostic.dataSource}
                </p>
              </div>

              {/* Supporting Evidence */}
              {activeDiagnostic.evidence.length > 0 && (
                <div className="space-y-1">
                  <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D]">
                    Supporting Telemetry &amp; Record Evidence ({activeDiagnostic.evidence.length})
                  </p>
                  <ul className="space-y-1">
                    {activeDiagnostic.evidence.map((ev, i) => (
                      <li
                        key={`${ev.referenceId}-${i}`}
                        className="rounded p-2 bg-[#12100E] border border-[#5E503F]/50 text-[11px] text-[#F2F4F3]/90 break-words"
                      >
                        <span className="font-mono-tabular text-[9px] text-[#6B9E78] mr-1.5">
                          [{ev.label} · {ev.sourceType}]
                        </span>
                        {ev.statement}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Possible Explanations */}
              <div className="space-y-1.5">
                <p className="font-mono-tabular text-[10px] uppercase text-[#C68B45]">
                  Possible Explanations (Non-Definitive · Not Confirmed Root Causes)
                </p>
                <div className="grid grid-cols-1 gap-2">
                  {activeDiagnostic.possibleCauses.map((cause, idx) => (
                    <div
                      key={`${cause.title}-${idx}`}
                      className="rounded-md p-2.5 bg-[#12100E] border border-[#C68B45]/35 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-semibold text-[#F2F4F3] text-xs">{cause.title}</span>
                        <div className="flex flex-wrap items-center gap-1 font-mono-tabular text-[9px]">
                          <span className="rounded px-1.5 py-0.5 bg-[#C68B45]/12 border border-[#C68B45]/45 text-[#C68B45]">
                            {cause.label}
                          </span>
                          <span className="rounded px-1.5 py-0.5 bg-[#0A0908] border border-[#5E503F]/50 text-[#A9927D]">
                            EVIDENCE: {cause.qualitativeEvidenceLevel}
                          </span>
                          <span className="rounded px-1.5 py-0.5 bg-[#0A0908] border border-[#5E503F]/50 text-[#8A7A68]">
                            {cause.sourceBasis}
                          </span>
                        </div>
                      </div>
                      <p className="text-[#F2F4F3]/90 leading-relaxed break-words">{cause.explanation}</p>
                      {cause.documentCitation && (
                        <p className="font-mono-tabular text-[10px] text-[#A9927D]">
                          Cited Source: {cause.documentCitation}
                        </p>
                      )}
                      {cause.missingEvidence.length > 0 && (
                        <p className="text-[10px] text-[#A9927D]">
                          <strong className="text-[#C68B45]">Missing to verify:</strong>{' '}
                          {cause.missingEvidence.join(' ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Missing Information & Limitations */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div className="rounded-md p-2.5 bg-[#12100E] border border-[#5E503F]/50 space-y-1">
                  <p className="font-mono-tabular text-[10px] uppercase text-[#C68B45]">
                    Missing Information ({activeDiagnostic.missingInformation.length})
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[#A9927D]">
                    {activeDiagnostic.missingInformation.map((m, i) => (
                      <li key={i} className="break-words">{m}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-md p-2.5 bg-[#12100E] border border-[#5E503F]/50 space-y-1">
                  <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D]">
                    Diagnostic Limitations ({activeDiagnostic.diagnosticLimitations.length})
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[#A9927D]">
                    {activeDiagnostic.diagnosticLimitations.map((l, i) => (
                      <li key={i} className="break-words">{l}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Recommended Next Assessment */}
              <div className="rounded-md p-2.5 bg-[#181412] border border-[#A9927D]/40">
                <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D] mb-0.5">
                  Recommended Next Assessment
                </p>
                <p className="text-[#F2F4F3] leading-relaxed break-words">
                  {activeDiagnostic.recommendedNextAssessment}
                </p>
              </div>

              {activeDiagnostic.aiErrorNotice && (
                <p className="font-mono-tabular text-[10px] text-[#C68B45]">
                  AI Notice: {activeDiagnostic.aiErrorNotice}
                </p>
              )}
            </div>
          )}

          {/* TECHNICAL REFERENCES DRAWER */}
          {showTechRefs && (
            <div className="rounded-md p-3 bg-[#0A0908] border border-[#A9927D]/45 space-y-2 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-tabular text-[10px] uppercase text-[#A9927D] font-semibold">
                  Technical Knowledge Engine References · {activeDiagnostic.documentationStatus}
                </span>
              </div>
              <p className="text-[#A9927D] text-[11px]">{activeDiagnostic.documentationNotice}</p>
              {activeDiagnostic.technicalReferences.length === 0 ? (
                <p className="font-mono-tabular text-[10px] text-[#C68B45]">
                  No indexed document matched this fault condition. Upload an authorized manufacturer manual in Technical Knowledge to enable grounded citations.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {activeDiagnostic.technicalReferences.map((ref, idx) => (
                    <div
                      key={`${ref.docId}-${idx}`}
                      className="rounded p-2 bg-[#12100E] border border-[#5E503F]/50 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1 font-mono-tabular text-[10px]">
                        <span className="text-[#F2F4F3] font-semibold">
                          {ref.docTitle} · {ref.section}
                        </span>
                        <span
                          className={
                            ref.sourceType === 'uploaded' ? 'text-[#6B9E78]' : 'text-[#C68B45]'
                          }
                        >
                          {ref.sourceLabel}
                        </span>
                      </div>
                      <p className="text-[10px] text-[#A9927D] leading-relaxed break-words">
                        {ref.excerpt}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TECHNICIAN GUIDANCE SECTION */}
          {activeGuide ? (
            <div className="rounded-md p-3.5 bg-[#0A0908] border border-[#7A2334]/60 space-y-3 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#5E503F]/45">
                <div className="flex flex-wrap items-center gap-1.5 font-mono-tabular text-[10px]">
                  <span className="text-[#A9927D] font-semibold uppercase inline-flex items-center gap-1">
                    <Wrench className="w-3.5 h-3.5" />
                    Technician Guidance
                  </span>
                  <StatusBadge
                    label={activeGuide.status}
                    tone={activeGuide.status === 'ESCALATED' ? 'critical' : 'nominal'}
                    compact
                  />
                </div>
                <span className="font-mono-tabular text-[10px] text-[#8A7A68]">
                  {activeGuide.guideId} · From {activeGuide.diagnosticId}
                </span>
              </div>

              {/* Mandatory Safety Warnings */}
              <div className="rounded-md p-2.5 bg-[#49111C]/45 border border-[#C84B59]/55 space-y-1">
                <p className="font-mono-tabular text-[10px] uppercase font-semibold text-[#E07A86] flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Mandatory Safety Warnings
                </p>
                <ul className="list-disc pl-4 space-y-0.5 text-[#F2F4F3]">
                  {activeGuide.safetyWarnings.map((w, i) => (
                    <li key={i} className="break-words">{w}</li>
                  ))}
                </ul>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div className="rounded-md p-2.5 bg-[#12100E] border border-[#5E503F]/50 space-y-1">
                  <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D] flex items-center gap-1">
                    <ClipboardList className="w-3 h-3" />
                    Initial Assessment
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[#F2F4F3]/90">
                    {activeGuide.assessmentGuidance.initialAssessment.map((item, i) => (
                      <li key={i} className="break-words">{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-md p-2.5 bg-[#12100E] border border-[#5E503F]/50 space-y-1">
                  <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D]">
                    Information to Verify
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[#F2F4F3]/90">
                    {activeGuide.informationToVerify.map((item, i) => (
                      <li key={i} className="break-words">{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-md p-2.5 bg-[#12100E] border border-[#5E503F]/50 space-y-1">
                  <p className="font-mono-tabular text-[10px] uppercase text-[#6B9E78]">
                    Safe Visual Observations (From Safe Distance)
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[#F2F4F3]/90">
                    {activeGuide.assessmentGuidance.safeVisualObservations.map((item, i) => (
                      <li key={i} className="break-words">{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-md p-2.5 bg-[#12100E] border border-[#5E503F]/50 space-y-1">
                  <p className="font-mono-tabular text-[10px] uppercase text-[#C68B45] flex items-center gap-1">
                    <HelpCircle className="w-3 h-3" />
                    Questions for Equipment Operator
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[#F2F4F3]/90">
                    {activeGuide.assessmentGuidance.operatorQuestions.map((item, i) => (
                      <li key={i} className="break-words">{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-md p-2.5 bg-[#12100E] border border-[#C68B45]/40 space-y-1">
                  <p className="font-mono-tabular text-[10px] uppercase text-[#C68B45]">
                    Required Technician Qualifications
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[#F2F4F3]/90">
                    {activeGuide.qualificationRequirements.map((item, i) => (
                      <li key={i} className="break-words">{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-md p-2.5 bg-[#12100E] border border-[#C84B59]/45 space-y-1">
                  <p className="font-mono-tabular text-[10px] uppercase text-[#E07A86]">
                    Stop &amp; Escalate Conditions
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[#F2F4F3]/90">
                    {activeGuide.escalationConditions.map((item, i) => (
                      <li key={i} className="break-words">{item}</li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="rounded-md p-2.5 bg-[#12100E] border border-[#5E503F]/50 space-y-1.5">
                <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D]">
                  Relevant Documentation &amp; Preventive Considerations
                </p>
                <p className="text-[11px] text-[#A9927D]">{activeGuide.documentationNotice}</p>
                <ul className="list-disc pl-4 space-y-0.5 text-[#F2F4F3]/90">
                  {activeGuide.assessmentGuidance.preventiveConsiderations.map((item, i) => (
                    <li key={i} className="break-words">{item}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <div className="rounded-md p-2.5 bg-[#0A0908] border border-dashed border-[#5E503F]/60 text-[11px] text-[#A9927D]">
              Diagnostic Report ready. Click{' '}
              <strong className="text-[#F2F4F3]">Generate Troubleshooting Guidance</strong> above to convert these findings into safe, non-hazardous guidance for authorized personnel.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
