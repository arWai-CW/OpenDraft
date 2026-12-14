/**
 * LoginWall — the web app's sign-in gate.
 *
 * Web builds have no local storage: every project, script and setting lives
 * behind authenticated API endpoints, so an unsigned-in visitor can look at
 * an empty shell but do nothing with it. Upstream solved this per action —
 * the first failing request opened a login dialog the user could dismiss,
 * leaving them in the same dead shell. On a self-hosted server (the reason
 * this gate exists at all: one public instance, a handful of accounts) that
 * shell is pure confusion.
 *
 * So: on web, until the server has confirmed a session, the whole app sits
 * behind a login wall. The wall is the same CollabLoginDialog in standalone
 * dress — no cancel, no click-out — so registration-closed notices, device
 * challenges and password reset behave exactly as they do elsewhere.
 *
 * What stays reachable without an account, by design:
 *   /verify          — verifying an email is how a fresh account becomes usable
 *   /reset-password  — a forgotten password must be recoverable signed-out
 *   /read/:token     — reader copies are shared with people who have no account
 *
 * Deliberately NOT walled: Tauri builds (desktop/mobile carry real local
 * storage and sign-in is optional there) and the collab/join deep links
 * (their own token flow handles auth and opens the same dialog on failure).
 *
 * authVerified starts false every boot, so a signed-in user sees the wall for
 * the few hundred ms AuthBootstrap's /auth/me round trip takes. That flash is
 * accepted: the alternative (trusting localStorage) would flash the app at
 * signed-out visitors instead, which is the worse failure on a public server.
 */

import React from 'react';
import { useLocation } from 'react-router-dom';
import CollabLoginDialog from './CollabLoginDialog';
import { useSettingsStore } from '../stores/settingsStore';
import { isTauri } from '../services/platform';

/** Paths an unsigned-in visitor is allowed to use. */
function isPublicPath(pathname: string): boolean {
  return (
    pathname === '/verify' ||
    pathname === '/reset-password' ||
    pathname.startsWith('/read/')
  );
}

const LoginWall: React.FC = () => {
  const authVerified = useSettingsStore((s) => s.authVerified);
  const { pathname } = useLocation();

  // No wall outside the browser app: desktop and mobile have local storage,
  // where sign-in is an opt-in collaboration feature, not a gate.
  if (isTauri()) return null;
  if (isPublicPath(pathname)) return null;
  if (authVerified) return null;

  return (
    <CollabLoginDialog
      standalone
      onClose={() => { /* standalone: nothing closes the wall but signing in */ }}
      onSuccess={() => { /* authVerified flips in the same handler; nothing to do */ }}
    />
  );
};

export default LoginWall;
