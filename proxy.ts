import { NextRequest, NextResponse } from "next/server";

const MOBILE_USER_AGENT = /Android|iPhone|iPad|iPod|IEMobile|Opera Mini|Mobile/i;

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const userAgent = request.headers.get("user-agent") || "";

  // /tools no tiene equivalente en la UI movil: se sirve tal cual en cualquier dispositivo.
  // /ritmo tiene su propia version tactil (pista en perspectiva) y se sirve tal cual:
  // asi los enlaces de sala compartidos desde PC entran directos a la sala.
  if (
    !MOBILE_USER_AGENT.test(userAgent) ||
    pathname === "/mobile" ||
    pathname === "/ritmo" ||
    pathname.startsWith("/offline") ||
    pathname.startsWith("/tools") ||
    pathname.startsWith("/recommendation/")
  ) {
    return NextResponse.next();
  }

  const url = request.nextUrl.clone();
  url.pathname = "/mobile";

  if (pathname.startsWith("/playlist/")) {
    url.searchParams.set("playlist", decodeURIComponent(pathname.slice("/playlist/".length)));
    url.searchParams.set("kind", "global");
  } else if (pathname.startsWith("/user-playlist/")) {
    url.searchParams.set("playlist", decodeURIComponent(pathname.slice("/user-playlist/".length)));
    url.searchParams.set("kind", "private");
  } else if (pathname.startsWith("/album/")) {
    url.searchParams.set("playlist", decodeURIComponent(pathname.slice("/album/".length)));
    url.searchParams.set("kind", "album");
  } else if (pathname === "/radio") {
    url.searchParams.set("tab", "radio");
  } else if (pathname === "/login" || pathname === "/perfil") {
    url.searchParams.set("tab", "account");
  }

  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next|__/|api|brand|song-icons|advanced-covers|favicon.ico|manifest.json|.*\\..*).*)"],
};
