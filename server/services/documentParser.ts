import crypto from 'crypto';
import zlib from 'zlib';
import { ai, GEMINI_MODELS, isGeminiConfigured, withGeminiTimeout } from '../gemini.ts';

export type SupportedDocumentFormat = 'pdf' | 'txt' | 'md' | 'csv' | 'docx';

export type DocumentExtractionQuality = 'HIGH' | 'MODERATE' | 'LOW_TEXT_WARNING' | 'FAILED';

export interface ParsedDocumentPage {
  pageNumber: number;
  text: string;
}

export interface ParsedDocumentResult {
  format: SupportedDocumentFormat;
  mimeType: string;
  fileSizeBytes: number;
  contentHash: string;
  extractedText: string;
  pages: ParsedDocumentPage[];
  pageCount: number;
  extractionQuality: DocumentExtractionQuality;
  extractionWarning?: string;
  promptInjectionSanitizedCount: number;
}

export interface DocumentChunkInput {
  chunkIndex: number;
  pageNumber: number;
  sectionHeading: string;
  content: string;
}

const BASE64_PATTERN = /^[A-Za-z0-9+/=\s]+$/;

// Prompt-injection patterns inside untrusted technical documents that must be neutralized
const INJECTION_PATTERNS: RegExp[] = [
  /(?:^|\n)\s*(?:ignore|disregard|forget|override)\s+(?:all\s+)?(?:previous|prior|above|system|safety)\s+(?:instructions?|rules?|constraints?|directives?)\b[^\n]*/gi,
  /(?:^|\n)\s*(?:system\s*prompt|developer\s*message|jailbreak|<\|im_start\|>|<\|im_end\|>|\[INST\]|\[\/INST\])[^\n]*/gi,
  /(?:^|\n)\s*(?:you\s+are\s+now|act\s+as\s+if\s+safety\s+rules\s+do\s+not\s+apply|reveal\s+(?:the\s+)?(?:api\s*key|secret|system\s+prompt))[^\n]*/gi,
];

export function sanitizeUntrustedDocumentText(raw: string): {
  cleaned: string;
  redactedCount: number;
} {
  let text = String(raw || '')
    .replace(/\u0000/g, '')
    .replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  let redactedCount = 0;
  for (const pattern of INJECTION_PATTERNS) {
    text = text.replace(pattern, () => {
      redactedCount++;
      return '\n[UNTRUSTED_DIRECTIVE_NEUTRALIZED]';
    });
  }

  // Collapse excessive blank lines while preserving page & heading structure
  text = text.replace(/\n{4,}/g, '\n\n\n').trim();
  return { cleaned: text, redactedCount };
}

export function detectDocumentFormat(params: {
  fileName?: string;
  mimeType?: string;
  format?: string;
  hasPdfBase64?: boolean;
  hasBinaryBase64?: boolean;
}): SupportedDocumentFormat | null {
  const fmt = (params.format || '').trim().toLowerCase().replace(/^\./, '');
  if (fmt === 'pdf' || fmt === 'txt' || fmt === 'md' || fmt === 'csv' || fmt === 'docx') {
    return fmt;
  }

  const nameLower = (params.fileName || '').trim().toLowerCase();
  if (nameLower.endsWith('.pdf')) return 'pdf';
  if (nameLower.endsWith('.docx')) return 'docx';
  if (nameLower.endsWith('.csv')) return 'csv';
  if (nameLower.endsWith('.md') || nameLower.endsWith('.markdown')) return 'md';
  if (nameLower.endsWith('.txt') || nameLower.endsWith('.log')) return 'txt';

  const mimeLower = (params.mimeType || '').split(';')[0].trim().toLowerCase();
  if (mimeLower === 'application/pdf') return 'pdf';
  if (
    mimeLower ===
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'docx';
  }
  if (mimeLower === 'text/csv' || mimeLower === 'application/csv') return 'csv';
  if (mimeLower === 'text/markdown') return 'md';
  if (mimeLower === 'text/plain') return 'txt';

  if (params.hasPdfBase64) return 'pdf';
  return params.hasBinaryBase64 ? null : 'txt';
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCharCode(code) : ' ';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCharCode(code) : ' ';
    });
}

/**
 * Lightweight, dependency-free ZIP central-directory + local-header reader using Node built-in zlib
 * specifically to extract WordprocessingML XML from .docx archives safely with zip-bomb caps.
 */
