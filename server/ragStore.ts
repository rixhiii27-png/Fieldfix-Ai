import { ai, GEMINI_MODELS, isGeminiConfigured, withGeminiTimeout } from './gemini.ts';
import { SAMPLE_MANUALS } from './sampleManuals.ts';
import { splitIntoPagesAndChunks, type DocumentChunkInput } from './services/documentParser.ts';

export type RagEquipmentType =
  | 'Solar PV'
  | 'Inverter'
  | 'LFP Battery'
  | 'Battery Management System'
  | 'General';

export type RagDocumentType =
  | 'oem_manual'
  | 'service_bulletin'
  | 'datasheet'
  | 'error_code_table'
  | 'troubleshooting_guide'
  | 'safety_standard'
  | 'maintenance_checklist'
  | 'other';

export interface IndexedChunk {
  id: string;
  docId: string;
  ownerUid: string; // 'system_sample' for built-in sample manuals, or Firebase user uid
  docTitle: string;
  manufacturer: string;
  equipmentModel: string;
  equipmentType: RagEquipmentType;
  documentType: RagDocumentType;
  category: 'solar_inverter' | 'bms_service' | 'safety_reference' | 'custom';
  sourceType: 'sample_demo' | 'uploaded';
  version: string;
  pageNumber: number;
  section: string;
  chunkIndex: number;
  content: string;
  embedding: number[] | null;
}

export interface StoredDocumentMeta {
  id: string;
  documentId: string;
  ownerUid: string;
  title: string;
  manufacturer: string;
  equipmentModel: string;
  equipmentType: RagEquipmentType;
  documentType: RagDocumentType;
  category: 'solar_inverter' | 'bms_service' | 'safety_reference' | 'custom';
  sourceType: 'sample_demo' | 'uploaded';
  version: string;
  contentHash: string;
  extractionQuality: 'HIGH' | 'MODERATE' | 'LOW_TEXT_WARNING' | 'FAILED';
  extractionWarning?: string;
  pageCount: number;
  chunkCount: number;
  embeddedCount: number;
  mimeType: string;
  fileSizeBytes: number;
  uploadedBy: string;
  disclaimer: string;
  createdAt: string;
  updatedAt: string;
}

function inferSampleMetadata(manualId: string): {
  manufacturer: string;
  equipmentModel: string;
  equipmentType: RagEquipmentType;
  documentType: RagDocumentType;
} {
  if (manualId.includes('bms')) {
    return {
      manufacturer: 'FieldFix Sample Reference',
      equipmentModel: 'BESS-LFP-480V-Demo',
      equipmentType: 'Battery Management System',
      documentType: 'troubleshooting_guide',
    };
  }
  if (manualId.includes('inverter')) {
    return {
      manufacturer: 'FieldFix Sample Reference',
      equipmentModel: 'INV-100K-Demo',
      equipmentType: 'Inverter',
      documentType: 'error_code_table',
    };
  }
  return {
    manufacturer: 'FieldFix Sample Reference',
    equipmentModel: 'Generic Solar & BESS Safety',
    equipmentType: 'General',
    documentType: 'safety_standard',
  };
}

class RagStore {
  private docs: Map<string, StoredDocumentMeta> = new Map();
  private chunks: IndexedChunk[] = [];
  private initialized = false;
  private embeddingAttempted = false;

  constructor() {
    this.loadSampleDocsWithoutEmbeddings();
  }

