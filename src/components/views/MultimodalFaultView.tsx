import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FileCode2,
  History,
  Info,
  Mic,
  MicOff,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  EquipmentAsset,
  MultimodalDiagnosisResult,
  Phase8ErrorLogAnalysisResult,
  Phase8ImageAnalysisResult,
  Phase8ImageCategory,
  SavedEquipmentRecord,
} from '../../types/fieldfix';
import {
  analyzeEquipmentImageApi,
  analyzeErrorLogApi,
  fetchMultimodalHistoryApi,
} from '../../lib/apiClient';
import { getAuthHeader } from '../../lib/firebase';
import { PageHeader } from '../ui/PageHeader';
import { StatusBadge } from '../ui/StatusBadge';

interface MultimodalFaultViewProps {
  assets: EquipmentAsset[];
  selectedAssetId: string;
  savedDiagnoses: MultimodalDiagnosisResult[];
  isAuthenticated?: boolean;
  savedEquipment?: SavedEquipmentRecord[];
  onSelectAsset: (assetId: string) => void;
  onSaveDiagnosis: (diag: MultimodalDiagnosisResult) => Promise<void>;
  onCreateWorkOrderFromDiagnosis: (diag: MultimodalDiagnosisResult) => Promise<void>;
  onBack?: () => void;
}

type MultimodalWorkbenchTab = 'combined' | 'image' | 'log';

const IMAGE_CATEGORIES: Array<{ value: Phase8ImageCategory; label: string }> = [
  { value: 'solar_panel', label: 'Solar PV Array / Panel' },
  { value: 'inverter_display', label: 'Inverter LCD / Display' },
  { value: 'bms_screen', label: 'BMS Screen / Rack Telemetry' },
  { value: 'equipment_label', label: 'Equipment Nameplate / Label' },
  { value: 'warning_indicator', label: 'Warning LED / Alarm Indicator' },
  { value: 'maintenance_photo', label: 'Perimeter Maintenance Photo' },
  { value: 'other', label: 'Other Equipment Photo' },
];

const SAMPLE_FAULT_LOGS = [
  {
    label: 'Sample BMS Thermal + ΔV Log',
    assetId: 'bess-01',
    manufacturer: 'FieldFix Demo OEM',
    model: 'LFP-Rack-200kWh',
    logs: `[2026-12-15T14:42:10Z] BESS-01 BMS_MASTER: WARN Rack#3 max_cell_temp=54.2C (rate +2.1C/min)
[2026-12-15T14:42:18Z] BESS-01 BMS_SLAVE_03: CELL_DELTA_V=79mV (C04=3.241V, C11=3.320V)
[2026-12-15T14:42:25Z] BESS-01 HVAC_CTRL: FAN_RPM_ACTUAL=1190 (CMD=2400) — AIRFLOW_LOW_ADVISORY`,
    note: 'Observed rising enclosure intake exhaust heat and audible low-pitched blower rattle from outside perimeter fence.',
  },
  {
    label: 'Sample Solar Inverter E-402 / E-305 Log',
    assetId: 'inv-04',
    manufacturer: 'FieldFix Demo OEM',
    model: 'PV-Inv-1500kW',
    logs: `[2026-12-15T13:18:02Z] INV-04 MPPT_B: STRING_CURRENT_DROP 38% vs String_A (Irradiance 790 W/m2)
[2026-12-15T13:18:14Z] INV-04 FAULT_CODE=E-305 IGBT_HEATSINK_TEMP=86.4C DERATE_ACTIVE
[2026-12-15T13:18:22Z] INV-04 ADVISORY_CODE=E-402 DC_INSULATION_CHECK_REQUESTED`,
    note: 'Exterior inverter LCD shows E-305 and E-402; cooling shroud intake appears partially obstructed by windblown dust.',
  },
];

