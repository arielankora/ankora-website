import { INDEXNOW_KEY } from "@/lib/indexnow";

// The IndexNow key file, at the keyLocation every submission names
// (lib/indexnow.ts). A static folder name, so it wins over app/[locale].
export const dynamic = "force-static";

export function GET() {
  return new Response(INDEXNOW_KEY, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}