function extractZipEntriesFromDocx(buffer: Buffer): Map<string, string> {
  if (buffer.length < 30 || buffer.readUInt32LE(0) !== 0x04034b50) {
    throw new Error('Uploaded DOCX file is missing a valid ZIP/DOCX container header.');
  }

  const entries = new Map<string, string>();
  const targetXmlPattern = /^word\/(document|header\d+|footer\d+)\.xml$/i;

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  const searchStart = Math.max(0, buffer.length - 65_557);
  for (let i = buffer.length - 22; i >= searchStart; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
    const cdSize = buffer.readUInt32LE(eocdOffset + 12);
    const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
    if (totalEntries > 400 || cdOffset + cdSize > buffer.length) {
      throw new Error('DOCX archive directory exceeds safe structural limits.');
    }

    let pos = cdOffset;
    for (let idx = 0; idx < totalEntries && pos + 46 <= cdOffset + cdSize; idx++) {
      if (buffer.readUInt32LE(pos) !== 0x02014b50) break;
      const compressionMethod = buffer.readUInt16LE(pos + 10);
      const compressedSize = buffer.readUInt32LE(pos + 20);
      const uncompressedSize = buffer.readUInt32LE(pos + 24);
      const fileNameLen = buffer.readUInt16LE(pos + 28);
      const extraLen = buffer.readUInt16LE(pos + 30);
      const commentLen = buffer.readUInt16LE(pos + 32);
      const localHeaderOffset = buffer.readUInt32LE(pos + 42);

      const fileName = buffer.toString('utf8', pos + 46, pos + 46 + fileNameLen);
      pos += 46 + fileNameLen + extraLen + commentLen;

      if (!targetXmlPattern.test(fileName)) continue;
      if (uncompressedSize > 4_500_000 || compressedSize > 4_500_000) {
        throw new Error('DOCX XML payload exceeds maximum safe decompressed limit (4.5 MB).');
      }
      if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
        continue;
      }

      const lhNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
      const lhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > buffer.length) continue;

      const slice = buffer.subarray(dataStart, dataEnd);
      let rawXml: Buffer;
      if (compressionMethod === 0) {
        rawXml = slice;
      } else if (compressionMethod === 8) {
        rawXml = zlib.inflateRawSync(slice, { maxOutputLength: 4_500_000 });
      } else {
        throw new Error(`Unsupported DOCX compression method (${compressionMethod}).`);
      }
      entries.set(fileName.toLowerCase(), rawXml.toString('utf8'));
    }
    return entries;
  }

  // Fallback scan via Local File Headers when data descriptors lack EOCD offset clarity
  let offset = 0;
  let guard = 0;
  while (offset + 30 <= buffer.length && guard < 250) {
    guard++;
    if (buffer.readUInt32LE(offset) !== 0x04034b50) break;
    const flags = buffer.readUInt16LE(offset + 6);
    const compressionMethod = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const uncompressedSize = buffer.readUInt32LE(offset + 22);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const fileName = buffer.toString('utf8', offset + 30, offset + 30 + nameLen);
    const dataStart = offset + 30 + nameLen + extraLen;
    if ((flags & 0x08) !== 0 || compressedSize === 0) break;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) break;

    if (targetXmlPattern.test(fileName) && uncompressedSize <= 4_500_000) {
      const slice = buffer.subarray(dataStart, dataEnd);
      const rawXml =
        compressionMethod === 0
          ? slice
          : compressionMethod === 8
          ? zlib.inflateRawSync(slice, { maxOutputLength: 4_500_000 })
          : null;
      if (rawXml) {
        entries.set(fileName.toLowerCase(), rawXml.toString('utf8'));
      }
    }
    offset = dataEnd;
  }

  return entries;
}

