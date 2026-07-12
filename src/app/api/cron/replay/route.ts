import { NextResponse } from "next/server";
import { forceReplay } from "@/lib/events/jetstream";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = request.headers.get("authorization");
    if (auth !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
  }
  const result = await forceReplay();
  return NextResponse.json({ ok: true, ...result });
}
