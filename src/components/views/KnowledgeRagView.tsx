import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Eye,
  FileText,
  History,
  Info,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import {
  KnowledgeDocItem,
  Phase2EquipmentType,
  Phase8DocumentType,
  Phase8KnowledgeDocument,
  Phase8KnowledgeQueryResult,
  RagQueryResult,
  SavedEquipmentRecord,
} from '../../types/fieldfix';
import {
  fetchKnowledgeDocumentDetailApi,
  fetchKnowledgeDocumentsApi,
  fetchKnowledgeQueriesApi,
  queryKnowledgeEngineApi,
  reindexKnowledgeDocumentApi,
  uploadKnowledgeDocumentApi,
} from '../../lib/apiClient';
import { getAuthHeader } from '../../lib/firebase';
import { PageHeader } from '../ui/PageHeader';
import { StatusBadge } from '../ui/StatusBadge';

interface KnowledgeRagViewProps {
  isAuthenticated?: boolean;
  savedEquipment?: SavedEquipmentRecord[];
  onDocumentIndexed?: (doc: KnowledgeDocItem) => Promise<void>;
  onBack?: () => void;
}

const SAMPLE_QUESTIONS = [
  'What are the illustrative BMS rack thermal alert limits and safe escalation steps?',
  'What does sample inverter fault code E-402 indicate?',
  'What is the reset procedure for UnknownBrand X-9000 fault F-999?',
  'What torque specification is required for turbine blade bolts on a 5 MW wind generator?',
];

