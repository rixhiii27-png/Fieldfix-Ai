import type { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { firebaseServerConfig, isFirebaseServerConfigured } from '../firebaseConfig.ts';

export interface AuthenticatedFirebaseUser {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  idToken: string;
}

declare global {
  namespace Express {
    interface Request {
      firebaseUser?: AuthenticatedFirebaseUser;
    }
  }
}

const FIREBASE_JWKS_URI = new URL(
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
);

const firebaseJwks = createRemoteJWKSet(FIREBASE_JWKS_URI);

export async function verifyFirebaseIdToken(idToken: string): Promise<AuthenticatedFirebaseUser> {
  const projectId = firebaseServerConfig.projectId;
  if (!projectId) {
    throw new Error('Firebase projectId is not configured on the server.');
  }

  const { payload } = await jwtVerify(idToken, firebaseJwks, {
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
    algorithms: ['RS256'],
  });

  const uid = typeof payload.sub === 'string' && payload.sub.trim() ? payload.sub.trim() : '';
  if (!uid) {
    throw new Error('Token subject (uid) is missing.');
  }

  const email = typeof payload.email === 'string' ? payload.email : '';
  const displayName =
    typeof payload.name === 'string' && payload.name.trim()
      ? payload.name.trim()
      : email.split('@')[0] || 'FieldFix Operator';
  const emailVerified = payload.email_verified === true;

  return {
    uid,
    email,
    displayName,
    emailVerified,
    idToken,
  };
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const parts = header.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') return null;
  return parts[1].trim() || null;
}

export async function requireFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!isFirebaseServerConfigured()) {
    res.status(503).json({
      error: {
        code: 'FIREBASE_NOT_CONFIGURED',
        message: 'Firebase project configuration is missing on the server.',
      },
    });
    return;
  }

  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Authentication required. Include a valid Firebase ID token in Authorization: Bearer <token>.',
      },
    });
    return;
  }

  try {
    const user = await verifyFirebaseIdToken(token);
    if (!user.emailVerified) {
      res.status(403).json({
        error: {
          code: 'EMAIL_NOT_VERIFIED',
          message: 'Verified email address is required to access protected FieldFix AI records.',
        },
      });
      return;
    }

    req.firebaseUser = user;
    next();
  } catch {
    res.status(401).json({
      error: {
        code: 'INVALID_TOKEN',
        message: 'Invalid or expired Firebase authentication token.',
      },
    });
  }
}
