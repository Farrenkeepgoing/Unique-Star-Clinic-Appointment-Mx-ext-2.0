import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
  signOut,
} from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

// Define required Google Workspace scopes (Google Sheets API only)
export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
];

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

const provider = new GoogleAuthProvider();
WORKSPACE_SCOPES.forEach((scope) => {
  provider.addScope(scope);
});

// Cache the access token in memory (never localStorage)
let cachedAccessToken: string | null = null;
// Deduplicate concurrent signInWithPopup calls to prevent auth/cancelled-popup-request
let inFlightSignIn: Promise<{ user: User; accessToken: string } | null> | null = null;

export const getCurrentUser = (): User | null => {
  return auth.currentUser;
};

export const getCachedAccessToken = (): string | null => {
  return cachedAccessToken;
};

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void,
  onUserChanged?: (user: User | null, token: string | null) => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
        if (onUserChanged) onUserChanged(user, cachedAccessToken);
      } else {
        // User is still authenticated in Firebase, but in-memory OAuth token needs renewal
        if (onUserChanged) onUserChanged(user, null);
        if (!inFlightSignIn && onAuthFailure) {
          onAuthFailure();
        }
      }
    } else {
      cachedAccessToken = null;
      if (onUserChanged) onUserChanged(null, null);
      if (onAuthFailure) onAuthFailure();
    }
  });
};

function mapGoogleSignInError(error: unknown): { dismissed: boolean; friendlyError: Error } {
  const errObj = error as { code?: string; message?: string; stack?: string } | null;
  const code = errObj?.code || '';
  const msg = String(errObj?.message || '');
  const stack = String(errObj?.stack || '');

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      dismissed: true,
      friendlyError: new Error('Google sign-in popup was closed before completing.'),
    };
  }

  if (code === 'auth/popup-blocked') {
    return {
      dismissed: false,
      friendlyError: new Error(
        'Sign-in popup was blocked by your browser. Please allow popups for this site or open the app in a new browser tab.'
      ),
    };
  }

  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return {
      dismissed: false,
      friendlyError: new Error(
        `This domain (${host}) is not authorized for Google Sign-In in Firebase Authentication.`
      ),
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      dismissed: false,
      friendlyError: new Error(
        'Network error while connecting to Google Sign-In. Please check your internet connection and try again.'
      ),
    };
  }

  if (
    code === 'auth/internal-error' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    msg.toLowerCase().includes('gapi') ||
    stack.includes('gapi_iframes')
  ) {
    return {
      dismissed: false,
      friendlyError: new Error(
        'Google Sign-In popup could not complete inside this embedded preview. Please allow popups/cross-site tracking in Safari or open the app in a new tab.'
      ),
    };
  }

  return {
    dismissed: false,
    friendlyError:
      error instanceof Error ? error : new Error('Google sign-in failed. Please try again.'),
  };
}

export const googleSignIn = async (): Promise<{ user: User; accessToken: string } | null> => {
  if (inFlightSignIn) {
    return inFlightSignIn;
  }

  inFlightSignIn = (async () => {
    try {
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Failed to get access token from Google authentication.');
      }

      cachedAccessToken = credential.accessToken;
      return { user: result.user, accessToken: cachedAccessToken };
    } catch (error: unknown) {
      const { dismissed, friendlyError } = mapGoogleSignInError(error);
      if (dismissed) {
        console.warn('Google sign-in dismissed:', (error as { code?: string })?.code || friendlyError.message);
        return null;
      }
      console.warn('Google sign-in warning:', (error as { code?: string })?.code || friendlyError.message);
      throw friendlyError;
    } finally {
      inFlightSignIn = null;
    }
  })();

  return inFlightSignIn;
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const logoutGoogle = async () => {
  await signOut(auth);
  cachedAccessToken = null;
};
