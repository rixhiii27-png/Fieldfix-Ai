import { firebaseServerConfig, getFirestoreRestBaseUrl } from '../firebaseConfig.ts';

export class FirestoreRestError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'FirestoreRestError';
    this.status = status;
    this.code = code;
  }
}

type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

function encodeValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) {
      throw new FirestoreRestError(400, 'INVALID_NUMBER', 'Numeric value must be finite.');
    }
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeValue(val: FirestoreValue): unknown {
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((item) => decodeValue(item));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = decodeValue(v);
    }
    return out;
  }
  return null;
}

function decodeDocument<T extends Record<string, unknown>>(doc: FirestoreDocument): T & { id: string } {
  const segments = doc.name.split('/');
  const id = segments[segments.length - 1] || '';
  const data: Record<string, unknown> = { id };
  for (const [key, value] of Object.entries(doc.fields || {})) {
    data[key] = decodeValue(value);
  }
  return data as T & { id: string };
}

function getDocumentResourcePath(collection: string, docId: string): string {
  const { projectId, firestoreDatabaseId } = firebaseServerConfig;
  return `projects/${projectId}/databases/${firestoreDatabaseId}/documents/${collection}/${docId}`;
}

async function parseFirestoreError(res: Response): Promise<FirestoreRestError> {
  let rawMessage = `Firestore request failed with HTTP ${res.status}`;
  let rawStatus = 'FIRESTORE_ERROR';
  try {
    const body = (await res.json()) as {
      error?: { status?: string; message?: string };
    };
    if (body?.error?.message) rawMessage = body.error.message;
    if (body?.error?.status) rawStatus = body.error.status;
  } catch {
    // Non-JSON response fallback
  }

  if (res.status === 403 || rawStatus === 'PERMISSION_DENIED') {
    return new FirestoreRestError(
      403,
      'PERMISSION_DENIED',
      'Access denied by Firestore Security Rules for this resource.'
    );
  }
  if (res.status === 404 || rawStatus === 'NOT_FOUND') {
    return new FirestoreRestError(404, 'NOT_FOUND', 'Requested record was not found.');
  }
  if (res.status === 409 || rawStatus === 'ALREADY_EXISTS') {
    return new FirestoreRestError(409, 'ALREADY_EXISTS', 'A record with this identifier already exists.');
  }
  if (res.status === 400 || rawStatus === 'INVALID_ARGUMENT') {
    return new FirestoreRestError(400, 'INVALID_ARGUMENT', rawMessage);
  }
  return new FirestoreRestError(res.status >= 400 ? res.status : 502, rawStatus, rawMessage);
}

const FIRESTORE_REQUEST_TIMEOUT_MS = 15_000;

async function fetchFirestore(
  url: string,
  init: RequestInit,
  options: { retryOnTransient?: boolean } = {}
): Promise<Response> {
  const maxAttempts = options.retryOnTransient ? 2 : 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(FIRESTORE_REQUEST_TIMEOUT_MS),
      });
      if (
        options.retryOnTransient &&
        attempt < maxAttempts &&
        (res.status === 502 || res.status === 503 || res.status === 504)
      ) {
        await new Promise((r) => setTimeout(r, 250 * attempt));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      const isAbort = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      if (isAbort && attempt >= maxAttempts) {
        throw new FirestoreRestError(
          504,
          'FIRESTORE_TIMEOUT',
          'Database request timed out. Please retry shortly.'
        );
      }
      if (attempt >= maxAttempts) {
        throw new FirestoreRestError(
          503,
          'FIRESTORE_UNAVAILABLE',
          'Database service is temporarily unreachable.'
        );
      }
      await new Promise((r) => setTimeout(r, 250 * attempt));
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new FirestoreRestError(503, 'FIRESTORE_UNAVAILABLE', 'Database request failed.');
}

