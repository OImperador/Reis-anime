import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [indexHtml, configSource] = await Promise.all([
    readFile(join(root, "index.html"), "utf8"),
    readFile(join(root, "supabase-config.js"), "utf8")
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

if (issues.length) {
    issues.forEach(issue => console.error(`Validation failed: ${issue}`));
    process.exitCode = 1;
} else {
    console.log("Static site and public Supabase configuration are ready.");
}
