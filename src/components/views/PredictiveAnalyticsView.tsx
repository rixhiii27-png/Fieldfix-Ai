import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Brain,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  assessEquipmentIntelligence,
  fetchAnalyticsOverview,
  fetchEquipmentIntelligence,
} from '../../lib/apiClient';
import type {
  AnalyticsOverviewResponse,
  AnalyticsTimeWindow,
  EquipmentIntelligenceBundle,
  SavedEquipmentRecord,
} from '../../types/fieldfix';
import { TelemetryLineChart } from '../charts/TelemetryLineChart';
import { ExecutiveIntelligenceDashboard } from '../reports/ExecutiveIntelligenceDashboard';
import { KpiCard } from '../ui/KpiCard';
import { PageHeader } from '../ui/PageHeader';
import { KpiRowSkeleton, SkeletonBlock } from '../ui/Skeleton';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/ToastContext';

interface PredictiveAnalyticsViewProps {
  isAuthenticated: boolean;
  savedEquipment: SavedEquipmentRecord[];
  onSignIn: () => Promise<void>;
  onOpenReportInCentre: (reportId: string) => void;
  onJumpToReportsCentre: () => void;
  onBack?: () => void;
}

export const PredictiveAnalyticsView: React.FC<PredictiveAnalyticsViewProps> = ({
  isAuthenticated,
  savedEquipment,
  onSignIn,
  onOpenReportInCentre,
  onJumpToReportsCentre,
  onBack,
}) => {
  const { pushToast } = useToast();
  const [selectedEqId, setSelectedEqId] = useState<string>(savedEquipment[0]?.equipmentId || '');
  const [windowRange, setWindowRange] = useState<AnalyticsTimeWindow>('24h');
  const [overview, setOverview] = useState<AnalyticsOverviewResponse | null>(null);
  const [bundle, setBundle] = useState<EquipmentIntelligenceBundle | null>(null);
  const [loading, setLoading] = useState(false);
  const [assessBusy, setAssessBusy] = useState(false);

  useEffect(() => {
    if (!selectedEqId && savedEquipment.length > 0) {
      setSelectedEqId(savedEquipment[0].equipmentId);
    }
  }, [savedEquipment, selectedEqId]);

  const loadAnalytics = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    try {
      const ov = await fetchAnalyticsOverview();
      setOverview(ov);
      const targetId = selectedEqId || savedEquipment[0]?.equipmentId;
      if (targetId) {
        const intel = await fetchEquipmentIntelligence(targetId, { window: windowRange });
        setBundle(intel);
      }
    } catch (err) {
      pushToast({
        title: 'Analytics load warning',
        description: err instanceof Error ? err.message : 'Unable to retrieve predictive insights.',
        tone: 'warning',
      });
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, selectedEqId, savedEquipment, windowRange, pushToast]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const handleAssessNow = async () => {
    if (!selectedEqId) return;
    setAssessBusy(true);
    try {
      const res = await assessEquipmentIntelligence(selectedEqId, {
        window: windowRange,
        includeAiExplanation: true,
      });
      setBundle(res);
      pushToast({
        title: 'Predictive Health Assessment Saved',
        description: `Health Index: ${res.healthAssessment.healthIndex.score ?? 'N/A'}`,
        tone: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Assessment failed',
        description: err instanceof Error ? err.message : 'Unable to assess equipment.',
        tone: 'critical',
      });
    } finally {
      setAssessBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        onBack={onBack}
        eyebrow="Phase 9 & 10 · Health Scoring, Trends & Predictive Forecasting"
        title="Predictive Analytics & Fleet Intelligence"
        description="Transparent statistical drift detection, OEM spec compliance scoring, and AI-grounded maintenance forecasting."
        actions={
          isAuthenticated && savedEquipment.length > 0 ? (
            <>
              <select
                aria-label="Select equipment for analytics"
                value={selectedEqId}
                onChange={(e) => setSelectedEqId(e.target.value)}
                className="w-full sm:w-auto min-h-[42px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs font-mono-tabular text-[#F2F4F3] focus:outline-none focus:border-[#A9927D]"
              >
                {savedEquipment.map((eq) => (
                  <option key={eq.equipmentId} value={eq.equipmentId}>
                    {eq.assetCode} — {eq.equipmentName}
                  </option>
                ))}
              </select>
              <select
                aria-label="Analytics time window"
                value={windowRange}
                onChange={(e) => setWindowRange(e.target.value as AnalyticsTimeWindow)}
                className="w-full sm:w-auto min-h-[42px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs font-mono-tabular text-[#A9927D] focus:outline-none focus:border-[#A9927D]"
              >
                <option value="24h">24h Window</option>
                <option value="7d">7d Window</option>
                <option value="30d">30d Window</option>
              </select>
              <button
                type="button"
                onClick={handleAssessNow}
                disabled={assessBusy || !selectedEqId}
                className="ff-btn-primary ff-press min-h-[42px] rounded-xl px-4 py-2 text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {assessBusy ? 'Assessing...' : 'Run Health Assessment'}
              </button>
            </>
          ) : undefined
        }
      />

      {!isAuthenticated ? (
        <div className="ff-panel rounded-2xl p-8 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-[#181412] border border-[#5E503F]/60 flex items-center justify-center mx-auto">
            <BarChart3 className="w-5 h-5 text-[#A9927D]" />
          </div>
          <h2 className="font-display text-lg font-semibold text-[#F2F4F3]">
            Sign in to Unlock Cloud Predictive Analytics
          </h2>
          <p className="text-xs text-[#A9927D] max-w-md mx-auto leading-relaxed">
            Predictive health scoring and fleet trend computation evaluate persisted Firestore
            telemetry, fault histories, and OEM bounds.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="ff-btn-primary ff-press min-h-[44px] rounded-xl px-5 py-2 text-xs cursor-pointer"
          >
            Sign in with Google
          </button>
        </div>
      ) : (
        <>
          {loading && !overview ? (
            <KpiRowSkeleton count={4} />
          ) : overview ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard
                label="Monitored Assets"
                value={overview.equipmentTotal}
                detail={`${overview.telemetryCoverage.equipmentWithFreshTelemetry} fresh · ${overview.telemetryCoverage.equipmentWithStaleTelemetry} stale`}
                icon={Activity}
                tone="taupe"
              />
              <KpiCard
                label="Active Faults"
                value={overview.faultSummary.activeFaultsCount}
                detail={`${overview.faultSummary.criticalFaultsCount} critical · ${overview.faultSummary.totalFaults} total`}
                icon={ShieldAlert}
                tone={overview.faultSummary.criticalFaultsCount > 0 ? 'rose' : 'emerald'}
              />
              <KpiCard
                label="Attention Units"
                value={overview.attentionPredictiveCount}
                detail={`${overview.persistedAssessmentsCount} saved health assessments`}
                icon={CheckCircle2}
                tone={overview.attentionPredictiveCount > 0 ? 'amber' : 'emerald'}
              />
              <KpiCard
                label="Predictive Insights"
                value={overview.persistedInsightsCount}
                detail={`${overview.telemetryCoverage.totalReadings} stored telemetry readings`}
                icon={Brain}
                tone="burgundy"
              />
            </div>
          ) : null}

          {loading && !bundle ? (
            <div className="ff-panel rounded-2xl p-6 space-y-4">
              <SkeletonBlock className="h-6 w-64" />
              <SkeletonBlock className="h-44 w-full" />
            </div>
          ) : bundle ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 ff-panel rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#A9927D]">
                    Equipment Health Assessment
                  </span>
                  <StatusBadge
                    label={bundle.healthAssessment.overallCondition.replace(/_/g, ' ')}
                    tone={
                      bundle.healthAssessment.overallCondition === 'CRITICAL_ESCALATION' ||
                      bundle.healthAssessment.overallCondition === 'FAULT_DETECTED'
                        ? 'critical'
                        : bundle.healthAssessment.overallCondition === 'NORMAL'
                          ? 'nominal'
                          : 'warning'
                    }
                    compact
                  />
                </div>
                <p className="font-display text-3xl font-bold font-mono-tabular text-[#F2F4F3]">
                  {bundle.healthAssessment.healthIndex.score !== null
                    ? `${bundle.healthAssessment.healthIndex.score} / 100`
                    : 'Insufficient Data'}
                </p>
                <p className="text-xs text-[#A9927D]">{bundle.healthAssessment.healthIndex.label}</p>
                <div className="pt-3 border-t border-[#5E503F]/50 space-y-2 text-xs">
                  <p className="font-mono-tabular text-[11px] text-[#C68B45] uppercase">
                    Predictive Outcome: {bundle.predictiveInsight.outcome}
                  </p>
                  <p className="text-[#F2F4F3] leading-relaxed">{bundle.predictiveInsight.summary}</p>
                  {bundle.predictiveInsight.aiExplanationText && (
                    <p className="p-3 rounded-xl bg-[#0A0908] border border-[#5E503F]/50 text-[11px] text-[#A9927D] leading-relaxed">
                      {bundle.predictiveInsight.aiExplanationText}
                    </p>
                  )}
                </div>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 gap-4">
                {bundle.analytics.metricStats.slice(0, 2).map((stat, idx) => (
                  <TelemetryLineChart
                    key={stat.metric}
                    title={`${stat.label} (${windowRange.toUpperCase()})`}
                    provenanceLabel={`${bundle.analytics.sampleCount} samples · Trend: ${stat.trendDirection}`}
                    timestamps={bundle.analytics.timeSeries.map((pt) => pt.timestamp)}
                    series={[
                      {
                        label: stat.label,
                        color: idx === 0 ? '#A9927D' : '#C84B59',
                        unit: stat.unit,
                        values: bundle.analytics.timeSeries.map((pt) => pt.metrics[stat.metric] ?? 0),
                      },
                    ]}
                  />
                ))}
                {bundle.analytics.metricStats.length === 0 && (
                  <div className="ff-panel rounded-2xl p-6 flex flex-wrap items-center justify-between gap-3 text-xs text-[#A9927D]">
                    <span>No telemetry points stored in the {windowRange} window for this asset.</span>
                    <button
                      type="button"
                      onClick={loadAnalytics}
                      className="ff-btn-secondary ff-press min-h-[40px] rounded-xl px-3.5 py-2 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Retry
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {/* Executive Operational Analytics */}
          <ExecutiveIntelligenceDashboard
            isAuthenticated={isAuthenticated}
            savedEquipment={savedEquipment}
            onOpenReportInCentre={onOpenReportInCentre}
            onJumpToReportsCentre={onJumpToReportsCentre}
          />
        </>
      )}
    </div>
  );
};