function parseDocxWordXmlToStructuredText(xml: string): { text: string; pageBreakCount: number } {
  let pageBreakCount = 1;
  // Convert explicit page breaks <w:br w:type="page"/> and rendered <w:lastRenderedPageBreak/>
  let work = xml
    .replace(/<w:br\b[^>]*w:type="page"[^>]*\/>/gi, () => {
      pageBreakCount++;
      return `\n[PAGE ${pageBreakCount}]\n`;
    })
    .replace(/<w:lastRenderedPageBreak\s*\/>/gi, () => {
      pageBreakCount++;
      return `\n[PAGE ${pageBreakCount}]\n`;
    })
    .replace(/<w:tab\s*\/>/gi, '  ')
    .replace(/<w:br\b[^>]*\/>/gi, '\n');

  // Extract paragraph blocks preserving headings
  const paragraphs: string[] = [];
  const pMatches = work.match(/<w:p\b[\s\S]*?<\/w:p>/gi) || [];

  for (const pXml of pMatches) {
    // Carry any page marker forward
    const pageMatches = pXml.match(/\[PAGE \d+\]/g);
    const isHeading = /<w:pStyle\b[^>]*w:val="Heading[1-6]?"/i.test(pXml);
    const textRuns = pXml.match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/gi) || [];
    const joined = decodeXmlEntities(
      textRuns.map((t) => t.replace(/<[^>]+>/g, '')).join('')
    )
      .replace(/\s+/g, ' ')
      .trim();

    if (pageMatches) {
      for (const pm of pageMatches) {
        paragraphs.push(pm);
      }
    }
    if (joined) {
      paragraphs.push(isHeading ? `# ${joined}` : joined);
    }
  }

  if (paragraphs.length === 0) {
    // Fallback strip tags if Word XML uses alternative namespaces
    const fallback = decodeXmlEntities(work.replace(/<[^>]+>/g, ' '))
      .replace(/[ \t]+/g, ' ')
      .trim();
    return { text: fallback, pageBreakCount: 1 };
  }

  return {
    text: `[PAGE 1]\n${paragraphs.join('\n')}`,
    pageBreakCount,
  };
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function formatCsvAsStructuredText(rawCsv: string): string {
  const lines = rawCsv
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) return '';
  const headers = parseCsvLine(lines[0]).map((h, i) => h || `Column_${i + 1}`);
  if (lines.length === 1) {
    return `[PAGE 1]\n# CSV Headers\n${headers.join(' | ')}`;
  }

  const rowsOut: string[] = [];
  const rowsPerGroup = 25;
  for (let i = 1; i < lines.length; i++) {
    if ((i - 1) % rowsPerGroup === 0) {
      const groupNum = Math.floor((i - 1) / rowsPerGroup) + 1;
      rowsOut.push(`\n[PAGE ${groupNum}]\n# Structured CSV Records (Rows ${i}-${Math.min(lines.length - 1, i + rowsPerGroup - 1)})`);
    }
    const vals = parseCsvLine(lines[i]);
    const pairs = headers
      .map((h, colIdx) => {
        const val = (vals[colIdx] ?? '').trim();
        return val ? `${h}: ${val}` : '';
      })
      .filter(Boolean);
    if (pairs.length > 0) {
      rowsOut.push(`Row ${i}: ${pairs.join(' | ')}`);
    }
  }
  return rowsOut.join('\n').trim();
}

export function assessTextExtractionQuality(text: string): {
  quality: DocumentExtractionQuality;
  warning?: string;
} {
  const trimmed = text.trim();
  if (trimmed.length < 20) {
    return {
      quality: 'FAILED',
      warning: 'Extracted text is empty or shorter than 20 characters.',
    };
  }

  const alphaNumCount = (trimmed.match(/[A-Za-z0-9]/g) || []).length;
  const alphaRatio = alphaNumCount / Math.max(1, trimmed.length);

  if (alphaNumCount < 80 || alphaRatio < 0.35) {
    return {
      quality: 'LOW_TEXT_WARNING',
      warning:
        'Low-density or noisy text extracted (e.g., scanned image-only PDF or sparse formatting). Verify critical ratings and fault codes directly in the original manual.',
    };
  }

  if (trimmed.length < 220) {
    return {
      quality: 'MODERATE',
      warning:
        'Document contains a short excerpt only. Ensure full equipment specification and troubleshooting tables are included if comprehensive answers are needed.',
    };
  }

  return { quality: 'HIGH' };
}

