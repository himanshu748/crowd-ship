import { NextResponse } from "next/server";
import QRCode from "qrcode";

export const dynamic = "force-dynamic";

/** GET /api/qr?text=<url> → PNG QR code for the join link. */
export async function GET(request: Request) {
  const text = new URL(request.url).searchParams.get("text")?.trim() ?? "";
  if (!text || text.length > 500) {
    return NextResponse.json(
      { error: "Provide a text value under 500 characters" },
      { status: 400 },
    );
  }

  try {
    const png = await QRCode.toBuffer(text, {
      type: "png",
      width: 320,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#070a14ff", light: "#ffffffff" },
    });
    return new Response(new Uint8Array(png), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch {
    return NextResponse.json({ error: "Could not generate QR code" }, { status: 500 });
  }
}