  private loadSampleDocsWithoutEmbeddings() {
    if (this.initialized) return;
    const now = new Date().toISOString();
    for (const manual of SAMPLE_MANUALS) {
      const sampleMeta = inferSampleMetadata(manual.id);
      const splitChunks = this.chunkText(
        manual.id,
        manual.title,
        manual.category,
        manual.sourceType,
        manual.content,
        {
          ownerUid: 'system_sample',
          manufacturer: sampleMeta.manufacturer,
          equipmentModel: sampleMeta.equipmentModel,
          equipmentType: sampleMeta.equipmentType,
          documentType: sampleMeta.documentType,
          version: 'sample-1.0',
        }
      );
      this.chunks.push(...splitChunks);
      this.docs.set(manual.id, {
        id: manual.id,
        documentId: manual.id,
        ownerUid: 'system_sample',
        title: manual.title,
        manufacturer: sampleMeta.manufacturer,
        equipmentModel: sampleMeta.equipmentModel,
        equipmentType: sampleMeta.equipmentType,
        documentType: sampleMeta.documentType,
        category: manual.category,
        sourceType: manual.sourceType,
        version: 'sample-1.0',
        contentHash: `sample_${manual.id}`,
        extractionQuality: 'HIGH',
        pageCount: Math.max(...splitChunks.map((c) => c.pageNumber), 1),
        chunkCount: splitChunks.length,
        embeddedCount: 0,
        mimeType: 'text/markdown',
        fileSizeBytes: Buffer.byteLength(manual.content, 'utf8'),
        uploadedBy: 'FieldFix Demo Corpus',
        disclaimer: manual.disclaimer,
        createdAt: now,
        updatedAt: now,
      });
    }
    this.initialized = true;
  }

  public chunkText(
    docId: string,
    docTitle: string,
    category: StoredDocumentMeta['category'],
    sourceType: StoredDocumentMeta['sourceType'],
    rawText: string,
    meta?: {
      ownerUid?: string;
      manufacturer?: string;
      equipmentModel?: string;
      equipmentType?: RagEquipmentType;
      documentType?: RagDocumentType;
      version?: string;
    }
  ): IndexedChunk[] {
    const { chunks } = splitIntoPagesAndChunks(rawText, { maxChunkLen: 1100, overlap: 160 });
    return chunks.map((c) => ({
      id: `${docId}_c_${c.chunkIndex}`,
      docId,
      ownerUid: meta?.ownerUid || 'system_sample',
      docTitle,
      manufacturer: meta?.manufacturer || 'Unspecified OEM',
      equipmentModel: meta?.equipmentModel || 'Unspecified Model',
      equipmentType: meta?.equipmentType || 'General',
      documentType: meta?.documentType || 'other',
      category,
      sourceType,
      version: meta?.version || '1.0',
      pageNumber: c.pageNumber,
      section: c.sectionHeading,
      chunkIndex: c.chunkIndex,
      content: c.content,
      embedding: null,
    }));
  }