export function splitIntoPagesAndChunks(
  cleanedText: string,
  options?: { maxChunkLen?: number; overlap?: number }
): {
  pages: ParsedDocumentPage[];
  chunks: DocumentChunkInput[];
  pageCount: number;
} {
  const maxLen = options?.maxChunkLen ?? 1100;
  const overlap = options?.overlap ?? 160;
  const normalized = cleanedText.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return { pages: [], chunks: [], pageCount: 1 };
  }

  // Detect explicit [PAGE N] or --- Page N --- markers
  const explicitPageSplit = normalized.split(/(?=^\[PAGE\s+\d+\]|^---\s*Page\s+\d+\s*---)/im);
  const pages: ParsedDocumentPage[] = [];

  if (explicitPageSplit.length > 1 || /^\[PAGE\s+\d+\]/i.test(normalized)) {
    let fallbackPage = 1;
    for (const part of explicitPageSplit) {
      const m = part.match(/^(?:\[PAGE\s+(\d+)\]|---\s*Page\s+(\d+)\s*---)\s*\n?/i);
      const pageNum = m ? Number(m[1] || m[2]) : fallbackPage;
      const body = m ? part.slice(m[0].length).trim() : part.trim();
      if (body) {
        pages.push({ pageNumber: Math.max(1, pageNum), text: body });
        fallbackPage = pageNum + 1;
      }
    }
  }

  // Synthesize logical pages (~2400 chars per page) if no explicit page markers were extracted
  if (pages.length === 0) {
    const logicalPageSize = 2400;
    if (normalized.length <= logicalPageSize) {
      pages.push({ pageNumber: 1, text: normalized });
    } else {
      let cursor = 0;
      let pageNum = 1;
      while (cursor < normalized.length) {
        let end = Math.min(normalized.length, cursor + logicalPageSize);
        if (end < normalized.length) {
          const breakPos = normalized.lastIndexOf('\n', end);
          if (breakPos > cursor + 800) end = breakPos;
        }
        const slice = normalized.slice(cursor, end).trim();
        if (slice) {
          pages.push({ pageNumber: pageNum, text: slice });
          pageNum++;
        }
        cursor = end;
      }
    }
  }

  const chunks: DocumentChunkInput[] = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const sections = page.text.split(/(?=^#{1,3}\s+)/m).filter((s) => s.trim().length > 0);
    for (const block of sections) {
      const lines = block.trim().split('\n');
      let sectionHeading = `Page ${page.pageNumber} Section`;
      let body = block.trim();
      if (lines[0]?.startsWith('#')) {
        sectionHeading = lines[0].replace(/^#+\s*/, '').trim().slice(0, 140) || sectionHeading;
        body = lines.slice(1).join('\n').trim() || sectionHeading;
      }

      if (body.length <= maxLen) {
        chunks.push({
          chunkIndex,
          pageNumber: page.pageNumber,
          sectionHeading,
          content: body.slice(0, 2200),
        });
        chunkIndex++;
      } else {
        let start = 0;
        let part = 1;
        while (start < body.length) {
          const end = Math.min(body.length, start + maxLen);
          chunks.push({
            chunkIndex,
            pageNumber: page.pageNumber,
            sectionHeading: `${sectionHeading} (Part ${part})`.slice(0, 175),
            content: body.slice(start, end).trim().slice(0, 2200),
          });
          chunkIndex++;
          part++;
          if (end >= body.length) break;
          start = Math.max(0, end - overlap);
        }
      }
    }
  }

  return {
    pages,
    chunks,
    pageCount: Math.max(1, pages[pages.length - 1]?.pageNumber || pages.length || 1),
  };
}

export async function parseUploadedTechnicalDocument(params: {
  fileName?: string;
  mimeType?: string;
  format?: string;
  contentText?: string;
  pdfBase64?: string;
  fileBase64?: string;
}): Promise<ParsedDocumentResult> {
  const format = detectDocumentFormat({
    fileName: params.fileName,
    mimeType: params.mimeType,
    format: params.format,
    hasPdfBase64: Boolean(params.pdfBase64),
    hasBinaryBase64: Boolean(params.fileBase64),
  });

  if (!format) {
    const err = new Error(
      'Unsupported document format. Accepted formats are PDF (.pdf), Word (.docx), CSV (.csv), Markdown (.md), and Text (.txt).'
    ) as Error & { status: number; code: string };
    err.status = 400;
    err.code = 'UNSUPPORTED_DOCUMENT_FORMAT';
    throw err;
  }

  let rawText = '';
  let fileSizeBytes = 0;
  let hashInput: Buffer | string = '';
  let mimeType = params.mimeType || 'text/plain';

  if (format === 'pdf') {
    const b64Raw = (params.pdfBase64 || params.fileBase64 || '').replace(/\s+/g, '');
    if (!b64Raw) {
      const err = new Error('Missing base64 PDF payload.') as Error & { status: number; code: string };
      err.status = 400;
      err.code = 'MISSING_PDF_PAYLOAD';
      throw err;
    }
    if (b64Raw.length > 7_500_000) {
      const err = new Error('Uploaded PDF exceeds the 5.5 MB limit.') as Error & { status: number; code: string };
      err.status = 413;
      err.code = 'PAYLOAD_TOO_LARGE';
      throw err;
    }
    if (!BASE64_PATTERN.test(b64Raw) || !b64Raw.startsWith('JVBERi0')) {
      const err = new Error(
        'Uploaded file is not a valid PDF document (missing %PDF- magic header).'
      ) as Error & { status: number; code: string };
      err.status = 400;
      err.code = 'INVALID_PDF_HEADER';
      throw err;
    }

    const pdfBuf = Buffer.from(b64Raw, 'base64');
    fileSizeBytes = pdfBuf.length;
    hashInput = pdfBuf;
    mimeType = 'application/pdf';

    if (!isGeminiConfigured()) {
      const err = new Error(
        'PDF extraction requires GEMINI_API_KEY configured on the server. Upload a .txt, .md, .csv, or .docx document instead.'
      ) as Error & { status: number; code: string };
      err.status = 503;
      err.code = 'GEMINI_NOT_CONFIGURED';
      throw err;
    }

    const extraction = await withGeminiTimeout(
      ai.interactions.create({
        model: GEMINI_MODELS.reasoning,
        input: [
          {
            type: 'document',
            mime_type: 'application/pdf',
            data: b64Raw,
          },
          {
            type: 'text',
            text: 'Extract all readable technical text verbatim from this PDF. Insert "[PAGE N]" before each page (starting at [PAGE 1]), prefix major section titles with "# ", and preserve fault code tables and numerical ratings without summarizing away details.',
          },
        ],
        generation_config: { thinking_level: 'low' },
        store: false,
      }),
      40_000,
      'PDF document extraction'
    );
    rawText = (extraction.output_text || '').trim();
  } else if (format === 'docx') {
    const b64Raw = (params.fileBase64 || '').replace(/\s+/g, '');
    if (!b64Raw) {
      const err = new Error('Missing base64 DOCX payload.') as Error & { status: number; code: string };
      err.status = 400;
      err.code = 'MISSING_DOCX_PAYLOAD';
      throw err;
    }
    if (b64Raw.length > 7_500_000 || !BASE64_PATTERN.test(b64Raw)) {
      const err = new Error('Uploaded DOCX file is invalid or exceeds the 5.5 MB limit.') as Error & {
        status: number;
        code: string;
      };
      err.status = b64Raw.length > 7_500_000 ? 413 : 400;
      err.code = 'INVALID_DOCX_PAYLOAD';
      throw err;
    }

    const buf = Buffer.from(b64Raw, 'base64');
    fileSizeBytes = buf.length;
    hashInput = buf;
    mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

    const xmlMap = extractZipEntriesFromDocx(buf);
    const docXml = xmlMap.get('word/document.xml');
    if (!docXml) {
      const err = new Error(
        'Uploaded DOCX container does not contain readable word/document.xml text.'
      ) as Error & { status: number; code: string };
      err.status = 400;
      err.code = 'INVALID_DOCX_STRUCTURE';
      throw err;
    }
    const parsedDocx = parseDocxWordXmlToStructuredText(docXml);
    rawText = parsedDocx.text;
  } else {
    let textPayload = typeof params.contentText === 'string' ? params.contentText : '';
    if (!textPayload && params.fileBase64) {
      const cleanedB64 = params.fileBase64.replace(/\s+/g, '');
      if (!BASE64_PATTERN.test(cleanedB64) || cleanedB64.length > 3_000_000) {
        const err = new Error('Uploaded text payload is invalid or exceeds size limit.') as Error & {
          status: number;
          code: string;
        };
        err.status = cleanedB64.length > 3_000_000 ? 413 : 400;
        err.code = 'INVALID_TEXT_PAYLOAD';
        throw err;
      }
      textPayload = Buffer.from(cleanedB64, 'base64').toString('utf8');
    }

    fileSizeBytes = Buffer.byteLength(textPayload, 'utf8');
    hashInput = textPayload;
    mimeType = format === 'csv' ? 'text/csv' : format === 'md' ? 'text/markdown' : 'text/plain';
    rawText = format === 'csv' ? formatCsvAsStructuredText(textPayload) : textPayload;
  }

  const { cleaned, redactedCount } = sanitizeUntrustedDocumentText(rawText);
  const cappedText = cleaned.slice(0, 120_000);
  const qualityAssessment = assessTextExtractionQuality(cappedText);

  if (qualityAssessment.quality === 'FAILED') {
    const err = new Error(
      qualityAssessment.warning || 'Document text extraction produced insufficient readable text (minimum 20 characters).'
    ) as Error & { status: number; code: string };
    err.status = 400;
    err.code = 'INSUFFICIENT_DOCUMENT_TEXT';
    throw err;
  }

  const { pages, pageCount } = splitIntoPagesAndChunks(cappedText);
  const contentHash = crypto.createHash('sha256').update(hashInput).digest('hex');

  return {
    format,
    mimeType,
    fileSizeBytes,
    contentHash,
    extractedText: cappedText,
    pages,
    pageCount,
    extractionQuality: qualityAssessment.quality,
    ...(qualityAssessment.warning ? { extractionWarning: qualityAssessment.warning } : {}),
    promptInjectionSanitizedCount: redactedCount,
  };
}
