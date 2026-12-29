import { ADMIN_SESSION_COOKIE, isAllowedAdminOrigin, verifyAdminSessionToken } from "./admin-token";
import { getEnvVar } from "./db";
import {
  getDriveFileMetadataReadOnly,
  getDriveIntegrationConfig,
  isDriveId,
  streamDriveFileReadOnly,
} from "./drive-integration-server";
import { inferDownloadContentType, sanitizeDownloadFilename } from "./download-url";

function parseCookieHeader(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  const parts = header.split(";");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return undefined;
}

/**
 * Passcode-session-gated Drive stream proxy for Admin → Sync resources.
 * Streams live Google Drive tree files (including newly uploaded files not yet
 * in the static catalog and Drive shortcut targets) plus admin-linked Extra
 * Drive Subfolder URLs without loosening `/api/resources/download`.
 */
export async function handleAdminSyncDownload(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: { allow: "GET, HEAD" },
    });
  }

  if (
    !isAllowedAdminOrigin(
      request.headers.get("origin"),
      request.headers.get("host"),
      request.headers.get("x-forwarded-host"),
    )
  ) {
    return new Response("Forbidden origin", {
      status: 403,
      headers: { "cache-control": "no-store" },
    });
  }

  const secret =
    getEnvVar("ADMIN_SESSION_SECRET")?.trim() || getEnvVar("ADMIN_PASSCODE")?.trim() || "";
  const cookieToken = parseCookieHeader(request.headers.get("cookie"), ADMIN_SESSION_COOKIE);
  if (!secret || !(await verifyAdminSessionToken(cookieToken, secret))) {
    return new Response("Unauthorized", {
      status: 401,
      headers: { "cache-control": "no-store" },
    });
  }

  const url = new URL(request.url);
  const fileId = url.searchParams.get("id")?.trim() ?? "";
  if (!isDriveId(fileId)) {
    return new Response("Invalid Drive file ID", {
      status: 400,
      headers: { "cache-control": "no-store" },
    });
  }

  const config = await getDriveIntegrationConfig();
  if (!config) {
    return new Response("Drive integration is not configured.", {
      status: 503,
      headers: { "cache-control": "no-store" },
    });
  }

  try {
    const meta = await getDriveFileMetadataReadOnly(config, fileId, true);
    if (!meta || meta.trashed) {
      return new Response("File not found", {
        status: 404,
        headers: { "cache-control": "no-store" },
      });
    }

    if (
      meta.mimeType?.startsWith("application/vnd.google-apps.") &&
      meta.mimeType !== "application/vnd.google-apps.shortcut"
    ) {
      return new Response("Google Workspace document cannot be downloaded as raw binary.", {
        status: 422,
        headers: { "cache-control": "no-store" },
      });
    }

    const upstream = await streamDriveFileReadOnly(
      config,
      fileId,
      request.method === "HEAD" ? "HEAD" : "GET",
      undefined,
      true,
    );
    if (!upstream.ok) {
      const mappedStatus =
        upstream.status === 404 || upstream.status === 429 || upstream.status === 503
          ? upstream.status
          : 502;
      return new Response(`Drive download failed (HTTP ${upstream.status}).`, {
        status: mappedStatus,
        headers: { "cache-control": "no-store" },
      });
    }

    const safeName = sanitizeDownloadFilename(meta.name, "resource");
    const contentType = inferDownloadContentType(safeName, upstream.headers.get("content-type"));
    const headers = new Headers({
      "content-type": contentType,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    });
    const contentLength = upstream.headers.get("content-length") ?? meta.size;
    if (contentLength) {
      headers.set("content-length", String(contentLength));
    }

    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: 200,
      headers,
    });
  } catch (error) {
    return new Response(
      error instanceof Error ? error.message : "Could not stream Drive file.",
      {
        status: 502,
        headers: { "cache-control": "no-store" },
      },
    );
  }
}
