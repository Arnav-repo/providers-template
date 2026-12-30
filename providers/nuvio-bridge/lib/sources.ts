import { ProviderContext, Stream } from "../../types";
import { mapNuvioStreamsToVega } from "./mapper";
import { BridgeMediaType, isValidHttpUrl } from "./metadata";

export type BridgeSourceKind = "nuvio-manifest" | "nuvio-plugin" | "stremio-addon";

export interface BridgeSourceItem {
  id: string;
  url: string;
  name: string;
  kind: BridgeSourceKind;
}

const SOURCES_LIST_KEY = "nuvio_bridge_sources_v1";
export const NEW_SOURCE_URL_KEY = "NEW_SOURCE_URL";

export function normalizeBaseUrl(url: string): string {
  return String(url || "")
    .trim()
    .replace(/\/manifest\.json(\?.*)?$/i, "")
    .replace(/\/+$/, "");
}

function normalizeDedupKey(url: string): string {
  return String(url || "")
    .trim()
    .replace(/\/+$/, "")
    .toLowerCase();
}

function makeSourceId(): string {
  return `src_${Date.now().toString(36)}_${Math.floor(Math.random() * 10000).toString(36)}`;
}

function guessNameFromUrl(url: string): string {
  try {
    const clean = url.replace(/^https?:\/\//i, "");
    const host = clean.split("/")[0];
    return host || "Source";
  } catch {
    return "Source";
  }
}

export function classifyManifestData(data: any): BridgeSourceKind | null {
  if (!data) return null;
  if (Array.isArray(data)) return "nuvio-manifest";
  if (typeof data !== "object") return null;

  if (
    Array.isArray(data.scrapers) ||
    Array.isArray(data.providers) ||
    Array.isArray(data.plugins)
  ) {
    return "nuvio-manifest";
  }

  // Standard Stremio addon manifest detection
  if (Array.isArray(data.resources)) {
    const hasStream = data.resources.some((r: any) =>
      typeof r === "string"
        ? r === "stream"
        : r && typeof r === "object" && r.name === "stream",
    );
    if (hasStream) return "stremio-addon";
  }
  if (typeof data.id === "string" && (Array.isArray(data.catalogs) || Array.isArray(data.types))) {
    return "stremio-addon";
  }

  return null;
}

export async function inspectAndClassifySource(
  rawUrl: string,
  providerContext: ProviderContext,
): Promise<{ kind: BridgeSourceKind; name: string }> {
  const url = rawUrl.trim();
  const lowerClean = url.toLowerCase().split(/[?#]/)[0];

  if (/\.c?js$/i.test(lowerClean) || /\.mjs$/i.test(lowerClean)) {
    const file = lowerClean.split("/").pop() || "plugin";
    return {
      kind: "nuvio-plugin",
      name: file.replace(/\.(c?js|mjs)$/i, ""),
    };
  }

  // Try fetching manifest URL directly or `<base>/manifest.json`
  const candidates = /\/manifest\.json(\?.*)?$/i.test(url)
    ? [url]
    : [url, `${normalizeBaseUrl(url)}/manifest.json`];

  for (const candidate of candidates) {
    try {
      const res = await providerContext.axios.get(candidate, {
        headers: { ...providerContext.commonHeaders, Accept: "application/json" },
        timeout: 8000,
        validateStatus: () => true,
      });
      if (res.status < 200 || res.status >= 300) continue;
      const data =
        typeof res.data === "string" ? JSON.parse(res.data) : res.data;
      const detected = classifyManifestData(data);
      if (detected) {
        const name =
          typeof data?.name === "string" && data.name.trim()
            ? data.name.trim()
            : guessNameFromUrl(url);
        return { kind: detected, name };
      }
    } catch {
      // Try next candidate
    }
  }

  // Default fallback if remote manifest couldn't be probed (e.g., temporary timeout)
  return {
    kind: "nuvio-manifest",
    name: guessNameFromUrl(url),
  };
}

/**
 * Sync saved multi-source list in kvStore (inspired by BhuwanManithia/vega-providers):
 * - Promotes NEW_SOURCE_URL box with auto-detection (Nuvio manifest / .js plugin / Stremio addon)
 * - Handles per-item Delete toggle, DELETE text, or cleared input box
 * - Deduplicates URLs cleanly
 */
export async function syncSources(
  providerContext: ProviderContext,
): Promise<BridgeSourceItem[]> {
  const kvStore = providerContext?.kvStore;
  if (!kvStore || typeof kvStore.get !== "function") return [];

  let list: BridgeSourceItem[] = [];
  try {
    const raw = await kvStore.get<string | BridgeSourceItem[]>(SOURCES_LIST_KEY);
    if (Array.isArray(raw)) {
      list = raw.filter(
        (item) => item && typeof item.url === "string" && isValidHttpUrl(item.url),
      );
    } else if (typeof raw === "string" && raw.trim()) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed.filter(
          (item) => item && typeof item.url === "string" && isValidHttpUrl(item.url),
        );
      }
    }
  } catch {
    list = [];
  }

  // Promote NEW_SOURCE_URL input box if user pasted a new URL and tapped Save
  try {
    const newUrl = String((await kvStore.get<string>(NEW_SOURCE_URL_KEY)) || "").trim();
    if (isValidHttpUrl(newUrl)) {
      const key = normalizeDedupKey(newUrl);
      if (!list.some((item) => normalizeDedupKey(item.url) === key)) {
        const info = await inspectAndClassifySource(newUrl, providerContext);
        list.push({
          id: makeSourceId(),
          url: newUrl,
          name: info.name,
          kind: info.kind,
        });
      }
      await kvStore.set(NEW_SOURCE_URL_KEY, "");
    }
  } catch {
    // ignore kvStore errors
  }

  // Process per-source edit / delete actions
  const updated: BridgeSourceItem[] = [];
  for (const item of list) {
    try {
      const delFlag = await kvStore.get<boolean>(`${item.id}_delete`);
      if (delFlag === true) {
        await kvStore.set(`${item.id}_delete`, false);
        await kvStore.set(item.id, "");
        continue;
      }

      const fieldVal = await kvStore.get<string>(item.id);
      if (typeof fieldVal === "string") {
        const trimmed = fieldVal.trim();
        if (!trimmed || /^(delete|del|remove)$/i.test(trimmed)) {
          await kvStore.set(item.id, "");
          continue;
        }
        if (isValidHttpUrl(trimmed) && normalizeDedupKey(trimmed) !== normalizeDedupKey(item.url)) {
          const info = await inspectAndClassifySource(trimmed, providerContext);
          updated.push({
            ...item,
            url: trimmed,
            name: info.name,
            kind: info.kind,
          });
          continue;
        }
      }
    } catch {
      // keep existing entry if kvStore read fails
    }
    updated.push(item);
  }

  // Deduplicate by normalized URL
  const seen = new Set<string>();
  const finalList = updated.filter((item) => {
    const key = normalizeDedupKey(item.url);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  try {
    await kvStore.set(SOURCES_LIST_KEY, JSON.stringify(finalList));
  } catch {
    // ignore persist errors
  }

  return finalList;
}

/**
 * Fetch streams from a Stremio HTTP addon in a single request (cloud-scraped,
 * typically < 1-2s on mobile!). Maps through the same Vega Stream[] normalizer.
 */
export async function fetchStremioAddonStreams(
  addon: BridgeSourceItem,
  mediaType: BridgeMediaType,
  tmdbId: string,
  imdbId: string,
  season: number | null,
  episode: number | null,
  timeoutMs: number,
  providerContext: ProviderContext,
  _signal?: AbortSignal,
  isDownload?: boolean,
): Promise<Stream[]> {
  const baseUrl = normalizeBaseUrl(addon.url);
  if (!baseUrl) return [];

  const stremioType = mediaType === "tv" ? "series" : "movie";
  const baseId = imdbId && /^tt\d+$/i.test(imdbId) ? imdbId : `tmdb:${tmdbId}`;
  const streamId =
    mediaType === "tv" ? `${baseId}:${season ?? 1}:${episode ?? 1}` : baseId;
  const streamUrl = `${baseUrl}/stream/${stremioType}/${encodeURIComponent(streamId)}.json`;

  const reqConfig: any = {
    url: streamUrl,
    method: "GET",
    headers: {
      ...providerContext.commonHeaders,
      Accept: "application/json",
    },
    timeout: timeoutMs,
    validateStatus: () => true,
  };

  const axios = providerContext.axios;
  const res =
    typeof axios.request === "function"
      ? await axios.request(reqConfig)
      : typeof axios === "function"
        ? await (axios as any)(reqConfig)
        : await (axios as any).get(streamUrl, reqConfig);

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status}`);
  }

  const data = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
  const rawStreams = Array.isArray(data?.streams) ? data.streams : [];
  return mapNuvioStreamsToVega(addon.name || "Stremio", rawStreams, isDownload);
}
