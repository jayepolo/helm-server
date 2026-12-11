import { APP_VERSION } from "@/lib/app-version";

// Read per request: CI's staging wait polls this for the new version.
export const dynamic = "force-dynamic";

// Unauthenticated on purpose (OPS-04): the Docker HEALTHCHECK and CI call it.
// It reports the build only, and says nothing about the data.
export function GET() {
  return Response.json({ status: "ok", version: APP_VERSION });
}
