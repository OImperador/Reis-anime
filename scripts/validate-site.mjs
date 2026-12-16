import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [indexHtml, configSource, scriptSource, styleSource, setupSql, checkSql, jikanFunction, supabaseConfig] = await Promise.all([
    readFile(join(root, "index.html"), "utf8"),
    readFile(join(root, "supabase-config.js"), "utf8"),
    readFile(join(root, "script.js"), "utf8"),
    readFile(join(root, "style.css"), "utf8"),
    readFile(join(root, "supabase-setup.sql"), "utf8"),
    readFile(join(root, "supabase-check.sql"), "utf8"),
    readFile(join(root, "supabase", "functions", "jikan-search", "index.ts"), "utf8"),
    readFile(join(root, "supabase", "config.toml"), "utf8")
]);
const issues = [];

function configValue(name) {
    const match = configSource.match(new RegExp(`${name}\\s*:\\s*["']([^"']+)["']`));
    return match?.[1] || "";
}

for (const filename of ["style.css", "script.js", "supabase-config.js"]) {
    if (!indexHtml.includes(filename)) issues.push(`index.html does not reference ${filename}.`);
}

const cssVersion = indexHtml.match(/style\.css\?v=([^"' ]+)/)?.[1];
const scriptVersion = indexHtml.match(/script\.js\?v=([^"' ]+)/)?.[1];
if (!cssVersion || !scriptVersion || cssVersion !== scriptVersion) {
    issues.push("CSS and JavaScript asset versions must both exist and match.");
}

const projectUrl = configValue("supabaseUrl");
const publicKey = configValue("supabaseAnonKey");
if (!projectUrl || !publicKey || /SEU-PROJETO|SUA_CHAVE/i.test(`${projectUrl} ${publicKey}`)) {
    issues.push("supabase-config.js must contain the configured project URL and public anon key.");
} else {
    try {
        const url = new URL(projectUrl);
        if (url.protocol !== "https:" || url.username || url.password) {
            issues.push("The Supabase project URL must use HTTPS and contain no embedded credentials.");
        }
        if (!indexHtml.includes(url.hostname)) {
            issues.push("The Supabase host must be allowed by the Content Security Policy in index.html.");
        }
    } catch {
        issues.push("The Supabase project URL in supabase-config.js is invalid.");
    }

    if (/service_role|sb_secret_/i.test(publicKey)) {
        issues.push("A service-role or secret key must never be published in supabase-config.js.");
    } else if (publicKey.startsWith("eyJ")) {
        try {
            const claims = JSON.parse(Buffer.from(publicKey.split(".")[1], "base64url").toString("utf8"));
            if (claims.role !== "anon") issues.push("The configured JWT key is not a public anon key.");
        } catch {
            issues.push("The configured Supabase JWT key is malformed.");
        }
    } else if (!publicKey.startsWith("sb_publishable_")) {
        issues.push("Use a Supabase anon JWT or publishable key in the browser.");
    }
}

if (!indexHtml.includes("https://api.jikan.moe")) {
    issues.push("The Jikan metadata API must be allowed by connect-src in index.html.");
}
if (!indexHtml.includes("https://kitsu.io") || !indexHtml.includes("https://graphql.anilist.co")) {
    issues.push("The Kitsu and AniList metadata APIs must be allowed by connect-src in index.html.");
}
if (!scriptSource.includes('functions.invoke("jikan-search"') ||
    !jikanFunction.includes("Deno.serve") ||
    !jikanFunction.includes("https://api.jikan.moe/v4/anime") ||
    !supabaseConfig.includes("[functions.jikan-search]") ||
    !supabaseConfig.includes("verify_jwt = true")) {
    issues.push("The Jikan search fallback must invoke the configured Supabase Edge Function.");
}

const requiredDatabaseFeatures = [
    "create table if not exists public.user_favorites",
    "create table if not exists public.anime_change_log",
    "create table if not exists public.anime_season_embeds",
    "alter table public.user_favorites enable row level security",
    "create policy \"public can read published animes\"",
    "create policy \"admins can read all animes\"",
    "create policy \"users can read their own favorites\"",
    "create policy \"admins can read anime change log\"",
    "create trigger animes_change_log",
    "create trigger anime_episodes_change_log",
    "create trigger anime_season_embeds_change_log",
    "create or replace function public.record_episode_progress",
    "check (provider in ('direct', 'google_drive', 'embed', 'telegram', 'embedmovies', 'vimeo'))",
    "create or replace function public.valid_episode_alternate_sources",
    "anime_episodes_alternate_sources_check",
    "anime_episodes_vimeo_url_check",
    "iframe_url ~* '^https://([a-z0-9-]+\\.)*(embedmovies\\.org|myembed\\.biz)(/|[?#]|$)'",
    "video_url ~* '^https://([a-z0-9-]+\\.)*(embedmovies\\.org|myembed\\.biz)(/|[?#]|$)'",
    "anime_episodes_embedmovies_url_check",
    "anime_season_embeds_iframe_url_check",
    'create policy "public can read published season embeds"'
];
const setupSqlLower = setupSql.toLowerCase();
for (const requirement of requiredDatabaseFeatures) {
    if (!setupSqlLower.includes(requirement)) {
        issues.push(`supabase-setup.sql is missing a required safety or feature check: ${requirement}.`);
    }
}
if (!/where\s+lower\s*\(\s*email\s*\)\s*=\s*lower\s*\(\s*'[^']+@[^']+'\s*\)/i.test(setupSql)) {
    issues.push("supabase-setup.sql must look up the administrator using a configured email address.");
}

const requiredFrontendFeatures = [
    'from("user_favorites")',
    'rpc("record_episode_progress"',
    'id="continueSection"',
    'id="animeAuditHistory"',
    'data-publish-anime',
    "admin-audit-button",
    'class="skip-link"',
    "scheduleAutomaticMetadataSearch",
    "exactAnimeMetadataMatches",
    "normalizeKitsuAnime",
    "normalizeAniListAnime",
    "searchKitsuMetadata",
    "searchAniListMetadata",
    'id="episodeSourcesList"',
    'id="playerSourceSelect"',
    "alternate_sources",
    "playbackSourcesForEpisode",
    "vimeoEmbedUrl",
    "Telegram não está mais disponível para novos episódios.",
    "telegramPostPath",
    "telegram-widget.js?1",
    'from("anime_season_embeds")',
    "embedMoviesUrl",
    "data-play-season-embed",
    "data-generate-season-episodes",
    "data-publish-season-episodes",
    "data-delete-season",
    "publishGeneratedSeasonEpisodes",
    "async function removeSeason(seasonNumber)",
    '.in("id", draftEpisodes.map(episode => episode.id))',
    "embedMoviesSeriesDetails",
    "embedMoviesEpisodeUrl",
    "https://*.embedmovies.org",
    "https://*.myembed.biz"
];
for (const requirement of requiredFrontendFeatures) {
    if (!scriptSource.includes(requirement) && !indexHtml.includes(requirement)) {
        issues.push(`The site is missing a required user feature or accessibility control: ${requirement}.`);
    }
}
const editableSourceProviders = scriptSource.match(/const editableEpisodeProviders = \[([\s\S]*?)\];/)?.[1] || "";
const bulkProviderAliases = scriptSource.match(/const providerAliases = \{([\s\S]*?)\};/)?.[1] || "";
if (/telegram/i.test(editableSourceProviders) || /telegram/i.test(bulkProviderAliases)) {
    issues.push("Telegram must not be offered as a new episode source.");
}
if (!styleSource.includes(":focus-visible") || !styleSource.includes("prefers-reduced-motion") ||
    !styleSource.includes("[hidden] { display: none !important; }")) {
    issues.push("style.css must retain keyboard focus, reduced-motion support, and semantic hidden states.");
}
if (!checkSql.includes("'Favorite and audit access policies'") ||
    !checkSql.includes("'Anime, episode, and season embed audit triggers'") ||
    !checkSql.includes("'EmbedMovies provider constraints'") ||
    !checkSql.includes("'Season embed URL constraint'") ||
    !checkSql.includes("'Audit log schema and write restrictions'")) {
    issues.push("supabase-check.sql must verify favorites access and admin audit triggers.");
}

if (issues.length) {
    issues.forEach(issue => console.error(`Validation failed: ${issue}`));
    process.exitCode = 1;
} else {
    console.log("Static site and public Supabase configuration are ready.");
}
