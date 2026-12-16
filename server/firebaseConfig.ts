import fs from 'fs';
import path from 'path';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
  authDomain?: string;
}

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  let fileConfig: Partial<FirebaseAppletConfig> = {};

  if (fs.existsSync(configPath)) {
    try {
      const raw = fs.readFileSync(configPath, 'utf-8');
      fileConfig = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
    } catch (err) {
      console.error('Failed to parse firebase-applet-config.json:', err);
    }
  }

  const projectId = (process.env.FIREBASE_PROJECT_ID || fileConfig.projectId || '').trim();
  const firestoreDatabaseId = (
    process.env.FIREBASE_DATABASE_ID ||
    fileConfig.firestoreDatabaseId ||
    '(default)'
  ).trim();

  if (!projectId) {
    console.warn('Firebase projectId is not configured in firebase-applet-config.json or env.');
  }

  return {
    projectId,
    firestoreDatabaseId,
    authDomain: fileConfig.authDomain,
  };
}

export const firebaseServerConfig = loadFirebaseAppletConfig();

export function getFirestoreRestBaseUrl(): string {
  const { projectId, firestoreDatabaseId } = firebaseServerConfig;
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(firestoreDatabaseId)}`;
}

export function isFirebaseServerConfigured(): boolean {
  return Boolean(firebaseServerConfig.projectId && firebaseServerConfig.firestoreDatabaseId);
}
