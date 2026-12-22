import { NextResponse, type NextRequest } from "next/server";
import { PUBLIC_PATHS, SESSION_COOKIE, USER_COOKIE, isAdminPath, parseUser } from "@/lib/session";

// Redirects before rendering, so a signed-out visitor never sees a private page flash. This only checks that a
// session cookie exists: the backend validates the token on every API call, and answers 401 if it has ended.
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const signedIn = request.cookies.has(SESSION_COOKIE);
  const isPublic = PUBLIC_PATHS.includes(pathname);

  if (!signedIn && !isPublic) {
    const login = new URL("/login", request.url);
    if (pathname !== "/") login.searchParams.set("next", pathname + search);
    return NextResponse.redirect(login);
  }
  if (signedIn && isPublic) return NextResponse.redirect(new URL("/dashboard", request.url));
  if (signedIn && isAdminPath(pathname) && !parseUser(request.cookies.get(USER_COOKIE)?.value)?.is_admin) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }
  return NextResponse.next();
}

export const config = {
  // Pages only: not Next's own files or static assets.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|txt|xml)$).*)"],
};