export async function getFirestoreDocument<T extends Record<string, unknown>>(
  idToken: string,
  collection: string,
  docId: string
): Promise<(T & { id: string }) | null> {
  const url = `${getFirestoreRestBaseUrl()}/documents/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
  const res = await fetchFirestore(
    url,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json',
      },
    },
    { retryOnTransient: true }
  );

  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw await parseFirestoreError(res);
  }

  const doc = (await res.json()) as FirestoreDocument;
  return decodeDocument<T>(doc);
}

export async function createFirestoreDocument<T extends Record<string, unknown>>(
  idToken: string,
  collection: string,
  docId: string,
  data: Record<string, unknown>,
  serverTimestampFields: string[] = ['createdAt', 'updatedAt']
): Promise<T & { id: string }> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [key, val] of Object.entries(data)) {
    if (val !== undefined && !serverTimestampFields.includes(key)) {
      fields[key] = encodeValue(val);
    }
  }

  const documentPath = getDocumentResourcePath(collection, docId);
  const url = `${getFirestoreRestBaseUrl()}/documents:commit`;
  const res = await fetchFirestore(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: documentPath,
            fields,
          },
          currentDocument: { exists: false },
          updateTransforms: serverTimestampFields.map((fieldPath) => ({
            fieldPath,
            setToServerValue: 'REQUEST_TIME',
          })),
        },
      ],
    }),
  });

  if (!res.ok) {
    throw await parseFirestoreError(res);
  }

  const created = await getFirestoreDocument<T>(idToken, collection, docId);
  if (!created) {
    throw new FirestoreRestError(500, 'READ_AFTER_WRITE_FAILED', 'Record was saved but could not be read back.');
  }
  return created;
}

export async function updateFirestoreDocument<T extends Record<string, unknown>>(
  idToken: string,
  collection: string,
  docId: string,
  updates: Record<string, unknown>,
  serverTimestampFields: string[] = ['updatedAt']
): Promise<T & { id: string }> {
  const fields: Record<string, FirestoreValue> = {};
  const fieldPaths: string[] = [];

  for (const [key, val] of Object.entries(updates)) {
    if (val !== undefined && !serverTimestampFields.includes(key)) {
      fields[key] = encodeValue(val);
      fieldPaths.push(key);
    }
  }

  const documentPath = getDocumentResourcePath(collection, docId);
  const url = `${getFirestoreRestBaseUrl()}/documents:commit`;
  const res = await fetchFirestore(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: documentPath,
            fields,
          },
          updateMask: {
            fieldPaths,
          },
          currentDocument: { exists: true },
          updateTransforms: serverTimestampFields.map((fieldPath) => ({
            fieldPath,
            setToServerValue: 'REQUEST_TIME',
          })),
        },
      ],
    }),
  });

  if (!res.ok) {
    throw await parseFirestoreError(res);
  }

  const updated = await getFirestoreDocument<T>(idToken, collection, docId);
  if (!updated) {
    throw new FirestoreRestError(404, 'NOT_FOUND', 'Updated record could not be retrieved.');
  }
  return updated;
}

export async function queryOwnedCollection<T extends Record<string, unknown>>(
  idToken: string,
  collectionId: string,
  ownerUid: string,
  maxFetch = 200
): Promise<Array<T & { id: string }>> {
  const url = `${getFirestoreRestBaseUrl()}/documents:runQuery`;
  const res = await fetchFirestore(
    url,
    {
      method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'ownerUid' },
            op: 'EQUAL',
            value: { stringValue: ownerUid },
          },
        },
        limit: Math.min(Math.max(1, maxFetch), 300),
      },
    }),
  }, { retryOnTransient: true });

  if (!res.ok) {
    throw await parseFirestoreError(res);
  }

  const rows = (await res.json()) as Array<{ document?: FirestoreDocument }>;
  const docs: Array<T & { id: string }> = [];
  for (const row of rows) {
    if (row.document) {
      docs.push(decodeDocument<T>(row.document));
    }
  }
  return docs;
}

export type FirestoreBatchWriteOp =
  | {
      type: 'create';
      collection: string;
      docId: string;
      data: Record<string, unknown>;
      serverTimestampFields?: string[];
    }
  | {
      type: 'update';
      collection: string;
      docId: string;
      updates: Record<string, unknown>;
      serverTimestampFields?: string[];
      preconditionUpdateTime?: string;
    }
  | {
      type: 'delete';
      collection: string;
      docId: string;
    };

/**
 * Atomically executes multiple Firestore creates, updates, and deletes in a single
 * documents:commit request with existence/concurrency preconditions.
 */
export async function commitFirestoreBatch(
  idToken: string,
  operations: FirestoreBatchWriteOp[]
): Promise<void> {
  if (operations.length === 0) return;

  const writes = operations.map((op) => {
    const documentPath = getDocumentResourcePath(op.collection, op.docId);
    if (op.type === 'delete') {
      return {
        delete: documentPath,
      };
    }
    if (op.type === 'create') {
      const tsFields = op.serverTimestampFields ?? ['createdAt', 'updatedAt'];
      const fields: Record<string, FirestoreValue> = {};
      for (const [k, v] of Object.entries(op.data)) {
        if (v !== undefined && !tsFields.includes(k)) {
          fields[k] = encodeValue(v);
        }
      }
      return {
        update: {
          name: documentPath,
          fields,
        },
        currentDocument: { exists: false },
        ...(tsFields.length > 0
          ? {
              updateTransforms: tsFields.map((fieldPath) => ({
                fieldPath,
                setToServerValue: 'REQUEST_TIME',
              })),
            }
          : {}),
      };
    }

    const tsFields = op.serverTimestampFields ?? ['updatedAt'];
    const fields: Record<string, FirestoreValue> = {};
    const fieldPaths: string[] = [];
    for (const [k, v] of Object.entries(op.updates)) {
      if (v !== undefined && !tsFields.includes(k)) {
        fields[k] = encodeValue(v);
        fieldPaths.push(k);
      }
    }
    return {
      update: {
        name: documentPath,
        fields,
      },
      updateMask: {
        fieldPaths,
      },
      currentDocument: op.preconditionUpdateTime
        ? { updateTime: op.preconditionUpdateTime }
        : { exists: true },
      ...(tsFields.length > 0
        ? {
            updateTransforms: tsFields.map((fieldPath) => ({
              fieldPath,
              setToServerValue: 'REQUEST_TIME',
            })),
          }
        : {}),
    };
  });

  const url = `${getFirestoreRestBaseUrl()}/documents:commit`;
  const res = await fetchFirestore(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ writes }),
  });

  if (!res.ok) {
    throw await parseFirestoreError(res);
  }
}

export async function deleteFirestoreDocument(
  idToken: string,
  collection: string,
  docId: string
): Promise<boolean> {
  const url = `${getFirestoreRestBaseUrl()}/documents/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
  const res = await fetchFirestore(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 404) {
    return false;
  }
  if (!res.ok) {
    throw await parseFirestoreError(res);
  }
  return true;
}
