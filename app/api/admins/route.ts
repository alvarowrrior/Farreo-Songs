import { lookup } from "node:dns/promises";
import { NextResponse } from "next/server";
import { MUSIC_API_URL } from "@/lib/radioApi";

export const dynamic = "force-dynamic";

// Solo el servidor de música puede leer la lista: a cualquier otro se le niega,
// para no publicar los correos de los administradores.
async function isMusicServer(request: Request) {
  const ip = request.headers.get("x-real-ip")
    || request.headers.get("x-forwarded-for")?.split(",")[0].trim();
  if (!ip) return false;
  try {
    const addresses = await lookup(new URL(MUSIC_API_URL).hostname, { all: true });
    return addresses.some(({ address }) => address === ip);
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  if (!(await isMusicServer(request))) {
    return NextResponse.json({ error: "No disponible." }, { status: 403 });
  }

  const emails = (process.env.NEXT_PUBLIC_ADMIN_EMAILS || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

  return NextResponse.json({ emails });
}