  public async embedSingleText(text: string): Promise<number[] | null> {
    if (!isGeminiConfigured()) return null;
    try {
      const res = await withGeminiTimeout(
        ai.models.embedContent({
          model: GEMINI_MODELS.embeddings,
          contents: text.slice(0, 2200),
        }),
        12_000,
        'Embedding generation'
      );
      const vec = res.embeddings?.[0]?.values;
      if (Array.isArray(vec) && vec.length > 0) {
        return vec;
      }
      return null;
    } catch (err) {
      console.error('Embedding generation warning:', err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  public async ensureEmbeddings(ownerUidFilter?: string): Promise<{ embeddedCount: number; totalChunks: number }> {
    const missing = this.chunks.filter(
      (c) =>
        !c.embedding &&
        (c.sourceType === 'sample_demo' || (ownerUidFilter && c.ownerUid === ownerUidFilter))
    );
    if (missing.length === 0 || !isGeminiConfigured()) {
      return {
        embeddedCount: this.chunks.filter((c) => Boolean(c.embedding)).length,
        totalChunks: this.chunks.length,
      };
    }
    if (this.embeddingAttempted && !ownerUidFilter) {
      return {
        embeddedCount: this.chunks.filter((c) => Boolean(c.embedding)).length,
        totalChunks: this.chunks.length,
      };
    }

    let failed = false;
    for (const chunk of missing) {
      const vec = await this.embedSingleText(
        `${chunk.manufacturer} ${chunk.equipmentModel} ${chunk.docTitle}\nPage ${chunk.pageNumber} ${chunk.section}\n${chunk.content}`
      );
      if (vec) {
        chunk.embedding = vec;
      } else {
        failed = true;
        break;
      }
    }
    this.embeddingAttempted = !failed;

    return {
      embeddedCount: this.chunks.filter((c) => Boolean(c.embedding)).length,
      totalChunks: this.chunks.length,
    };
  }

  public hydrateUserDocument(doc: StoredDocumentMeta, chunks: IndexedChunk[]): void {
    // Replace existing cached chunks for this document cleanly without affecting other users
    this.chunks = this.chunks.filter((c) => c.docId !== doc.documentId);
    this.chunks.push(...chunks);
    this.docs.set(doc.documentId, doc);
  }

  public getDocumentMeta(documentId: string): StoredDocumentMeta | null {
    return this.docs.get(documentId) || null;
  }

  public findDuplicateByHash(ownerUid: string, contentHash: string): StoredDocumentMeta | null {
    for (const doc of this.docs.values()) {
      if (doc.ownerUid === ownerUid && doc.contentHash === contentHash) {
        return doc;
      }
    }
    return null;
  }

  public async ingestDocument(params: {
    documentId?: string;
    ownerUid?: string;
    title: string;
    manufacturer?: string;
    equipmentModel?: string;
    equipmentType?: RagEquipmentType;
    documentType?: RagDocumentType;
    category: StoredDocumentMeta['category'];
    version?: string;
    contentHash?: string;
    extractionQuality?: StoredDocumentMeta['extractionQuality'];
    extractionWarning?: string;
    pageCount?: number;
    mimeType?: string;
    fileSizeBytes?: number;
    uploadedBy?: string;
    contentText: string;
  }): Promise<{ doc: StoredDocumentMeta; chunks: IndexedChunk[]; embeddedCount: number }> {
    const docId = params.documentId || `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const ownerUid = params.ownerUid || 'anonymous_session';
    const manufacturer = (params.manufacturer || 'Unspecified OEM').trim();
    const equipmentModel = (params.equipmentModel || 'Unspecified Model').trim();
    const equipmentType: RagEquipmentType = params.equipmentType || 'General';
    const documentType: RagDocumentType = params.documentType || 'oem_manual';
    const version = (params.version || '1.0').trim();

    const chunks = this.chunkText(docId, params.title, params.category, 'uploaded', params.contentText, {
      ownerUid,
      manufacturer,
      equipmentModel,
      equipmentType,
      documentType,
      version,
    });

    let embeddedCount = 0;
    for (const chunk of chunks) {
      const vec = await this.embedSingleText(
        `${chunk.manufacturer} ${chunk.equipmentModel} ${chunk.docTitle}\nPage ${chunk.pageNumber} ${chunk.section}\n${chunk.content}`
      );
      if (vec) {
        chunk.embedding = vec;
        embeddedCount++;
      }
    }

    // Remove previous chunks if overwriting / versioning same docId
    this.chunks = this.chunks.filter((c) => c.docId !== docId);
    this.chunks.push(...chunks);

    const now = new Date().toISOString();
    const maxPage = chunks.reduce((max, c) => Math.max(max, c.pageNumber), 1);
    const meta: StoredDocumentMeta = {
      id: docId,
      documentId: docId,
      ownerUid,
      title: params.title,
      manufacturer,
      equipmentModel,
      equipmentType,
      documentType,
      category: params.category,
      sourceType: 'uploaded',
      version,
      contentHash: params.contentHash || `hash_${Date.now()}`,
      extractionQuality: params.extractionQuality || 'HIGH',
      ...(params.extractionWarning ? { extractionWarning: params.extractionWarning } : {}),
      pageCount: params.pageCount || maxPage,
      chunkCount: chunks.length,
      embeddedCount,
      mimeType: params.mimeType || 'text/plain',
      fileSizeBytes: params.fileSizeBytes ?? Buffer.byteLength(params.contentText, 'utf8'),
      uploadedBy: params.uploadedBy || ownerUid,
      disclaimer:
        params.extractionQuality === 'LOW_TEXT_WARNING'
          ? 'User-uploaded document (low text density detected during extraction — verify values against source).'
          : 'User-uploaded technical document indexed under owner isolation.',
      createdAt: now,
      updatedAt: now,
    };
    this.docs.set(docId, meta);
    return { doc: meta, chunks, embeddedCount };
  }

  public async reindexDocument(documentId: string, ownerUid: string): Promise<{
    doc: StoredDocumentMeta;
    embeddedCount: number;
  } | null> {
    const doc = this.docs.get(documentId);
    if (!doc) return null;
    if (doc.sourceType === 'uploaded' && doc.ownerUid !== ownerUid) {
      return null;
    }

    const docChunks = this.chunks.filter((c) => c.docId === documentId);
    let embeddedCount = 0;
    for (const chunk of docChunks) {
      const vec = await this.embedSingleText(
        `${chunk.manufacturer} ${chunk.equipmentModel} ${chunk.docTitle}\nPage ${chunk.pageNumber} ${chunk.section}\n${chunk.content}`
      );
      if (vec) {
        chunk.embedding = vec;
        embeddedCount++;
      }
    }
    doc.embeddedCount = embeddedCount;
    doc.updatedAt = new Date().toISOString();
    return { doc, embeddedCount };
  }

  public listDocuments(options?: {
    ownerUid?: string;
    includeSamples?: boolean;
  }): StoredDocumentMeta[] {
    const includeSamples = options?.includeSamples ?? true;
    const reqOwner = options?.ownerUid;
    return Array.from(this.docs.values()).filter((d) => {
      if (d.sourceType === 'sample_demo') return includeSamples;
      if (!reqOwner) return false;
      return d.ownerUid === reqOwner;
    });
  }

  public getChunksForDocument(documentId: string, ownerUid?: string): IndexedChunk[] {
    const doc = this.docs.get(documentId);
    if (!doc) return [];
    if (doc.sourceType === 'uploaded' && doc.ownerUid !== (ownerUid || 'anonymous_session')) {
      return [];
    }
    return this.chunks
      .filter((c) => c.docId === documentId)
      .sort((a, b) => a.chunkIndex - b.chunkIndex);
  }

  private cosineSimilarity(a: number[], b: number[]): number {
    if (a.length !== b.length || a.length === 0) return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom > 0 ? dot / denom : 0;
  }

  private lexicalScore(query: string, text: string): number {
    const stop = new Set([
      'the', 'and', 'for', 'with', 'what', 'when', 'how', 'does', 'this', 'that',
      'from', 'into', 'about', 'are', 'is', 'in', 'of', 'to', 'on', 'a', 'an',
    ]);
    const tokens = query
      .toLowerCase()
      .replace(/[^a-z0-9\-_ ]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !stop.has(t));
    if (tokens.length === 0) return 0;
    const hay = text.toLowerCase();
    let hits = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) hits++;
    }
    return hits / tokens.length;
  }

  public async search(
    query: string,
    options?: {
      ownerUid?: string;
      categoryFilter?: string;
      equipmentTypeFilter?: string;
      manufacturerFilter?: string;
      equipmentModelFilter?: string;
      selectedDocumentIds?: string[];
      uploadedDocsOnly?: boolean;
      includeSamples?: boolean;
      topK?: number;
    }
  ): Promise<{
    results: Array<{
      docId: string;
      docTitle: string;
      manufacturer: string;
      equipmentModel: string;
      equipmentType: RagEquipmentType;
      documentType: RagDocumentType;
      version: string;
      pageNumber: number;
      section: string;
      sourceType: 'sample_demo' | 'uploaded';
      excerpt: string;
      score: number;
    }>;
    usedSemanticEmbeddings: boolean;
    manufacturerMatchFound: boolean;
    modelMatchFound: boolean;
  }> {
    await this.ensureEmbeddings(options?.ownerUid);
    const queryVec = await this.embedSingleText(query);
    const topK = Math.min(8, Math.max(1, options?.topK ?? 4));
    const includeSamples = options?.uploadedDocsOnly ? false : (options?.includeSamples ?? true);
    const reqOwner = options?.ownerUid;

    const selectedDocSet =
      options?.selectedDocumentIds && options.selectedDocumentIds.length > 0
        ? new Set(options.selectedDocumentIds)
        : null;

    const candidates = this.chunks.filter((c) => {
      if (c.sourceType === 'sample_demo') {
        if (!includeSamples) return false;
      } else {
        const expectedOwner = reqOwner || 'anonymous_session';
        if (c.ownerUid !== expectedOwner) return false;
      }
      if (selectedDocSet && !selectedDocSet.has(c.docId)) return false;
      if (options?.categoryFilter && options.categoryFilter !== 'all' && c.category !== options.categoryFilter) {
        return false;
      }
      if (
        options?.equipmentTypeFilter &&
        options.equipmentTypeFilter !== 'all' &&
        c.equipmentType !== 'General' &&
        c.equipmentType !== options.equipmentTypeFilter
      ) {
        return false;
      }
      return true;
    });

    const mfrTarget = (options?.manufacturerFilter || '').trim().toLowerCase();
    const modelTarget = (options?.equipmentModelFilter || '').trim().toLowerCase();

    const scored = candidates.map((c) => {
      const lex = this.lexicalScore(
        query,
        `${c.manufacturer} ${c.equipmentModel} ${c.docTitle} ${c.section} ${c.content}`
      );
      let sem = 0;
      let hasVec = false;
      if (queryVec && c.embedding) {
        sem = Math.max(0, this.cosineSimilarity(queryVec, c.embedding));
        hasVec = true;
      }

      let combined = hasVec ? sem * 0.72 + lex * 0.28 : lex * 0.85;

      // Prioritize user-uploaded docs & matching manufacturer/model without inventing matches
      if (c.sourceType === 'uploaded') {
        combined += 0.04;
      }
      const cMfr = c.manufacturer.toLowerCase();
      const cModel = c.equipmentModel.toLowerCase();
      const mfrExact = Boolean(
        mfrTarget && mfrTarget !== 'unspecified oem' && (cMfr.includes(mfrTarget) || mfrTarget.includes(cMfr))
      );
      const modelExact = Boolean(
        modelTarget &&
          modelTarget !== 'standard unit' &&
          modelTarget !== 'unspecified model' &&
          (cModel.includes(modelTarget) || modelTarget.includes(cModel))
      );
      if (mfrExact) combined += 0.08;
      if (modelExact) combined += 0.1;

      return {
        chunk: c,
        score: Math.round(Math.min(1, combined) * 1000) / 1000,
        hasVec,
        lex,
        mfrExact,
        modelExact,
      };
    });

    scored.sort((a, b) => b.score - a.score);
    const top = scored
      .slice(0, topK)
      .filter((s) =>
        s.hasVec
          ? s.score >= 0.50 || (s.lex >= 0.25 && s.score >= 0.44)
          : s.score >= 0.22
      );

    return {
      usedSemanticEmbeddings: Boolean(queryVec && scored.some((s) => s.hasVec)),
      manufacturerMatchFound: top.some((t) => t.mfrExact),
      modelMatchFound: top.some((t) => t.modelExact),
      results: top.map((s) => ({
        docId: s.chunk.docId,
        docTitle: s.chunk.docTitle,
        manufacturer: s.chunk.manufacturer,
        equipmentModel: s.chunk.equipmentModel,
        equipmentType: s.chunk.equipmentType,
        documentType: s.chunk.documentType,
        version: s.chunk.version,
        pageNumber: s.chunk.pageNumber,
        section: s.chunk.section,
        sourceType: s.chunk.sourceType,
        excerpt: s.chunk.content,
        score: s.score,
      })),
    };
  }
}

export const ragStore = new RagStore();
