const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
}

Deno.serve(async request => {
    if (request.method === "OPTIONS") {
        return new Response("ok", { headers: corsHeaders });
    }
    if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed." }, 405);
    }

    let body;
    try {
        body = await request.json();
    } catch {
        return jsonResponse({ error: "Invalid JSON body." }, 400);
    }

    const query = typeof body?.query === "string" ? body.query.trim() : "";
    if (query.length < 3 || query.length > 100) {
        return jsonResponse({ error: "Query must contain 3 to 100 characters." }, 400);
    }

    const url = new URL("https://api.jikan.moe/v4/anime");
    url.search = new URLSearchParams({ q: query, limit: "5", sfw: "true" }).toString();

    try {
        const upstream = await fetch(url, {
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(12000)
        });
        if (!upstream.ok) {
            console.error("Jikan API returned an error.", upstream.status);
            return jsonResponse(
                { error: "The Jikan catalog returned an error." },
                upstream.status === 429 ? 429 : 502
            );
        }

        const result = await upstream.json();
        if (!result || !Array.isArray(result.data)) {
            console.error("Jikan API returned an invalid response.");
            return jsonResponse({ error: "The Jikan catalog returned an invalid response." }, 502);
        }
        return jsonResponse(result);
    } catch (error) {
        console.error("Could not reach the Jikan API.", error);
        return jsonResponse({ error: "Could not reach the Jikan catalog." }, 502);
    }
});
