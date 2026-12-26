import {
  buildContentDispositionAttachment,
  buildDriveDownloadUpstreamUrl,
  extractDriveConfirmToken,
  inferDownloadContentType,
  isValidDriveFileId,
  sanitizeDownloadFilename,
} from "./download-url";
import { RateLimiter } from "./rate-limit";
import { resolveFileMetadata } from "./resource-lookup-server";

const DOWNLOAD_WINDOW_MS = 10 * 60 * 1000;
const MAX_DOWNLOADS_PER_IP = 60;
const downloadLimiter = new RateLimiter();

function readRequestIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip");
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return "unknown";
}

function isDriveHtmlInterstitial(contentType: string | null, filename: string): boolean {
  const ct = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  return ct === "text/html" && !filename.toLowerCase().endsWith(".html");
}

function buildDownloadResponseHeaders(
  filename: string,
  upstreamHeaders: Headers,
): Headers {
  const headers = new Headers();
  headers.set("Content-Type", inferDownloadContentType(filename, upstreamHeaders.get("content-type")));
  headers.set("Content-Disposition", buildContentDispositionAttachment(filename));
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Cache-Control", "private, max-age=300");

  const contentLength = upstreamHeaders.get("content-length");
  if (contentLength && /^\d+$/.test(contentLength)) {
    headers.set("Content-Length", contentLength);
  }
  const acceptRanges = upstreamHeaders.get("accept-ranges");
  if (acceptRanges) {
    headers.set("Accept-Ranges", acceptRanges);
  }
  const lastModified = upstreamHeaders.get("last-modified");
  if (lastModified) {
    headers.set("Last-Modified", lastModified);
  }
  return headers;
}

/**
 * Handles `GET`/`HEAD /api/resources/download?id=<driveId>` directly in
 * `src/server.ts`. Streams only indexed catalog files as attachments from our
 * own origin so Android browsers download directly instead of opening the
 * Google Drive app.
 */
export async function handleResourceDownload(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: { allow: "GET, HEAD" },
    });
  }

  const url = new URL(request.url);
  const rawId = url.searchParams.get("id")?.trim() ?? "";
  if (!isValidDriveFileId(rawId)) {
    return new Response("Invalid file id", { status: 400 });
  }

  const ip = readRequestIp(request);
  const rate = downloadLimiter.hit(`download|${ip}`, {
    max: MAX_DOWNLOADS_PER_IP,
    windowMs: DOWNLOAD_WINDOW_MS,
  });
  if (rate.limited) {
    return new Response("Too many download requests. Please try again shortly.", {
      status: 429,
      headers: { "retry-after": "60" },
    });
  }

  const metadata = await resolveFileMetadata(rawId);
  if (!metadata) {
    return new Response("Resource not found", { status: 404 });
  }

  const safeFilename = sanitizeDownloadFilename(metadata.name);

  try {
    let upstream = await fetch(buildDriveDownloadUpstreamUrl(rawId), {
      method: request.method,
      redirect: "follow",
    });

    if (request.method === "GET" && isDriveHtmlInterstitial(upstream.headers.get("content-type"), safeFilename)) {
      const html = await upstream.text();
      const tokens = extractDriveConfirmToken(html);
      if (tokens?.confirm || tokens?.uuid) {
        const retryUrl = new URL(buildDriveDownloadUpstreamUrl(rawId, tokens.confirm));
        if (tokens.uuid) retryUrl.searchParams.set("uuid", tokens.uuid);
        upstream = await fetch(retryUrl.toString(), {
          method: "GET",
          redirect: "follow",
        });
      } else {
        return new Response("Unable to download this file directly right now.", { status: 502 });
      }
    }

    if (!upstream.ok) {
      return new Response("Upstream file download failed", { status: 502 });
    }

    if (isDriveHtmlInterstitial(upstream.headers.get("content-type"), safeFilename)) {
      return new Response("Google Drive returned a warning page instead of the file.", { status: 502 });
    }

    const headers = buildDownloadResponseHeaders(safeFilename, upstream.headers);
    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: 200,
      headers,
    });
  } catch (err) {
    console.error("Resource download proxy failed:", err);
    return new Response("Download proxy error", { status: 502 });
  }
}
