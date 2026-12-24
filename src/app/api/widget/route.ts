import { NextResponse, type NextRequest } from "next/server";
import { loadFinance } from "@/lib/data";
import { verifyWidgetKey } from "@/lib/session";

/**
 * Read-only figures for the iPhone widget (Scriptable). It can't keep the login cookie, so it sends the widget key
 * as `Authorization: Bearer <key>`; proxy.ts lets this one path through and the key is checked here.
 */
export async function GET(request: NextRequest) {
  const key = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!verifyWidgetKey(key)) return NextResponse.json({ error: "Clave incorrecta" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const f = await loadFinance();
  return NextResponse.json(f.widgetSummary(), { headers: { "Cache-Control": "no-store" } });
}
