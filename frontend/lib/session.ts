// Sign-in cookies on the frontend's own domain. The backend never reads them: every API call sends the token as a
// Bearer header, and the backend checks it. They let the proxy redirect before a page renders, and let the server
// draw the right sidebar on the first paint.
export const SESSION_COOKIE = "cortexai-session"; // the session token
export const USER_COOKIE = "cortexai-user"; // name, email and owner flag, for display only

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  is_admin: boolean;
}

export const PUBLIC_PATHS = ["/login", "/register", "/forgot-password", "/reset-password"];
/** App-wide pages only the workspace owner may open; the backend refuses everyone else anyway. */
// Settings is open to everyone for the Account section; its AI section and API stay owner-only.
export const ADMIN_PATHS = ["/users", "/database"];

export const isAdminPath = (pathname: string) => ADMIN_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));

export function parseUser(raw: string | undefined | null): SessionUser | null {
  if (!raw) return null;
  for (const text of [raw, safeDecode(raw)]) {
    try {
      const user = JSON.parse(text);
      if (typeof user?.email === "string") return user as SessionUser;
    } catch {
      // try the next form
    }
  }
  return null;
}

function safeDecode(raw: string) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