export const KnowledgeRagView: React.FC<KnowledgeRagViewProps> = ({
  isAuthenticated = false,
  savedEquipment = [],
  onDocumentIndexed,
  onBack,
}) => {
  // Phase 8 & fallback document library
  const [p8Docs, setP8Docs] = useState<Phase8KnowledgeDocument[]>([]);
  const [legacyDocs, setLegacyDocs] = useState<KnowledgeDocItem[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  // Query state
  const [queryText, setQueryText] = useState('');
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<string>('');
  const [filterManufacturer, setFilterManufacturer] = useState<string>('');
  const [filterModel, setFilterModel] = useState<string>('');
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [p8Result, setP8Result] = useState<Phase8KnowledgeQueryResult | null>(null);
  const [legacyResult, setLegacyResult] = useState<RagQueryResult | null>(null);
  const [queryHistory, setQueryHistory] = useState<Phase8KnowledgeQueryResult[]>([]);

  // Upload state
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadManufacturer, setUploadManufacturer] = useState('');
  const [uploadModel, setUploadModel] = useState('');
  const [uploadEquipmentType, setUploadEquipmentType] = useState<Phase2EquipmentType | 'General'>('General');
  const [uploadDocType, setUploadDocType] = useState<Phase8DocumentType>('oem_manual');
  const [uploadCategory, setUploadCategory] = useState<
    'solar_inverter' | 'bms_service' | 'safety_reference' | 'custom'
  >('custom');
  const [uploadVersion, setUploadVersion] = useState('1.0');
  const [uploadText, setUploadText] = useState('');
  const [uploadFileName, setUploadFileName] = useState<string | null>(null);
  const [uploadFileFormat, setUploadFileFormat] = useState<'pdf' | 'txt' | 'md' | 'csv' | 'docx'>('txt');
  const [uploadFileBase64, setUploadFileBase64] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<{ ok: boolean; warning?: string; text: string } | null>(null);

  // Reindex & Chunk Preview state
  const [reindexingDocId, setReindexingDocId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{
    document: Phase8KnowledgeDocument;
    chunks: Array<{
      chunkId: string;
      pageNumber: number;
      sectionHeading: string;
      chunkIndex: number;
      content: string;
      hasEmbedding: boolean;
    }>;
  } | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const loadKnowledgeState = useCallback(async () => {
    setLoadingDocs(true);
    try {
      if (isAuthenticated) {
        const [docsRes, queriesRes] = await Promise.all([
          fetchKnowledgeDocumentsApi(true),
          fetchKnowledgeQueriesApi().catch(() => ({ queries: [] })),
        ]);
        setP8Docs(docsRes.documents || []);
        setQueryHistory(queriesRes.queries || []);
      } else {
        const res = await fetch('/api/rag/documents');
        const data = await res.json();
        if (Array.isArray(data.documents)) {
          setLegacyDocs(data.documents);
        }
        setP8Docs([]);
        setQueryHistory([]);
      }
    } catch {
      // Keep existing state on transient error
    } finally {
      setLoadingDocs(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadKnowledgeState();
  }, [loadKnowledgeState]);

  const handleSelectEquipment = (equipmentId: string) => {
    setSelectedEquipmentId(equipmentId);
    const eq = savedEquipment.find((item) => item.equipmentId === equipmentId);
    if (eq) {
      setFilterManufacturer(eq.manufacturer || '');
      setFilterModel(eq.model || '');
    }
  };

  const toggleDocSelection = (docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadMsg(null);
    if (!uploadTitle.trim()) {
      setUploadTitle(file.name.replace(/\.[^.]+$/, ''));
    }

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.pdf') || lower.endsWith('.docx')) {
      const fmt = lower.endsWith('.pdf') ? 'pdf' : 'docx';
      if (file.size > 6 * 1024 * 1024) {
        setUploadMsg({ ok: false, text: `${fmt.toUpperCase()} file exceeds the 6 MB upload limit.` });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const resStr = String(reader.result || '');
        const b64 = resStr.includes(',') ? resStr.split(',')[1] : resStr;
        setUploadFileBase64(b64);
        setUploadFileName(file.name);
        setUploadFileFormat(fmt);
        setUploadText('');
      };
      reader.readAsDataURL(file);
    } else if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.csv')) {
      const fmt = lower.endsWith('.csv') ? 'csv' : lower.endsWith('.md') ? 'md' : 'txt';
      if (file.size > 2.5 * 1024 * 1024) {
        setUploadMsg({ ok: false, text: 'Text/Markdown/CSV file exceeds the 2.5 MB limit.' });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        setUploadText(String(reader.result || ''));
        setUploadFileBase64(null);
        setUploadFileName(file.name);
        setUploadFileFormat(fmt);
      };
      reader.readAsText(file);
    } else {
      setUploadMsg({ ok: false, text: 'Supported file formats: .pdf, .docx, .csv, .md, and .txt.' });
    }
  };

  const handleIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadMsg(null);
    if (!uploadTitle.trim()) {
      setUploadMsg({ ok: false, text: 'Enter a document title before indexing.' });
      return;
    }
    if (!uploadFileBase64 && uploadText.trim().length < 20) {
      setUploadMsg({
        ok: false,
        text: 'Upload a .pdf/.docx/.csv/.md/.txt file or paste at least 20 characters of text.',
      });
      return;
    }

    setUploading(true);
    try {
      if (isAuthenticated) {
        const resp = await uploadKnowledgeDocumentApi({
          title: uploadTitle.trim(),
          manufacturer: uploadManufacturer.trim() || 'Unspecified Manufacturer',
          equipmentModel: uploadModel.trim() || 'Unspecified Model',
          equipmentType: uploadEquipmentType,
          documentType: uploadDocType,
          category: uploadCategory,
          version: uploadVersion.trim() || '1.0',
          fileName: uploadFileName || undefined,
          format: uploadFileFormat,
          contentText: uploadFileBase64 ? undefined : uploadText.trim(),
          fileBase64: uploadFileBase64 || undefined,
          pdfBase64: uploadFileFormat === 'pdf' && uploadFileBase64 ? uploadFileBase64 : undefined,
        });

        setP8Docs((prev) => [
          resp.document,
          ...prev.filter((d) => d.documentId !== resp.document.documentId),
        ]);

        if (onDocumentIndexed) {
          await onDocumentIndexed({
            id: resp.document.documentId,
            title: resp.document.title,
            category: resp.document.category,
            sourceType: resp.document.sourceType,
            chunkCount: resp.chunkCount,
            disclaimer: resp.document.disclaimer,
            createdAt: resp.document.createdAt,
          });
        }

        const flags: string[] = [];
        if (resp.duplicateDetected) flags.push('identical content hash already existed (reused)');
        if (resp.versionIncremented) flags.push(`version bumped to ${resp.document.version}`);
        if (resp.promptInjectionSanitizedCount > 0) {
          flags.push(`${resp.promptInjectionSanitizedCount} untrusted directive pattern(s) neutralized`);
        }

        setUploadMsg({
          ok: true,
          warning: resp.extractionQuality === 'LOW_TEXT_WARNING' ? resp.extractionWarning : undefined,
          text: `Indexed "${resp.document.title}" (v${resp.document.version}, ${resp.document.pageCount} page(s), ${resp.chunkCount} chunks, ${resp.embeddedCount} semantic vectors)${flags.length ? ` — ${flags.join('; ')}` : ''}.`,
        });
      } else {
        if (uploadFileFormat === 'docx' || uploadFileFormat === 'csv') {
          setUploadMsg({
            ok: false,
            text: 'Sign in with Google to upload .docx or .csv documents via the Phase 8 Knowledge Engine.',
          });
          setUploading(false);
          return;
        }
        const authHeaders = await getAuthHeader();
        if (!authHeaders.Authorization) {
          setUploadMsg({
            ok: false,
            text: 'Sign in with Google to upload and index technical documents.',
          });
          setUploading(false);
          return;
        }
        const res = await fetch('/api/rag/ingest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            title: uploadTitle.trim(),
            category: uploadCategory,
            contentText: uploadFileBase64 ? undefined : uploadText.trim(),
            pdfBase64: uploadFileFormat === 'pdf' ? uploadFileBase64 || undefined : undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          const errText =
            typeof data.error === 'string'
              ? data.error
              : data.error?.message || 'Document ingestion failed.';
          setUploadMsg({ ok: false, text: errText });
          setUploading(false);
          return;
        }
        const newDoc = data.document as KnowledgeDocItem;
        setLegacyDocs((prev) => [newDoc, ...prev]);
        if (onDocumentIndexed) {
          await onDocumentIndexed(newDoc);
        }
        setUploadMsg({
          ok: true,
          text: `Indexed "${newDoc.title}" (${data.chunkCount} chunks · ${data.embeddedCount} semantic vectors created).`,
        });
      }

      setUploadTitle('');
      setUploadText('');
      setUploadFileBase64(null);
      setUploadFileName(null);
    } catch (err) {
      setUploadMsg({ ok: false, text: err instanceof Error ? err.message : 'Error during ingestion.' });
    } finally {
      setUploading(false);
    }
  };

  const runQuery = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? queryText).trim();
    if (!q) return;
    if (overrideQuery) setQueryText(overrideQuery);
    setQueryLoading(true);
    setQueryError(null);
    try {
      if (isAuthenticated) {
        const res = await queryKnowledgeEngineApi({
          query: q,
          equipmentId: selectedEquipmentId || undefined,
          manufacturer: filterManufacturer.trim() || undefined,
          equipmentModel: filterModel.trim() || undefined,
          categoryFilter,
          selectedDocumentIds: selectedDocIds.length > 0 ? selectedDocIds : undefined,
          topK: 5,
        });
        setP8Result(res);
        setLegacyResult(null);
        setQueryHistory((prev) => [res, ...prev.filter((item) => item.queryId !== res.queryId)]);
      } else {
        const authHeaders = await getAuthHeader();
        if (!authHeaders.Authorization) {
          setQueryError('Sign in with Google to run AI-grounded queries against the Knowledge Engine.');
        } else {
          const res = await fetch('/api/rag/query', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ query: q, categoryFilter, topK: 4 }),
          });
          const data = await res.json();
          if (!res.ok) {
            const errText =
              typeof data.error === 'string'
                ? data.error
                : data.error?.message || 'Knowledge search failed.';
            setQueryError(errText);
          } else {
            setLegacyResult(data as RagQueryResult);
            setP8Result(null);
          }
        }
      }
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : 'Network error querying RAG engine.');
    } finally {
      setQueryLoading(false);
    }
  };

  const handleReindex = async (documentId: string) => {
    if (!isAuthenticated) return;
    setReindexingDocId(documentId);
    setUploadMsg(null);
    try {
      const resp = await reindexKnowledgeDocumentApi(documentId);
      setP8Docs((prev) => prev.map((d) => (d.documentId === documentId ? resp.document : d)));
      setUploadMsg({
        ok: true,
        text: `Reindexed "${resp.document.title}" (${resp.chunkCount} chunks, ${resp.embeddedCount} embeddings).`,
      });
    } catch (err) {
      setUploadMsg({ ok: false, text: err instanceof Error ? err.message : 'Reindex failed.' });
    } finally {
      setReindexingDocId(null);
    }
  };

  const handleInspectChunks = async (documentId: string) => {
    if (!isAuthenticated) return;
    setLoadingPreview(true);
    try {
      const detail = await fetchKnowledgeDocumentDetailApi(documentId);
      setPreviewDoc(detail);
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : 'Failed to load document chunks.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const filteredP8Docs = p8Docs.filter((d) =>
    categoryFilter === 'all' ? true : d.category === categoryFilter
  );
  const filteredLegacyDocs = legacyDocs.filter((d) =>
    categoryFilter === 'all' ? true : d.category === categoryFilter
  );

  const inputClass =
    'mt-1 w-full min-h-[42px] bg-[#0A0908] border border-[#5E503F]/60 rounded-xl px-3.5 py-2 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]';

  return (
    <div className="space-y-6 overflow-x-hidden">
      <PageHeader
        onBack={onBack}
        eyebrow="Module 05 · Technical Knowledge Engine (Semantic RAG)"
        title="Grounded Technical Documentation & Retrieval"
        description="Multi-format semantic vector RAG powered by gemini-embedding-2. Enforces OEM/model scoping, page citations, prompt-injection isolation, and honest abstention when evidence is missing."
        actions={
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full pb-1 sm:pb-0">
            {[
              { id: 'all', label: 'All Docs' },
              { id: 'bms_service', label: 'BMS' },
              { id: 'solar_inverter', label: 'Solar Inverter' },
              { id: 'safety_reference', label: 'Safety' },
              { id: 'custom', label: 'Uploaded' },
            ].map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(cat.id)}
                className={`ff-press min-h-[40px] px-3.5 py-2 rounded-xl text-xs border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  categoryFilter === cat.id
                    ? 'bg-[#49111C] text-[#F2F4F3] border-[#7A2334] font-semibold'
                    : 'bg-[#181412] text-[#A9927D] border-[#5E503F]/55 hover:border-[#A9927D] hover:text-[#F2F4F3]'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        }
      />

      {!isAuthenticated && (
        <div className="p-4 rounded-2xl bg-[#C68B45]/10 border border-[#C68B45]/45 text-xs text-[#F2F4F3] flex items-start gap-2.5">
          <Info className="w-4 h-4 text-[#C68B45] shrink-0 mt-0.5" />
          <span>
            Local Demo Mode: basic `.txt`/`.md`/`.pdf` search runs in memory. Sign in with Google to
            unlock multi-format `.docx`/`.csv` indexing, OEM/model scoping, persisted Firestore query
            history, and vector reindexing.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Grounded Query Workspace */}
        <div className="lg:col-span-7 space-y-5 min-w-0">
          <div className="ff-panel rounded-2xl p-5 space-y-4">
            <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
              <Search className="w-4 h-4 text-[#A9927D]" />
              Grounded Knowledge Query
            </h2>

            {isAuthenticated && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label className="block">
                  <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#A9927D]">
                    Linked Equipment (Opt.)
                  </span>
                  <select
                    value={selectedEquipmentId}
                    onChange={(e) => handleSelectEquipment(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">All Fleet Equipment</option>
                    {savedEquipment.map((eq) => (
                      <option key={eq.equipmentId} value={eq.equipmentId}>
                        {eq.assetCode} — {eq.equipmentName}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#A9927D]">
                    Manufacturer Filter
                  </span>
                  <input
                    type="text"
                    value={filterManufacturer}
                    onChange={(e) => setFilterManufacturer(e.target.value)}
                    placeholder="e.g. FieldFix Demo OEM"
                    className={inputClass}
                  />
                </label>

                <label className="block">
                  <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#A9927D]">
                    Equipment Model Filter
                  </span>
                  <input
                    type="text"
                    value={filterModel}
                    onChange={(e) => setFilterModel(e.target.value)}
                    placeholder="e.g. LFP-Rack-200kWh"
                    className={inputClass}
                  />
                </label>
              </div>
            )}

            {isAuthenticated && p8Docs.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#8A7A68]">
                    Scope to Specific Manuals (
                    {selectedDocIds.length === 0 ? 'All Indexed' : `${selectedDocIds.length} Selected`})
                  </span>
                  {selectedDocIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedDocIds([])}
                      className="font-mono-tabular text-[10px] text-[#A9927D] hover:text-[#F2F4F3] underline cursor-pointer"
                    >
                      Clear selection
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {p8Docs.slice(0, 8).map((doc) => {
                    const active = selectedDocIds.includes(doc.documentId);
                    return (
                      <button
                        key={doc.documentId}
                        type="button"
                        onClick={() => toggleDocSelection(doc.documentId)}
                        className={`ff-press px-3 py-1.5 rounded-xl text-[11px] border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#49111C]/60 border-[#7A2334] text-[#F2F4F3] font-medium'
                            : 'bg-[#0A0908] border-[#5E503F]/55 text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3]'
                        }`}
                      >
                        {doc.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                runQuery();
              }}
              className="flex flex-col sm:flex-row gap-2.5"
            >
              <input
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Ask about BMS thermal bounds, inverter fault codes, or uploaded manual specs..."
                className="flex-1 min-w-0 min-h-[44px] bg-[#0A0908] border border-[#5E503F]/60 rounded-xl px-3.5 py-2.5 text-sm text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
              />
              <button
                type="submit"
                disabled={queryLoading}
                className="ff-btn-primary ff-press min-h-[44px] rounded-xl px-5 py-2.5 text-xs whitespace-nowrap disabled:opacity-50 cursor-pointer"
              >
                {queryLoading ? 'Searching Vectors...' : 'Search & Ground'}
              </button>
            </form>

            <div className="space-y-1.5">
              <span className="font-mono-tabular text-[11px] text-[#8A7A68] block">
                TEST QUERIES (INCLUDING MODEL-MISMATCH &amp; OUT-OF-SCOPE ABSTENTION CHECKS)
              </span>
              <div className="flex flex-wrap gap-2">
                {SAMPLE_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => runQuery(q)}
                    className="ff-press text-left text-xs min-h-[40px] px-3.5 py-2 rounded-xl bg-[#0A0908] border border-[#5E503F]/55 text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3] transition-colors cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            {queryError && (
              <div className="p-3.5 rounded-xl bg-[#49111C]/35 border border-[#C84B59]/50 text-xs text-[#F2F4F3] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#E07A86] shrink-0 mt-0.5" />
                <span>{queryError}</span>
              </div>
            )}
          </div>

          {/* PHASE 8 STRUCTURED ANSWER OUTPUT */}
          {p8Result && (
            <div className="ff-panel rounded-2xl p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#5E503F]/50">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    label={
                      p8Result.abstained
                        ? 'Honest Abstention — Insufficient Source'
                        : p8Result.aiSynthesisStatus === 'UNAVAILABLE'
                          ? 'Raw Citations Returned (AI Unavailable)'
                          : 'Source-Grounded Answer'
                    }
                    tone={
                      p8Result.abstained
                        ? 'warning'
                        : p8Result.aiSynthesisStatus === 'UNAVAILABLE'
                          ? 'info'
                          : 'nominal'
                    }
                    compact
                  />
                  <StatusBadge
                    label={`Evidence: ${p8Result.evidenceQuality}`}
                    tone={
                      p8Result.evidenceQuality === 'HIGH'
                        ? 'nominal'
                        : p8Result.evidenceQuality === 'MODERATE'
                          ? 'info'
                          : 'critical'
                    }
                    compact
                  />
                </div>
                <span className="font-mono-tabular text-[11px] text-[#8A7A68]">
                  {p8Result.modelUsed}
                </span>
              </div>

              {p8Result.missingDocumentWarning && (
                <div className="p-3.5 rounded-xl bg-[#C68B45]/10 border border-[#C68B45]/45 flex items-start gap-2.5 text-xs text-[#F2F4F3]">
                  <AlertTriangle className="w-4 h-4 text-[#C68B45] shrink-0 mt-0.5" />
                  <span>{p8Result.missingDocumentWarning}</span>
                </div>
              )}

              {p8Result.aiErrorNotice && (
                <div className="p-3 rounded-xl bg-[#181412] border border-[#5E503F]/55 text-xs text-[#A9927D]">
                  {p8Result.aiErrorNotice}
                </div>
              )}

              <p className="text-sm text-[#F2F4F3] leading-relaxed">{p8Result.answer}</p>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl bg-[#0A0908] border border-[#5E503F]/50">
                  <h4 className="font-mono-tabular text-[11px] uppercase text-[#6B9E78] font-semibold">
                    1. Documented Information
                  </h4>
                  {p8Result.documentedInformation.length === 0 ? (
                    <p className="mt-2 text-xs text-[#8A7A68]">None retrieved for this query.</p>
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-xs text-[#F2F4F3]/90 list-disc pl-4">
                      {p8Result.documentedInformation.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-[#0A0908] border border-[#5E503F]/50">
                  <h4 className="font-mono-tabular text-[11px] uppercase text-[#A9927D] font-semibold">
                    2. AI Interpretation
                  </h4>
                  {p8Result.aiInterpretation.length === 0 ? (
                    <p className="mt-2 text-xs text-[#8A7A68]">No interpretive notes added.</p>
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-xs text-[#A9927D] list-disc pl-4">
                      {p8Result.aiInterpretation.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-[#49111C]/25 border border-[#C84B59]/45">
                  <h4 className="font-mono-tabular text-[11px] uppercase text-[#E07A86] font-semibold">
                    3. Insufficient Evidence
                  </h4>
                  {p8Result.insufficientEvidence.length === 0 ? (
                    <p className="mt-2 text-xs text-[#A9927D]">
                      Queried parameters addressed in cited excerpts.
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-xs text-[#F2F4F3]/90 list-disc pl-4">
                      {p8Result.insufficientEvidence.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {p8Result.citations.length > 0 && (
                <div className="space-y-2.5 pt-3 border-t border-[#5E503F]/50">
                  <p className="font-mono-tabular text-[11px] uppercase text-[#A9927D]">
                    Ranked Source Citations ({p8Result.citations.length})
                  </p>
                  {p8Result.citations.map((c, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl bg-[#0A0908] border border-[#5E503F]/50 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[11px]">
                        <span className="text-[#F2F4F3] font-semibold">
                          {c.title} · p.{c.pageNumber} · {c.sectionHeading}
                        </span>
                        <span className="text-[#8A7A68]">
                          {c.manufacturer} {c.equipmentModel} (v{c.version}) ·{' '}
                          {c.sourceType === 'sample_demo' ? 'SAMPLE DEMO' : 'UPLOADED'} · Match{' '}
                          {c.score.toFixed(3)}
                        </span>
                      </div>
                      <p className="text-xs text-[#A9927D] whitespace-pre-line leading-relaxed">
                        {c.excerpt}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* LEGACY FALLBACK OUTPUT WHEN UNAUTHENTICATED */}
          {!p8Result && legacyResult && (
            <div className="ff-panel rounded-2xl p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#5E503F]/50">
                <StatusBadge
                  label={
                    legacyResult.abstained
                      ? 'Honest Abstention — No Supporting Source'
                      : 'Source-Grounded Answer'
                  }
                  tone={legacyResult.abstained ? 'warning' : 'nominal'}
                  compact
                />
                <span className="font-mono-tabular text-[11px] text-[#8A7A68]">
                  Model: {legacyResult.modelUsed}
                </span>
              </div>

              <p className="text-sm text-[#F2F4F3] leading-relaxed">{legacyResult.answer}</p>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl bg-[#0A0908] border border-[#5E503F]/50">
                  <h4 className="font-mono-tabular text-[11px] uppercase text-[#6B9E78] font-semibold">
                    1. Documented Information
                  </h4>
                  <ul className="mt-2 space-y-1.5 text-xs text-[#F2F4F3]/90 list-disc pl-4">
                    {legacyResult.documentedFacts.length === 0 ? (
                      <li className="list-none text-[#8A7A68]">None retrieved.</li>
                    ) : (
                      legacyResult.documentedFacts.map((f, i) => <li key={i}>{f}</li>)
                    )}
                  </ul>
                </div>

                <div className="p-3.5 rounded-xl bg-[#0A0908] border border-[#5E503F]/50">
                  <h4 className="font-mono-tabular text-[11px] uppercase text-[#A9927D] font-semibold">
                    2. AI Interpretation
                  </h4>
                  <ul className="mt-2 space-y-1.5 text-xs text-[#A9927D] list-disc pl-4">
                    {legacyResult.aiInterpretation.length === 0 ? (
                      <li className="list-none text-[#8A7A68]">None added.</li>
                    ) : (
                      legacyResult.aiInterpretation.map((f, i) => <li key={i}>{f}</li>)
                    )}
                  </ul>
                </div>

                <div className="p-3.5 rounded-xl bg-[#49111C]/25 border border-[#C84B59]/45">
                  <h4 className="font-mono-tabular text-[11px] uppercase text-[#E07A86] font-semibold">
                    3. Unavailable Information
                  </h4>
                  <ul className="mt-2 space-y-1.5 text-xs text-[#F2F4F3]/90 list-disc pl-4">
                    {legacyResult.unavailableInfo.length === 0 ? (
                      <li className="list-none text-[#A9927D]">Addressed in excerpts.</li>
                    ) : (
                      legacyResult.unavailableInfo.map((f, i) => <li key={i}>{f}</li>)
                    )}
                  </ul>
                </div>
              </div>

              {legacyResult.chunks.length > 0 && (
                <div className="space-y-2.5 pt-3 border-t border-[#5E503F]/50">
                  <p className="font-mono-tabular text-[11px] uppercase text-[#A9927D]">
                    Retrieved Source Excerpts ({legacyResult.chunks.length})
                  </p>
                  {legacyResult.chunks.map((c, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl bg-[#0A0908] border border-[#5E503F]/50 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[11px]">
                        <span className="text-[#F2F4F3] font-semibold">
                          {c.docTitle} · {c.section}
                        </span>
                        <span className="text-[#8A7A68]">
                          {c.sourceType === 'sample_demo' ? 'SAMPLE DEMO DOC' : 'UPLOADED DOC'} · Match{' '}
                          {c.score.toFixed(3)}
                        </span>
                      </div>
                      <p className="text-xs text-[#A9927D] whitespace-pre-line leading-relaxed">
                        {c.excerpt}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* PERSISTED QUERY HISTORY */}
          {isAuthenticated && queryHistory.length > 0 && (
            <div className="ff-panel rounded-2xl p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold text-[#F2F4F3] flex items-center gap-2">
                <History className="w-4 h-4 text-[#A9927D]" />
                Persisted Knowledge Query History ({queryHistory.length})
              </h3>
              <div className="divide-y divide-[#5E503F]/40">
                {queryHistory.slice(0, 6).map((q) => (
                  <button
                    key={q.queryId}
                    type="button"
                    onClick={() => {
                      setP8Result(q);
                      setQueryText(q.queryText);
                    }}
                    className="w-full min-h-[44px] py-2.5 text-left flex items-center justify-between gap-3 hover:bg-[#181412] px-2.5 -mx-2 rounded-xl transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#F2F4F3] truncate">{q.queryText}</p>
                      <p className="font-mono-tabular text-[11px] text-[#8A7A68]">
                        Evidence: {q.evidenceQuality} · {q.citations.length} citations ·{' '}
                        {new Date(q.timestamp).toLocaleTimeString()}
                      </p>
                    </div>
                    <span className="font-mono-tabular text-[11px] text-[#A9927D] shrink-0">
                      View
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Multi-Format Upload + Indexed Document Library */}
        <div className="lg:col-span-5 space-y-6 min-w-0">
          <form onSubmit={handleIngest} className="ff-panel rounded-2xl p-5 space-y-4">
            <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
              <Upload className="w-4 h-4 text-[#A9927D]" />
              Upload &amp; Index Technical Document
            </h2>
            <p className="text-xs text-[#A9927D]">
              Upload authorized <code className="font-mono-tabular text-[#F2F4F3]">.pdf</code>,{' '}
              <code className="font-mono-tabular text-[#F2F4F3]">.docx</code>,{' '}
              <code className="font-mono-tabular text-[#F2F4F3]">.csv</code>,{' '}
              <code className="font-mono-tabular text-[#F2F4F3]">.md</code>, or{' '}
              <code className="font-mono-tabular text-[#F2F4F3]">.txt</code> manuals with OEM/model
              metadata.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="font-mono-tabular text-[11px] text-[#A9927D]">Document Title</span>
                <input
                  type="text"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="e.g. Sungrow SG110CX Manual"
                  className={inputClass}
                />
              </label>

              <label className="block">
                <span className="font-mono-tabular text-[11px] text-[#A9927D]">Category</span>
                <select
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value as typeof uploadCategory)}
                  className={inputClass}
                >
                  <option value="custom">Custom / Site Manual</option>
                  <option value="solar_inverter">Solar Inverter</option>
                  <option value="bms_service">BMS Service</option>
                  <option value="safety_reference">Safety Protocol</option>
                </select>
              </label>
            </div>

            {isAuthenticated && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Manufacturer</span>
                  <input
                    type="text"
                    value={uploadManufacturer}
                    onChange={(e) => setUploadManufacturer(e.target.value)}
                    placeholder="e.g. Sungrow / CATL"
                    className={inputClass}
                  />
                </label>

                <label className="block">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Equipment Model</span>
                  <input
                    type="text"
                    value={uploadModel}
                    onChange={(e) => setUploadModel(e.target.value)}
                    placeholder="e.g. SG110CX"
                    className={inputClass}
                  />
                </label>

                <label className="block">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Equipment Type</span>
                  <select
                    value={uploadEquipmentType}
                    onChange={(e) =>
                      setUploadEquipmentType(e.target.value as Phase2EquipmentType | 'General')
                    }
                    className={inputClass}
                  >
                    <option value="General">General</option>
                    <option value="Solar PV">Solar PV</option>
                    <option value="Inverter">Inverter</option>
                    <option value="LFP Battery">LFP Battery</option>
                    <option value="Battery Management System">Battery Management System</option>
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="font-mono-tabular text-[11px] text-[#A9927D]">Doc Type</span>
                    <select
                      value={uploadDocType}
                      onChange={(e) => setUploadDocType(e.target.value as Phase8DocumentType)}
                      className={inputClass}
                    >
                      <option value="oem_manual">OEM Manual</option>
                      <option value="error_code_table">Error Table</option>
                      <option value="service_bulletin">Service Bulletin</option>
                      <option value="datasheet">Datasheet</option>
                      <option value="safety_standard">Safety Standard</option>
                      <option value="troubleshooting_guide">Troubleshooting</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-mono-tabular text-[11px] text-[#A9927D]">Version</span>
                    <input
                      type="text"
                      value={uploadVersion}
                      onChange={(e) => setUploadVersion(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                </div>
              </div>
            )}

            <label className="block rounded-xl border border-dashed border-[#5E503F]/75 bg-[#0A0908] p-4 text-center cursor-pointer hover:border-[#A9927D] transition-colors">
              <input
                type="file"
                accept=".txt,.md,.pdf,.docx,.csv"
                onChange={handleFileSelect}
                className="hidden"
              />
              <span className="text-xs text-[#F2F4F3] font-medium block">
                {uploadFileName
                  ? `Selected File: ${uploadFileName}`
                  : 'Choose .pdf, .docx, .csv, .md, or .txt file'}
              </span>
              <span className="text-[11px] text-[#8A7A68] mt-0.5 block">
                Prompt-injection directives sanitized · Content SHA-256 deduplicated
              </span>
            </label>

            {!uploadFileBase64 && (
              <label className="block">
                <span className="font-mono-tabular text-[11px] text-[#A9927D]">
                  Or Paste Technical Content Directly
                </span>
                <textarea
                  rows={4}
                  value={uploadText}
                  onChange={(e) => setUploadText(e.target.value)}
                  placeholder="# Section 1: Fault Code E-719&#10;Paste OEM fault code specs or site SOP text..."
                  className="mt-1 w-full bg-[#0A0908] border border-[#5E503F]/60 rounded-xl p-3 font-mono-tabular text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
                />
              </label>
            )}

            <button
              type="submit"
              disabled={uploading}
              className="ff-btn-primary ff-press min-h-[44px] rounded-xl w-full px-4 py-2.5 text-xs disabled:opacity-50 cursor-pointer"
            >
              {uploading ? 'Extracting, Chunking & Embedding...' : 'Index Document into Knowledge Base'}
            </button>

            {uploadMsg && (
              <div className="space-y-2">
                <div
                  className={`p-3 rounded-xl text-xs border flex items-start gap-2 ${
                    uploadMsg.ok
                      ? 'bg-[#6B9E78]/12 border-[#6B9E78]/45 text-[#F2F4F3]'
                      : 'bg-[#49111C]/35 border-[#C84B59]/50 text-[#F2F4F3]'
                  }`}
                >
                  {uploadMsg.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-[#6B9E78] shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-[#E07A86] shrink-0 mt-0.5" />
                  )}
                  <span>{uploadMsg.text}</span>
                </div>
                {uploadMsg.warning && (
                  <div className="p-3 rounded-xl bg-[#C68B45]/10 border border-[#C68B45]/45 text-xs text-[#F2F4F3]">
                    {uploadMsg.warning}
                  </div>
                )}
              </div>
            )}
          </form>

          {/* Indexed Library */}
          <div className="ff-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#A9927D]" />
                Indexed Document Library (
                {isAuthenticated ? filteredP8Docs.length : filteredLegacyDocs.length})
              </h2>
            </div>

            {loadingDocs ? (
              <p className="text-xs text-[#8A7A68]">Loading indexed documents...</p>
            ) : isAuthenticated ? (
              <div className="space-y-2.5">
                {filteredP8Docs.map((d) => (
                  <div
                    key={d.documentId}
                    className="p-3.5 rounded-xl bg-[#0A0908] border border-[#5E503F]/50 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[11px]">
                      <StatusBadge
                        label={`${d.sourceType === 'sample_demo' ? 'SAMPLE DEMO' : 'UPLOADED'} · v${d.version}`}
                        tone={d.sourceType === 'uploaded' ? 'nominal' : 'warning'}
                        compact
                      />
                      <span className="text-[#8A7A68]">
                        {d.pageCount}p · {d.embeddedCount}/{d.chunkCount} vectors · {d.extractionQuality}
                      </span>
                    </div>

                    <p className="font-display text-xs font-semibold text-[#F2F4F3] flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-[#A9927D] shrink-0" />
                      <span className="truncate">{d.title}</span>
                    </p>

                    <p className="font-mono-tabular text-[11px] text-[#A9927D]">
                      {d.manufacturer} · {d.equipmentModel} ({d.equipmentType})
                    </p>

                    {d.extractionWarning && (
                      <p className="text-[11px] text-[#C68B45]">{d.extractionWarning}</p>
                    )}

                    <p className="text-[11px] text-[#8A7A68] leading-snug">{d.disclaimer}</p>

                    {d.sourceType === 'uploaded' && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleInspectChunks(d.documentId)}
                          disabled={loadingPreview}
                          className="ff-btn-secondary ff-press min-h-[38px] rounded-xl px-3 py-1.5 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" /> Inspect Chunks
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReindex(d.documentId)}
                          disabled={reindexingDocId === d.documentId}
                          className="ff-btn-secondary ff-press min-h-[38px] rounded-xl px-3 py-1.5 text-[11px] text-[#F2F4F3] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className="w-3 h-3" />
                          {reindexingDocId === d.documentId ? 'Reindexing...' : 'Reindex Vectors'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredLegacyDocs.map((d) => (
                  <div
                    key={d.id}
                    className="p-3.5 rounded-xl bg-[#0A0908] border border-[#5E503F]/50 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono-tabular text-[11px]">
                      <StatusBadge
                        label={
                          d.sourceType === 'sample_demo' ? 'SAMPLE DEMO REFERENCE' : 'UPLOADED DOCUMENT'
                        }
                        tone={d.sourceType === 'uploaded' ? 'nominal' : 'warning'}
                        compact
                      />
                      <span className="text-[#8A7A68]">{d.chunkCount} chunks</span>
                    </div>
                    <p className="font-display text-xs font-semibold text-[#F2F4F3] flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-[#A9927D] shrink-0" />
                      {d.title}
                    </p>
                    <p className="text-[11px] text-[#8A7A68] leading-snug">{d.disclaimer}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {previewDoc && (
            <div className="ff-panel rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#5E503F]/50">
                <h3 className="font-display text-xs font-semibold text-[#F2F4F3] truncate">
                  Indexed Chunks: {previewDoc.document.title} ({previewDoc.chunks.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="text-xs text-[#A9927D] hover:text-[#F2F4F3] underline cursor-pointer shrink-0"
                >
                  Close
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto space-y-2">
                {previewDoc.chunks.map((c) => (
                  <div
                    key={c.chunkId}
                    className="p-3 rounded-xl bg-[#0A0908] border border-[#5E503F]/50 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between font-mono-tabular text-[10px] text-[#A9927D]">
                      <span>
                        p.{c.pageNumber} · {c.sectionHeading}
                      </span>
                      <span className={c.hasEmbedding ? 'text-[#6B9E78]' : 'text-[#8A7A68]'}>
                        {c.hasEmbedding ? 'EMBEDDED' : 'LEXICAL ONLY'}
                      </span>
                    </div>
                    <p className="text-[#A9927D] whitespace-pre-line">{c.content}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