export const MultimodalFaultView: React.FC<MultimodalFaultViewProps> = ({
  assets,
  selectedAssetId,
  savedDiagnoses,
  isAuthenticated = false,
  savedEquipment = [],
  onSelectAsset,
  onSaveDiagnosis,
  onCreateWorkOrderFromDiagnosis,
  onBack,
}) => {
  const [activeTab, setActiveTab] = useState<MultimodalWorkbenchTab>('combined');

  // Combined Workbench state
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState<string>('image/jpeg');

  const [audioTranscript, setAudioTranscript] = useState('');
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [audioStatus, setAudioStatus] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const [rawLogs, setRawLogs] = useState('');
  const [techNotes, setTechNotes] = useState('');

  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<MultimodalDiagnosisResult | null>(null);
  const [savedFlag, setSavedFlag] = useState(false);
  const [woCreatedFlag, setWoCreatedFlag] = useState(false);

  // Phase 8 Image Intelligence state
  const [p8ImagePreview, setP8ImagePreview] = useState<string | null>(null);
  const [p8ImageBase64, setP8ImageBase64] = useState<string | null>(null);
  const [p8ImageMime, setP8ImageMime] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');
  const [p8ImageFileName, setP8ImageFileName] = useState<string>('equipment-photo.jpg');
  const [p8ImageCategory, setP8ImageCategory] = useState<Phase8ImageCategory>('inverter_display');
  const [p8ImageEquipmentId, setP8ImageEquipmentId] = useState<string>('');
  const [p8ImageContext, setP8ImageContext] = useState<string>('');
  const [p8ImageLoading, setP8ImageLoading] = useState(false);
  const [p8ImageError, setP8ImageError] = useState<string | null>(null);
  const [p8ImageResult, setP8ImageResult] = useState<Phase8ImageAnalysisResult | null>(null);
  const [p8ImageHistory, setP8ImageHistory] = useState<Phase8ImageAnalysisResult[]>([]);

  // Phase 8 Error Log Intelligence state
  const [p8LogText, setP8LogText] = useState<string>('');
  const [p8LogEquipmentId, setP8LogEquipmentId] = useState<string>('');
  const [p8LogManufacturer, setP8LogManufacturer] = useState<string>('');
  const [p8LogModel, setP8LogModel] = useState<string>('');
  const [p8LogIncludeAi, setP8LogIncludeAi] = useState<boolean>(true);
  const [p8LogLoading, setP8LogLoading] = useState(false);
  const [p8LogError, setP8LogError] = useState<string | null>(null);
  const [p8LogResult, setP8LogResult] = useState<Phase8ErrorLogAnalysisResult | null>(null);
  const [p8LogHistory, setP8LogHistory] = useState<Phase8ErrorLogAnalysisResult[]>([]);

  const asset = assets.find((a) => a.id === selectedAssetId) || assets[0];

  const loadPhase8History = useCallback(async () => {
    if (!isAuthenticated) {
      setP8ImageHistory([]);
      setP8LogHistory([]);
      return;
    }
    try {
      const data = await fetchMultimodalHistoryApi();
      setP8ImageHistory(data.imageAnalyses || []);
      setP8LogHistory(data.errorLogAnalyses || []);
    } catch {
      // Keep UI responsive
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadPhase8History();
  }, [loadPhase8History]);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5.5 * 1024 * 1024) {
      setErrorMsg('Image exceeds 5.5 MB limit.');
      return;
    }
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setImagePreview(dataUrl);
      setImageMime(file.type || 'image/jpeg');
      setImageBase64(dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl);
    };
    reader.readAsDataURL(file);
  };

  const transcribeBlob = async (blob: Blob, mime: string) => {
    setTranscribing(true);
    setAudioStatus('Transcribing audio with Gemini...');
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const s = String(reader.result || '');
          resolve(s.includes(',') ? s.split(',')[1] : s);
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });

      const authHeaders = await getAuthHeader();
      if (!authHeaders.Authorization) {
        setAudioStatus('Sign in with Google to transcribe audio with Gemini.');
        return;
      }

      const res = await fetch('/api/multimodal/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ audioBase64: base64, mimeType: mime }),
      });
      const data = await res.json();
      if (!res.ok) {
        const errText =
          typeof data.error === 'string'
            ? data.error
            : data.error?.message || 'Audio transcription failed.';
        setAudioStatus(errText);
      } else {
        setAudioTranscript((prev) =>
          prev.trim() ? `${prev.trim()}\n${data.transcript}` : data.transcript
        );
        setAudioStatus(`Transcribed via ${data.modelUsed}.`);
      }
    } catch (err) {
      setAudioStatus(err instanceof Error ? err.message : 'Audio upload error.');
    } finally {
      setTranscribing(false);
    }
  };

  const toggleRecording = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const mr = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        await transcribeBlob(blob, mimeType);
      };
      mediaRecorderRef.current = mr;
      mr.start();
      setRecording(true);
      setAudioStatus('Recording microphone... click Stop when finished.');
    } catch {
      setAudioStatus('Microphone permission denied or unavailable. Upload an audio clip instead.');
    }
  };

  const handleAudioFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      setAudioStatus('Audio clip exceeds 6 MB limit.');
      return;
    }
    await transcribeBlob(file, file.type || 'audio/mp3');
  };

  const runMultimodalAnalysis = async () => {
    setErrorMsg(null);
    setSavedFlag(false);
    setWoCreatedFlag(false);
    if (!imageBase64 && !audioTranscript.trim() && !rawLogs.trim() && !techNotes.trim()) {
      setErrorMsg('Add at least one input: a photo, audio observation, raw error log, or technician note.');
      return;
    }

    setAnalyzing(true);
    try {
      const authHeaders = await getAuthHeader();
      if (!authHeaders.Authorization) {
        setErrorMsg('Sign in with Google to run AI multimodal fault diagnosis.');
        return;
      }
      const res = await fetch('/api/multimodal/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          assetId: asset.id,
          assetName: asset.name,
          assetCategory: asset.category,
          imageBase64: imageBase64 || undefined,
          imageMime: imageBase64 ? imageMime : undefined,
          audioTranscript: audioTranscript.trim() || undefined,
          rawLogs: rawLogs.trim() || undefined,
          technicianNotes: techNotes.trim() || undefined,
          currentTelemetrySummary: `${asset.provenance.toUpperCase()} telemetry: ${asset.latest.voltageV}V, ${asset.latest.currentA}A, ${asset.latest.tempC}°C, ΔV=${asset.latest.cellDeltaMv}mV, Fan=${asset.latest.fanRpm}RPM`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const errText =
          typeof data.error === 'string'
            ? data.error
            : data.error?.message || 'Multimodal analysis failed.';
        setErrorMsg(errText);
      } else {
        const diag = data as MultimodalDiagnosisResult;
        setResult(diag);
        await onSaveDiagnosis(diag);
        setSavedFlag(true);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error calling diagnostic API.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleP8ImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setP8ImageError(null);
    const allowedMime: Record<string, 'image/jpeg' | 'image/png' | 'image/webp'> = {
      'image/jpeg': 'image/jpeg',
      'image/jpg': 'image/jpeg',
      'image/png': 'image/png',
      'image/webp': 'image/webp',
    };
    const resolvedMime = allowedMime[file.type.toLowerCase()];
    if (!resolvedMime) {
      setP8ImageError('Unsupported image format. Upload a JPEG, PNG, or WebP photograph.');
      return;
    }
    if (file.size > 5.5 * 1024 * 1024) {
      setP8ImageError('Image exceeds the 5.5 MB upload cap.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setP8ImagePreview(dataUrl);
      setP8ImageMime(resolvedMime);
      setP8ImageFileName(file.name);
      setP8ImageBase64(dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl);
    };
    reader.readAsDataURL(file);
  };

  const runP8ImageAnalysis = async () => {
    setP8ImageError(null);
    if (!isAuthenticated) {
      setP8ImageError('Sign in with Google to run persisted Phase 8 Image Intelligence.');
      return;
    }
    if (!p8ImageBase64) {
      setP8ImageError('Upload an equipment image before running visual inspection.');
      return;
    }
    setP8ImageLoading(true);
    try {
      const analysis = await analyzeEquipmentImageApi({
        imageBase64: p8ImageBase64,
        imageMime: p8ImageMime,
        fileName: p8ImageFileName,
        imageCategory: p8ImageCategory,
        equipmentId: p8ImageEquipmentId || undefined,
        technicianContext: p8ImageContext.trim() || undefined,
      });
      setP8ImageResult(analysis);
      setP8ImageHistory((prev) => [analysis, ...prev.filter((x) => x.analysisId !== analysis.analysisId)]);
    } catch (err) {
      setP8ImageError(err instanceof Error ? err.message : 'Image analysis failed.');
    } finally {
      setP8ImageLoading(false);
    }
  };

  const handleSelectLogEquipment = (equipmentId: string) => {
    setP8LogEquipmentId(equipmentId);
    const eq = savedEquipment.find((item) => item.equipmentId === equipmentId);
    if (eq) {
      setP8LogManufacturer(eq.manufacturer || '');
      setP8LogModel(eq.model || '');
    }
  };

  const runP8ErrorLogAnalysis = async () => {
    setP8LogError(null);
    if (!isAuthenticated) {
      setP8LogError('Sign in with Google to run persisted Phase 8 Error Log Intelligence.');
      return;
    }
    if (p8LogText.trim().length < 8) {
      setP8LogError('Paste at least 8 characters of inverter, BMS, or SCADA log lines.');
      return;
    }
    setP8LogLoading(true);
    try {
      const analysis = await analyzeErrorLogApi({
        rawLogs: p8LogText.trim(),
        equipmentId: p8LogEquipmentId || undefined,
        manufacturer: p8LogManufacturer.trim() || undefined,
        model: p8LogModel.trim() || undefined,
        includeAiSynthesis: p8LogIncludeAi,
      });
      setP8LogResult(analysis);
      setP8LogHistory((prev) => [analysis, ...prev.filter((x) => x.analysisId !== analysis.analysisId)]);
    } catch (err) {
      setP8LogError(err instanceof Error ? err.message : 'Error log analysis failed.');
    } finally {
      setP8LogLoading(false);
    }
  };

  return (
    <div className="space-y-6 overflow-x-hidden">
      <PageHeader
        onBack={onBack}
        eyebrow="Module 03 · Multimodal Fault Intelligence"
        title="Evidence-Based Visual, Acoustic & Log Diagnostics"
        description="Combine exterior photographs, audio clips, and structured inverter/BMS error logs. Strictly separates directly observable facts from possible explanations, missing data, and OEM documentation scope."
        actions={
          <select
            value={asset.id}
            onChange={(e) => onSelectAsset(e.target.value)}
            className="min-h-[42px] rounded-xl bg-[#181412] border border-[#5E503F]/70 px-3.5 py-2 text-xs font-mono-tabular text-[#F2F4F3] shrink-0 focus:outline-none focus:border-[#A9927D]"
          >
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.assetCode} — {a.name}
              </option>
            ))}
          </select>
        }
      />

      {/* Mode Switcher */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0 sm:flex-wrap">
        {[
          { id: 'combined' as const, label: 'Combined Multimodal Workbench' },
          { id: 'image' as const, label: 'Image Intelligence (Phase 8)' },
          { id: 'log' as const, label: 'Error Log Intelligence (Phase 8)' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`ff-press min-h-[42px] rounded-xl px-3.5 py-2 text-xs font-display font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === tab.id
                ? 'bg-[#49111C] text-[#F2F4F3] border-[#7A2334]'
                : 'bg-[#12100E] text-[#A9927D] border-[#5E503F]/60 hover:border-[#A9927D] hover:text-[#F2F4F3]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Safety Boundary Banner */}
      <div className="rounded-2xl p-4 bg-[#49111C]/40 border border-[#C84B59]/50 flex items-start gap-3 text-xs text-[#F2F4F3]">
        <ShieldAlert className="w-5 h-5 text-[#E07A86] shrink-0 mt-0.5" />
        <div className="min-w-0">
          <p className="font-display font-semibold text-sm text-[#F2F4F3]">Safe Non-Hazardous Assessment Policy</p>
          <p className="mt-0.5 text-[#A9927D] leading-relaxed">
            Capture visual or acoustic evidence strictly from outside designated perimeter boundaries. FieldFix AI does not output physical electrical repair procedures or battery disassembly instructions; hazardous findings always trigger escalation to qualified, authorized personnel.
          </p>
        </div>
      </div>

      {/* TAB 1: COMBINED MULTIMODAL WORKBENCH */}
      {activeTab === 'combined' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 space-y-5 min-w-0">
            <div className="ff-panel rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-[#F2F4F3] flex items-center gap-2">
                  <Camera className="w-4 h-4 text-[#A9927D]" />
                  1. Equipment Photograph
                </h2>
                {imagePreview && (
                  <button
                    type="button"
                    onClick={() => {
                      setImagePreview(null);
                      setImageBase64(null);
                    }}
                    className="text-xs text-[#A9927D] hover:text-[#E07A86] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                )}
              </div>

              {imagePreview ? (
                <img
                  src={imagePreview}
                  alt="Uploaded equipment diagnostic photo"
                  className="w-full max-h-52 object-cover rounded-xl border border-[#5E503F]/60"
                />
              ) : (
                <label className="block rounded-xl border border-dashed border-[#5E503F]/60 bg-[#0A0908]/70 p-6 text-center cursor-pointer hover:border-[#A9927D] transition-colors">
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleImageUpload}
                    className="hidden"
                  />
                  <span className="text-xs text-[#F2F4F3] font-medium block">
                    Upload or capture equipment photo (JPG / PNG / WebP)
                  </span>
                  <span className="text-[11px] text-[#8A7A68] mt-1 block">
                    Raw images are analyzed transiently server-side and never stored as blobs in Firestore
                  </span>
                </label>
              )}
            </div>

            <div className="ff-panel rounded-2xl p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold text-[#F2F4F3] flex items-center gap-2">
                <Mic className="w-4 h-4 text-[#A9927D]" />
                2. Audio Recording / Acoustic Clip
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={toggleRecording}
                  disabled={transcribing}
                  className={`ff-press min-h-[44px] rounded-xl px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    recording
                      ? 'bg-[#C84B59] text-[#F2F4F3]'
                      : 'bg-[#181412] text-[#F2F4F3] border border-[#5E503F]/60 hover:border-[#A9927D]'
                  }`}
                >
                  {recording ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5 text-[#A9927D]" />}
                  {recording ? 'Stop & Transcribe' : 'Record Voice / Equipment Sound'}
                </button>

                <label className="ff-press min-h-[44px] inline-flex items-center rounded-xl px-3.5 py-2 bg-[#0A0908] border border-[#5E503F]/60 text-xs text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3] cursor-pointer">
                  <input
                    type="file"
                    accept="audio/*"
                    onChange={handleAudioFileUpload}
                    className="hidden"
                  />
                  Upload Audio Clip
                </label>
              </div>
              {audioStatus && <p className="font-mono-tabular text-[11px] text-[#A9927D]">{audioStatus}</p>}
              <textarea
                rows={2}
                value={audioTranscript}
                onChange={(e) => setAudioTranscript(e.target.value)}
                placeholder="Transcribed speech & audible equipment sounds appear here (or type acoustic observation)..."
                className="w-full rounded-xl bg-[#0A0908] border border-[#5E503F]/60 p-3 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
              />
            </div>

            <div className="ff-panel rounded-2xl p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold text-[#F2F4F3] flex items-center gap-2">
                <FileCode2 className="w-4 h-4 text-[#A9927D]" />
                3. Raw Error Logs &amp; Field Notes
              </h2>

              <div className="flex flex-wrap gap-1.5">
                {SAMPLE_FAULT_LOGS.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => {
                      onSelectAsset(sample.assetId);
                      setRawLogs(sample.logs);
                      setTechNotes(sample.note);
                    }}
                    className="rounded-xl px-2.5 py-1.5 bg-[#0A0908] border border-[#5E503F]/60 text-[11px] text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3] cursor-pointer"
                  >
                    Load: {sample.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={4}
                value={rawLogs}
                onChange={(e) => setRawLogs(e.target.value)}
                placeholder="Paste raw inverter fault codes, BMS logs, or Modbus event lines..."
                className="w-full rounded-xl bg-[#0A0908] border border-[#5E503F]/60 p-3 font-mono-tabular text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
              />

              <textarea
                rows={2}
                value={techNotes}
                onChange={(e) => setTechNotes(e.target.value)}
                placeholder="Technician written observations (weather, visual perimeter state, alarm indicators)..."
                className="w-full rounded-xl bg-[#0A0908] border border-[#5E503F]/60 p-3 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
              />

              {errorMsg && (
                <p className="rounded-xl p-2.5 bg-[#49111C]/45 border border-[#C84B59]/55 text-xs text-[#E07A86]">
                  {errorMsg}
                </p>
              )}

              <button
                type="button"
                disabled={analyzing}
                onClick={runMultimodalAnalysis}
                className="ff-btn-primary w-full min-h-[44px] px-5 py-3 text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                {analyzing ? 'Analyzing Multimodal Evidence with Gemini...' : 'Run Multimodal Fault Analysis'}
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-5 min-w-0">
            {!result ? (
              <div className="ff-panel rounded-2xl p-8 text-center space-y-3">
                <p className="font-mono-tabular text-xs uppercase tracking-widest text-[#A9927D]">
                  Awaiting Diagnostic Evidence
                </p>
                <h3 className="font-display text-lg font-semibold text-[#F2F4F3]">
                  Submit Photo, Audio, or Fault Logs to Generate Grounded Insights
                </h3>
                <p className="text-xs text-[#A9927D] max-w-md mx-auto leading-relaxed">
                  Every assessment strictly separates directly observable evidence, possible explanations, missing information, evidence sources, safe non-hazardous next actions, and indexed knowledge-base references.
                </p>
              </div>
            ) : (
              <div className="ff-panel rounded-2xl p-6 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#5E503F]/45">
                  <div className="min-w-0">
                    <p className="font-mono-tabular text-[11px] uppercase text-[#A9927D]">
                      Diagnostic Record · {result.assetName} · {result.modelUsed}
                    </p>
                    <p className="mt-1 font-mono-tabular text-xs text-[#8A7A68]">
                      Inputs: {result.inputModalities.join(' · ')}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {savedFlag && (
                      <span className="font-mono-tabular text-[11px] text-[#6B9E78] self-center">
                        Saved to history
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={woCreatedFlag}
                      onClick={async () => {
                        await onCreateWorkOrderFromDiagnosis(result);
                        setWoCreatedFlag(true);
                      }}
                      className="ff-btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      {woCreatedFlag ? 'Work Order Created in Maintenance' : 'Create Escalation Work Order'}
                    </button>
                  </div>
                </div>

                {result.safetyEscalationRequired && (
                  <div className="rounded-xl p-4 bg-[#49111C]/45 border border-[#C84B59]/55 flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-[#E07A86] shrink-0 mt-0.5" />
                    <div className="text-xs text-[#F2F4F3]">
                      <p className="font-display font-semibold text-[#E07A86]">Safety Escalation Required</p>
                      <p className="mt-0.5 text-[#F2F4F3]/90 leading-relaxed">{result.safetyNotice}</p>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55">
                    <h3 className="font-mono-tabular text-[11px] uppercase text-[#A9927D] font-semibold">
                      1. Directly Observable Evidence
                    </h3>
                    <ul className="mt-2.5 space-y-1.5 text-xs text-[#F2F4F3] list-disc pl-4">
                      {result.observableEvidence.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55">
                    <h3 className="font-mono-tabular text-[11px] uppercase text-[#C68B45] font-semibold">
                      2. Possible Explanations (Non-Definitive)
                    </h3>
                    <ul className="mt-2.5 space-y-1.5 text-xs text-[#A9927D] list-disc pl-4">
                      {result.possibleExplanations.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55">
                    <h3 className="font-mono-tabular text-[11px] uppercase text-[#F2F4F3] font-semibold">
                      3. Missing Information
                    </h3>
                    <ul className="mt-2.5 space-y-1.5 text-xs text-[#A9927D] list-disc pl-4">
                      {result.missingInformation.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55">
                    <h3 className="font-mono-tabular text-[11px] uppercase text-[#A9927D] font-semibold">
                      4. Evidence Sources
                    </h3>
                    <ul className="mt-2.5 space-y-1.5 text-xs text-[#A9927D] list-disc pl-4">
                      {result.evidenceSources.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="rounded-xl p-4 bg-[#49111C]/25 border border-[#7A2334]">
                  <h3 className="font-mono-tabular text-[11px] uppercase text-[#F2F4F3] font-semibold">
                    5. Recommended Safe Next Actions
                  </h3>
                  <ul className="mt-2.5 space-y-1.5 text-xs text-[#F2F4F3]/90 list-disc pl-4">
                    {result.safeNextActions.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-2">
                  <h3 className="font-mono-tabular text-[11px] uppercase text-[#A9927D] font-semibold">
                    6. Relevant Knowledge-Base References ({result.kbReferences.length})
                  </h3>
                  {result.kbReferences.length === 0 ? (
                    <p className="text-xs text-[#8A7A68]">No matching knowledge-base entries found.</p>
                  ) : (
                    result.kbReferences.map((ref, idx) => (
                      <div key={idx} className="rounded-xl p-3 bg-[#0A0908] border border-[#5E503F]/55 text-xs">
                        <p className="font-mono-tabular text-[11px] text-[#A9927D]">
                          {ref.docTitle} · {ref.section} ({ref.sourceType === 'sample_demo' ? 'SAMPLE DEMO' : 'UPLOADED'})
                        </p>
                        {ref.excerpt && <p className="mt-1 text-[#F2F4F3]/85">{ref.excerpt}</p>}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {savedDiagnoses.length > 0 && (
              <div className="ff-panel rounded-2xl p-5 space-y-3">
                <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">
                  Saved Diagnostic History ({savedDiagnoses.length})
                </h3>
                <div className="divide-y divide-[#5E503F]/40">
                  {savedDiagnoses.slice(0, 6).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setResult(d)}
                      className="w-full py-2.5 text-left flex items-center justify-between gap-3 hover:text-[#A9927D] transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#F2F4F3] truncate">
                          {d.assetName} — {d.observableEvidence[0] || 'Evidence record'}
                        </p>
                        <p className="font-mono-tabular text-[11px] text-[#8A7A68]">
                          {d.inputModalities.join(', ')} · {new Date(d.createdAt).toLocaleTimeString()}
                        </p>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-[#A9927D] shrink-0">View</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PHASE 8 IMAGE INTELLIGENCE */}
      {activeTab === 'image' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 space-y-5 min-w-0">
            {!isAuthenticated && (
              <div className="rounded-xl p-3.5 bg-[#C68B45]/12 border border-[#C68B45]/45 text-xs text-[#F2F4F3] flex items-start gap-2.5">
                <Info className="w-4 h-4 text-[#C68B45] shrink-0 mt-0.5" />
                <span>
                  Sign in with Google in the top bar to authenticate `/api/multimodal/analyze-image` and persist visual analysis metadata to Firestore.
                </span>
              </div>
            )}

            <div className="ff-panel rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-[#F2F4F3] flex items-center gap-2">
                  <Camera className="w-4 h-4 text-[#A9927D]" />
                  Authorized Equipment Image Inspection
                </h2>
                {p8ImagePreview && (
                  <button
                    type="button"
                    onClick={() => {
                      setP8ImagePreview(null);
                      setP8ImageBase64(null);
                    }}
                    className="text-xs text-[#A9927D] hover:text-[#E07A86] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                )}
              </div>

              {p8ImagePreview ? (
                <img
                  src={p8ImagePreview}
                  alt="Equipment photo for Phase 8 visual inspection"
                  className="w-full max-h-56 object-cover rounded-xl border border-[#5E503F]/60"
                />
              ) : (
                <label className="block rounded-xl border border-dashed border-[#5E503F]/60 bg-[#0A0908]/70 p-6 text-center cursor-pointer hover:border-[#A9927D] transition-colors">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture="environment"
                    onChange={handleP8ImageUpload}
                    className="hidden"
                  />
                  <span className="text-xs text-[#F2F4F3] font-medium block">
                    Upload JPEG, PNG, or WebP photograph (max 5.5 MB)
                  </span>
                  <span className="text-[11px] text-[#8A7A68] mt-1 block">
                    Magic-byte verified server-side · Only SHA-256 metadata &amp; findings stored in Firestore
                  </span>
                </label>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Image Category</span>
                  <select
                    value={p8ImageCategory}
                    onChange={(e) => setP8ImageCategory(e.target.value as Phase8ImageCategory)}
                    className="mt-1 w-full min-h-[42px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3]"
                  >
                    {IMAGE_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Linked Firestore Equipment</span>
                  <select
                    value={p8ImageEquipmentId}
                    onChange={(e) => setP8ImageEquipmentId(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3]"
                  >
                    <option value="">None / Unlinked</option>
                    {savedEquipment.map((eq) => (
                      <option key={eq.equipmentId} value={eq.equipmentId}>
                        {eq.assetCode} — {eq.equipmentName}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block">
                <span className="font-mono-tabular text-[11px] text-[#A9927D]">Technician Field Context (Optional)</span>
                <textarea
                  rows={2}
                  value={p8ImageContext}
                  onChange={(e) => setP8ImageContext(e.target.value)}
                  placeholder="Describe capture distance, ambient lighting, or what indicator prompted inspection..."
                  className="mt-1 w-full rounded-xl bg-[#0A0908] border border-[#5E503F]/60 p-3 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68]"
                />
              </label>

              {p8ImageError && (
                <p className="rounded-xl p-2.5 bg-[#49111C]/45 border border-[#C84B59]/55 text-xs text-[#E07A86]">
                  {p8ImageError}
                </p>
              )}

              <button
                type="button"
                disabled={p8ImageLoading || !isAuthenticated}
                onClick={runP8ImageAnalysis}
                className="ff-btn-primary w-full min-h-[44px] px-5 py-3 text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                {p8ImageLoading ? 'Analyzing Image with Gemini Vision...' : 'Run Phase 8 Image Analysis'}
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-5 min-w-0">
            {!p8ImageResult ? (
              <div className="ff-panel rounded-2xl p-8 text-center space-y-2.5">
                <p className="font-mono-tabular text-xs uppercase tracking-widest text-[#A9927D]">
                  Visual Evidence Pipeline Ready
                </p>
                <h3 className="font-display text-lg font-semibold text-[#F2F4F3]">
                  Inspect Inverter Screens, BMS Displays &amp; Solar Array Exterior Photos
                </h3>
                <p className="text-xs text-[#A9927D] max-w-md mx-auto leading-relaxed">
                  Reports assess image quality adequacy (ADEQUATE / LOW_CLARITY / UNREADABLE), separate directly visible features from possible abnormalities, extract readable display text honestly, and enforce non-hazardous perimeter recommendations.
                </p>
              </div>
            ) : (
              <div className="ff-panel rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#5E503F]/45">
                  <div className="min-w-0">
                    <p className="font-mono-tabular text-[11px] uppercase text-[#A9927D]">
                      {p8ImageResult.analysisId} · {p8ImageResult.imageCategory}
                    </p>
                    <p className="mt-1 font-mono-tabular text-xs text-[#8A7A68] break-all">
                      {p8ImageResult.imageReference.fileName} ({Math.round(p8ImageResult.imageReference.sizeBytes / 1024)} KB) · SHA-256: {p8ImageResult.imageReference.sha256.slice(0, 16)}…
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <StatusBadge
                      label={`QUALITY: ${p8ImageResult.imageQualityAdequacy}`}
                      tone={
                        p8ImageResult.imageQualityAdequacy === 'ADEQUATE'
                          ? 'nominal'
                          : p8ImageResult.imageQualityAdequacy === 'LOW_CLARITY'
                            ? 'warning'
                            : 'critical'
                      }
                      compact
                    />
                    <span className="rounded-xl px-2.5 py-1 font-mono-tabular text-[11px] border border-[#5E503F]/60 bg-[#0A0908] text-[#A9927D]">
                      {p8ImageResult.aiSynthesisStatus} · {p8ImageResult.geminiModelUsed}
                    </span>
                  </div>
                </div>

                {p8ImageResult.aiErrorNotice && (
                  <div className="rounded-xl p-3 bg-[#C68B45]/12 border border-[#C68B45]/45 text-xs text-[#F2F4F3]">
                    {p8ImageResult.aiErrorNotice}
                  </div>
                )}

                {p8ImageResult.escalationRequirement.required && (
                  <div className="rounded-xl p-4 bg-[#49111C]/45 border border-[#C84B59]/55 flex items-start gap-3 text-xs">
                    <AlertTriangle className="w-5 h-5 text-[#E07A86] shrink-0 mt-0.5" />
                    <div>
                      <p className="font-display font-semibold text-[#E07A86]">
                        Escalation Required ({p8ImageResult.escalationRequirement.qualificationRequired})
                      </p>
                      <p className="mt-1 text-[#F2F4F3]/90">{p8ImageResult.escalationRequirement.reason}</p>
                    </div>
                  </div>
                )}

                {p8ImageResult.relevantEquipmentContext.equipmentName && (
                  <div className="rounded-xl p-3 bg-[#0A0908] border border-[#5E503F]/55 text-xs font-mono-tabular text-[#A9927D]">
                    Linked Asset: <span className="text-[#F2F4F3]">{p8ImageResult.relevantEquipmentContext.equipmentName}</span> ({p8ImageResult.relevantEquipmentContext.manufacturer} {p8ImageResult.relevantEquipmentContext.model} · Status: {p8ImageResult.relevantEquipmentContext.operationalStatus})
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55">
                    <h4 className="font-mono-tabular text-[11px] uppercase text-[#A9927D] font-semibold">
                      Observed Visible Features (Facts)
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#F2F4F3] list-disc pl-4">
                      {p8ImageResult.observedVisibleFeatures.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55">
                    <h4 className="font-mono-tabular text-[11px] uppercase text-[#C68B45] font-semibold">
                      Possible Abnormalities (Non-Definitive)
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#A9927D] list-disc pl-4">
                      {p8ImageResult.possibleAbnormalities.length === 0 ? (
                        <li>No visible abnormalities inferred.</li>
                      ) : (
                        p8ImageResult.possibleAbnormalities.map((item, i) => <li key={i}>{item}</li>)
                      )}
                    </ul>
                  </div>

                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55">
                    <h4 className="font-mono-tabular text-[11px] uppercase text-[#6B9E78] font-semibold">
                      Readable Text / Display Error Codes
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#F2F4F3] list-disc pl-4">
                      {p8ImageResult.readableTextOrErrorCodes.length === 0 ? (
                        <li className="text-[#8A7A68]">No text or error codes clearly legible.</li>
                      ) : (
                        p8ImageResult.readableTextOrErrorCodes.map((item, i) => <li key={i}>{item}</li>)
                      )}
                    </ul>
                  </div>

                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55">
                    <h4 className="font-mono-tabular text-[11px] uppercase text-[#E07A86] font-semibold">
                      Evidence Limitations
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#A9927D] list-disc pl-4">
                      {p8ImageResult.evidenceLimitations.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="rounded-xl p-4 bg-[#49111C]/25 border border-[#7A2334]">
                  <h4 className="font-mono-tabular text-[11px] uppercase text-[#F2F4F3] font-semibold">
                    Recommended Safe Next Assessment
                  </h4>
                  <ul className="mt-2 space-y-1.5 text-xs text-[#F2F4F3]/90 list-disc pl-4">
                    {p8ImageResult.recommendedNextAssessment.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {p8ImageHistory.length > 0 && (
              <div className="ff-panel rounded-2xl p-5 space-y-3">
                <h3 className="font-display text-sm font-semibold text-[#F2F4F3] flex items-center gap-2">
                  <History className="w-4 h-4 text-[#A9927D]" />
                  Persisted Image Analysis History ({p8ImageHistory.length})
                </h3>
                <div className="divide-y divide-[#5E503F]/40">
                  {p8ImageHistory.slice(0, 8).map((item) => (
                    <button
                      key={item.analysisId}
                      type="button"
                      onClick={() => setP8ImageResult(item)}
                      className="w-full py-2.5 text-left flex items-center justify-between gap-3 hover:text-[#A9927D] transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#F2F4F3] truncate">
                          {item.imageReference.fileName} · {item.imageCategory}
                        </p>
                        <p className="font-mono-tabular text-[11px] text-[#8A7A68]">
                          Quality: {item.imageQualityAdequacy} · {new Date(item.timestamp).toLocaleString()}
                        </p>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-[#A9927D] shrink-0">Inspect</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: PHASE 8 ERROR LOG INTELLIGENCE */}
      {activeTab === 'log' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 space-y-5 min-w-0">
            {!isAuthenticated && (
              <div className="rounded-xl p-3.5 bg-[#C68B45]/12 border border-[#C68B45]/45 text-xs text-[#F2F4F3] flex items-start gap-2.5">
                <Info className="w-4 h-4 text-[#C68B45] shrink-0 mt-0.5" />
                <span>
                  Sign in with Google in the top bar to authenticate `/api/multimodal/analyze-error-log` and store log reports in Firestore.
                </span>
              </div>
            )}

            <div className="ff-panel rounded-2xl p-5 space-y-4">
              <h2 className="font-display text-sm font-semibold text-[#F2F4F3] flex items-center gap-2">
                <FileCode2 className="w-4 h-4 text-[#A9927D]" />
                Structured Inverter / BMS Error Log Parser
              </h2>

              <div className="flex flex-wrap gap-1.5">
                {SAMPLE_FAULT_LOGS.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => {
                      setP8LogText(sample.logs);
                      setP8LogManufacturer(sample.manufacturer);
                      setP8LogModel(sample.model);
                    }}
                    className="rounded-xl px-2.5 py-1.5 bg-[#0A0908] border border-[#5E503F]/60 text-[11px] text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3] cursor-pointer"
                  >
                    Load: {sample.label}
                  </button>
                ))}
              </div>

              <label className="block">
                <span className="font-mono-tabular text-[11px] text-[#A9927D]">Linked Firestore Equipment (Optional)</span>
                <select
                  value={p8LogEquipmentId}
                  onChange={(e) => handleSelectLogEquipment(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3]"
                >
                  <option value="">None / Specify Manufacturer &amp; Model manually</option>
                  {savedEquipment.map((eq) => (
                    <option key={eq.equipmentId} value={eq.equipmentId}>
                      {eq.assetCode} — {eq.equipmentName} ({eq.manufacturer} {eq.model})
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Manufacturer Scope</span>
                  <input
                    type="text"
                    value={p8LogManufacturer}
                    onChange={(e) => setP8LogManufacturer(e.target.value)}
                    placeholder="e.g. FieldFix Demo OEM"
                    className="mt-1 w-full min-h-[42px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68]"
                  />
                </label>

                <label className="block">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Equipment Model</span>
                  <input
                    type="text"
                    value={p8LogModel}
                    onChange={(e) => setP8LogModel(e.target.value)}
                    placeholder="e.g. PV-Inv-1500kW"
                    className="mt-1 w-full min-h-[42px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68]"
                  />
                </label>
              </div>

              <label className="block">
                <span className="font-mono-tabular text-[11px] text-[#A9927D]">Raw Error / BMS / SCADA Log Lines</span>
                <textarea
                  rows={6}
                  value={p8LogText}
                  onChange={(e) => setP8LogText(e.target.value)}
                  placeholder="Paste timestamped or raw fault codes, voltage/temperature readings, and BMS warnings..."
                  className="mt-1 w-full rounded-xl bg-[#0A0908] border border-[#5E503F]/60 p-3 font-mono-tabular text-xs text-[#F2F4F3] placeholder:text-[#8A7A68]"
                />
              </label>

              <label className="flex items-center gap-2 text-xs text-[#A9927D] cursor-pointer">
                <input
                  type="checkbox"
                  checked={p8LogIncludeAi}
                  onChange={(e) => setP8LogIncludeAi(e.target.checked)}
                  className="accent-[#A9927D]"
                />
                <span>Include Gemini synthesis over deterministic log parser + OEM-scoped RAG lookup</span>
              </label>

              {p8LogError && (
                <p className="rounded-xl p-2.5 bg-[#49111C]/45 border border-[#C84B59]/55 text-xs text-[#E07A86]">
                  {p8LogError}
                </p>
              )}

              <button
                type="button"
                disabled={p8LogLoading || !isAuthenticated}
                onClick={runP8ErrorLogAnalysis}
                className="ff-btn-primary w-full min-h-[44px] px-5 py-3 text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                {p8LogLoading ? 'Parsing Log & Searching OEM Manuals...' : 'Analyze Error Log'}
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-5 min-w-0">
            {!p8LogResult ? (
              <div className="ff-panel rounded-2xl p-8 text-center space-y-2.5">
                <p className="font-mono-tabular text-xs uppercase tracking-widest text-[#A9927D]">
                  Deterministic Log Parser + OEM RAG Cross-Check
                </p>
                <h3 className="font-display text-lg font-semibold text-[#F2F4F3]">
                  Extract Error Codes, Timeline Sequence &amp; Model-Scoped Manual Meanings
                </h3>
                <p className="text-xs text-[#A9927D] max-w-md mx-auto leading-relaxed">
                  Never guesses error code definitions across different manufacturers. Flags missing timestamps, missing equipment models, and unverified codes explicitly.
                </p>
              </div>
            ) : (
              <div className="ff-panel rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#5E503F]/45">
                  <div className="min-w-0">
                    <p className="font-mono-tabular text-[11px] uppercase text-[#A9927D]">
                      {p8LogResult.analysisId} · Scope: {p8LogResult.manufacturer} / {p8LogResult.model}
                    </p>
                    <p className="mt-1 font-mono-tabular text-xs text-[#8A7A68]">
                      Lines: {p8LogResult.parsedLogSummary.totalLines} · Timestamps: {p8LogResult.parsedLogSummary.timestampsCount ?? p8LogResult.parsedLogSummary.timestamps?.length ?? 0} · Synthesis: {p8LogResult.aiSynthesisStatus} ({p8LogResult.geminiModelUsed})
                    </p>
                  </div>
                  {p8LogResult.escalationRequirement.required && (
                    <StatusBadge label="ESCALATION REQUIRED" tone="critical" compact />
                  )}
                </div>

                {p8LogResult.aiErrorNotice && (
                  <div className="rounded-xl p-3 bg-[#C68B45]/12 border border-[#C68B45]/45 text-xs text-[#F2F4F3]">
                    {p8LogResult.aiErrorNotice}
                  </div>
                )}

                {p8LogResult.escalationRequirement.required && (
                  <div className="rounded-xl p-3.5 bg-[#49111C]/45 border border-[#C84B59]/55 flex items-start gap-2.5 text-xs text-[#F2F4F3]">
                    <AlertTriangle className="w-4 h-4 text-[#E07A86] shrink-0 mt-0.5" />
                    <span>{p8LogResult.escalationRequirement.reason}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55 space-y-2">
                    <h4 className="font-mono-tabular text-[11px] uppercase text-[#A9927D] font-semibold">
                      Parsed Measurements &amp; Identifiers
                    </h4>
                    <p className="text-xs text-[#A9927D]">
                      IDs: {p8LogResult.parsedLogSummary.equipmentIdentifiers.join(', ') || 'None detected'}
                    </p>
                    <p className="text-xs text-[#A9927D]">
                      Categories: {p8LogResult.parsedLogSummary.warningCategories.join(', ') || 'None'}
                    </p>
                    {p8LogResult.parsedLogSummary.availableMeasurements && p8LogResult.parsedLogSummary.availableMeasurements.length > 0 && (
                      <ul className="space-y-1 text-xs font-mono-tabular text-[#F2F4F3] pt-1">
                        {p8LogResult.parsedLogSummary.availableMeasurements.slice(0, 6).map((m, idx) => (
                          <li key={idx}>
                            L{m.lineNumber}: {m.metric} = {m.value}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55 space-y-2">
                    <h4 className="font-mono-tabular text-[11px] uppercase text-[#E07A86] font-semibold">
                      Missing Log Fields &amp; Repeated Warnings
                    </h4>
                    {(p8LogResult.parsedLogSummary.missingFields || []).length > 0 ? (
                      <ul className="space-y-1 text-xs text-[#C68B45] list-disc pl-4">
                        {(p8LogResult.parsedLogSummary.missingFields || []).map((f, i) => (
                          <li key={i}>{f}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-[#6B9E78] inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Core log metadata present
                      </p>
                    )}
                    {(p8LogResult.parsedLogSummary.repeatedWarnings || []).length > 0 && (
                      <div className="pt-2 border-t border-[#5E503F]/45">
                        <p className="font-mono-tabular text-[10px] uppercase text-[#8A7A68] mb-1">Repeated Patterns</p>
                        {(p8LogResult.parsedLogSummary.repeatedWarnings || []).map((r, i) => (
                          <p key={i} className="text-xs text-[#A9927D] truncate">
                            ({r.count}×) {r.pattern}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <h4 className="font-mono-tabular text-[11px] uppercase text-[#A9927D] font-semibold">
                    Identified Error Codes ({p8LogResult.identifiedErrorCodes.length})
                  </h4>
                  {p8LogResult.identifiedErrorCodes.length === 0 ? (
                    <p className="text-xs text-[#8A7A68]">No explicit fault/error codes parsed from the submitted log lines.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {p8LogResult.identifiedErrorCodes.map((ec, i) => (
                        <div key={i} className="rounded-xl p-3.5 bg-[#0A0908] border border-[#5E503F]/55 space-y-1.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono-tabular font-semibold text-[#A9927D]">
                              {ec.code} ({ec.occurrences}×)
                            </span>
                            <span className="font-mono-tabular text-[11px] text-[#8A7A68]">
                              Scope: {ec.manufacturerScope}
                            </span>
                          </div>
                          <p className="text-[#F2F4F3]">{ec.documentedMeaning}</p>
                          {ec.sourceCitation && (
                            <p className="font-mono-tabular text-[11px] text-[#6B9E78]">Citation: {ec.sourceCitation}</p>
                          )}
                          <p className="text-[11px] text-[#C68B45]">{ec.scopeWarning}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55">
                    <h4 className="font-mono-tabular text-[11px] uppercase text-[#A9927D] font-semibold">
                      Supporting Evidence
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#F2F4F3] list-disc pl-4">
                      {p8LogResult.supportingEvidence.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55">
                    <h4 className="font-mono-tabular text-[11px] uppercase text-[#C68B45] font-semibold">
                      Possible Explanations
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#A9927D] list-disc pl-4">
                      {p8LogResult.possibleExplanations.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55">
                    <h4 className="font-mono-tabular text-[11px] uppercase text-[#E07A86] font-semibold">
                      Missing Information
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#A9927D] list-disc pl-4">
                      {p8LogResult.missingInformation.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/55">
                    <h4 className="font-mono-tabular text-[11px] uppercase text-[#F2F4F3] font-semibold">
                      Diagnostic Limitations
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#A9927D] list-disc pl-4">
                      {p8LogResult.diagnosticLimitations.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                {p8LogResult.relevantTechnicalReferences.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="font-mono-tabular text-[11px] uppercase text-[#A9927D] font-semibold">
                      OEM-Scoped Technical References ({p8LogResult.relevantTechnicalReferences.length})
                    </h4>
                    {p8LogResult.relevantTechnicalReferences.map((ref, i) => (
                      <div key={i} className="rounded-xl p-3 bg-[#0A0908] border border-[#5E503F]/55 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[11px]">
                          <span className="text-[#A9927D]">
                            {ref.title} · p.{ref.pageNumber} · {ref.sectionHeading}
                          </span>
                          <span className="text-[#8A7A68]">
                            {ref.manufacturer} {ref.equipmentModel} ({ref.sourceType === 'sample_demo' ? 'SAMPLE DEMO' : 'UPLOADED'})
                          </span>
                        </div>
                        <p className="text-[#F2F4F3]/85">{ref.excerpt}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {p8LogHistory.length > 0 && (
              <div className="ff-panel rounded-2xl p-5 space-y-3">
                <h3 className="font-display text-sm font-semibold text-[#F2F4F3] flex items-center gap-2">
                  <History className="w-4 h-4 text-[#A9927D]" />
                  Persisted Error Log History ({p8LogHistory.length})
                </h3>
                <div className="divide-y divide-[#5E503F]/40">
                  {p8LogHistory.slice(0, 8).map((item) => (
                    <button
                      key={item.analysisId}
                      type="button"
                      onClick={() => setP8LogResult(item)}
                      className="w-full py-2.5 text-left flex items-center justify-between gap-3 hover:text-[#A9927D] transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#F2F4F3] truncate">
                          {item.manufacturer} / {item.model} · {item.identifiedErrorCodes.map((c) => c.code).join(', ') || 'Log Event'}
                        </p>
                        <p className="font-mono-tabular text-[11px] text-[#8A7A68]">
                          {item.parsedLogSummary.totalLines} lines · {new Date(item.timestamp).toLocaleString()}
                        </p>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-[#A9927D] shrink-0">Inspect</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
