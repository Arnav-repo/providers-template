import { ProviderContext, SettingsField } from "../types";
import { defaultConfig } from "./config";
import { NEW_SOURCE_URL_KEY, syncSources } from "./lib/sources";

export const getSettingsSchema = async function ({
  providerContext,
}: {
  providerContext: ProviderContext;
}): Promise<SettingsField[]> {
  const savedSources = await syncSources(providerContext);

  const fields: SettingsField[] = [
    {
      key: NEW_SOURCE_URL_KEY,
      type: "text",
      label: "➕ Add Source URL (Nuvio / Stremio)",
      description:
        "Paste any Nuvio manifest.json, direct .js plugin URL, or Stremio addon URL and tap Save. Auto-detected!",
      placeholder: "https://example.com/manifest.json",
      defaultValue: "",
    },
  ];

  for (const source of savedSources) {
    const badge =
      source.kind === "stremio-addon"
        ? "⚡ [Stremio]"
        : source.kind === "nuvio-plugin"
          ? "🔌 [JS Plugin]"
          : "✅ [Nuvio]";
    fields.push({
      key: source.id,
      type: "text",
      label: `${badge} ${source.name}`,
      description:
        "Edit URL, clear it, write DELETE, or turn ON the Delete toggle below to remove.",
      defaultValue: source.url,
    });
    fields.push({
      key: `${source.id}_delete`,
      type: "toggle",
      label: `🗑️ Delete ${source.name}`,
      description: `Turn ON and tap Save to remove ${source.name}.`,
      defaultValue: false,
    });
  }

  fields.push(
    {
      key: "NUVIO_MANIFEST_URL",
      type: "text",
      label: "Default Nuvio Manifest URL",
      description: "Primary Nuvio repository manifest.json URL",
      placeholder: "https://raw.githubusercontent.com/user/repo/main/manifest.json",
      defaultValue: defaultConfig.NUVIO_MANIFEST_URL,
    },
    {
      key: "NUVIO_PLUGIN_URLS",
      type: "text",
      label: "Extra Direct Nuvio Plugin URLs",
      description: "Optional comma-separated list of direct Nuvio .js plugin URLs",
      placeholder: "https://example.com/plugin1.js, https://example.com/plugin2.js",
      defaultValue: defaultConfig.NUVIO_PLUGIN_URLS.join(", "),
    },
    {
      key: "ENABLED_PLUGINS",
      type: "text",
      label: "Enabled Plugins Filter",
      description: "Optional comma-separated plugin IDs/names to run (empty = all)",
      placeholder: "esvyl, evyrith, rynara, sylphera, hexion",
      defaultValue: defaultConfig.ENABLED_PLUGINS.join(", "),
    },
    {
      key: "PLUGIN_TIMEOUT_MS",
      type: "number",
      label: "Plugin Timeout (ms)",
      description: "Maximum wait time per plugin/addon",
      defaultValue: defaultConfig.PLUGIN_TIMEOUT_MS,
      min: 2000,
      max: 60000,
    },
    {
      key: "LOAD_ALL_SERVERS",
      type: "toggle",
      label: "Load All Servers Before Playing",
      description: "Wait for all plugins to finish (slower start, more servers on first open)",
      defaultValue: defaultConfig.LOAD_ALL_SERVERS,
    },
    {
      key: "INCLUDE_BUNDLED_PLUGINS",
      type: "toggle",
      label: "Run Bundled Local Plugins",
      description: "Execute Hermes-safe plugins bundled at build time",
      defaultValue: defaultConfig.INCLUDE_BUNDLED_PLUGINS,
    },
    {
      key: "ALLOW_DYNAMIC_EXEC",
      type: "toggle",
      label: "Allow Dynamic Remote Plugins",
      description: "Load remote manifest/URL plugins at runtime",
      defaultValue: defaultConfig.ALLOW_DYNAMIC_EXEC,
    },
    {
      key: "TMDB_API_KEY",
      type: "text",
      label: "TMDB API Key (Optional)",
      description: "Optional fallback key; leave empty to use keyless Cinemeta lookup",
      placeholder: "",
      defaultValue: defaultConfig.TMDB_API_KEY,
    },
  );

  return fields;
};
