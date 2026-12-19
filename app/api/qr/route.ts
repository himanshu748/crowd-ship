import QRCode from "qrcode";
import { z } from "zod";
import { jsonError, withApiErrors } from "@/lib/api";

export const dynamic = "force-dynamic";

const QrQuerySchema = z.object({
  text: z.string().trim().min(1).max(500),
});

/** GET /api/qr?text=<url> → PNG QR code for the join link. */
export const GET = withApiErrors(async (request: Request) => {
  const parsed = QrQuerySchema.safeParse({
    text: new URL(request.url).searchParams.get("text") ?? "",
  });
  if (!parsed.success) {
    return jsonError("Provide a text value under 500 characters", 400);
  }

  try {
    const png = await QRCode.toBuffer(parsed.data.text, {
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
    return jsonError("Could not generate QR code", 500);
  }
});
