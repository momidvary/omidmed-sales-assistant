import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabasePublishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabasePublishableKey) {
    return supabaseResponse;
  }

  const supabase = createServerClient(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        supabaseResponse = NextResponse.next({ request });

        cookiesToSet.forEach(({ name, value, options }) => {
          supabaseResponse.cookies.set(name, value, options);
        });
      },
    },
  });

  // Keep this call immediately after creating the client. It validates and
  // refreshes the authentication session used by Server Components.
  const { data } = await supabase.auth.getClaims();
  const isAuthenticated = Boolean(data?.claims);
  const isLoginPage = request.nextUrl.pathname.startsWith("/login");
  const isAuthRoute = request.nextUrl.pathname.startsWith("/auth");
  // Machine endpoints with their own shared-secret check.
  const isHoloAgentRoute =
    request.nextUrl.pathname.startsWith("/api/holo-agent/") ||
    request.nextUrl.pathname === "/api/bank/sms" ||
    // Vercel Cron calls this with CRON_SECRET; people still need a session there.
    request.nextUrl.pathname === "/api/prospects/collect";

  if (
    !isAuthenticated &&
    !isLoginPage &&
    !isAuthRoute &&
    !isHoloAgentRoute
  ) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  // A dedicated workshop login has no team_members row or shared CRM access.
  if (data?.claims?.app_metadata?.workshop_only === true &&
      request.nextUrl.pathname !== "/auth/signout" && request.nextUrl.pathname !== "/workshop") {
    const response = NextResponse.redirect(new URL("/workshop", request.url), 303);
    for (const cookie of supabaseResponse.cookies.getAll()) response.cookies.set(cookie);
    return response;
  }

  if (isAuthenticated && isLoginPage) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
