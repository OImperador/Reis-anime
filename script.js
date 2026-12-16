const FAVORITES_KEY = "reis-anime-favorites";
const PROGRESS_KEY = "reis-anime-progress";
const AVATAR_BUCKET = "reis-anime-avatars";
const CONFIG = window.REIS_ANIME_CONFIG || {};
const hasSupabaseConfig = Boolean(
    typeof CONFIG.supabaseUrl === "string" &&
    getSecureWebUrl(CONFIG.supabaseUrl) &&
    typeof CONFIG.supabaseAnonKey === "string" &&
    CONFIG.supabaseAnonKey &&
    !CONFIG.supabaseUrl.includes("SEU-PROJETO") &&
    !CONFIG.supabaseAnonKey.includes("SUA_CHAVE")
);

let supabaseClient = null;
let animes = [];
let isAdmin = false;
let currentUser = null;
let accountDialog = null;
let passwordRecoveryDialog = null;
let activeGenre = "Todos";
let searchTerm = "";
let activeAnime = null;
let activeEpisodeIndex = 0;
let activePlayingEpisode = null;
let activeEpisodeSources = [];
let activeEpisodeSource = null;
let activeEpisodeSourceIndex = 0;
let reopenAnimeAfterPlayer = false;
let profile = null;
let profileAvatarUrl = null;
let avatarPreviewUrl = null;
let watchHistory = [];
let watchedAnimeCount = 0;
let lastProgressSyncAt = 0;
let lastProgressLocalSaveAt = 0;
let progressSyncQueue = Promise.resolve();
let animeAuditRequestGeneration = 0;
let globalAuditRequestGeneration = 0;
let profileErrorMessage = "";
let rankToastTimer = null;

const RANKS = [
    { name: "Membro", threshold: 0 },
    { name: "Amador", threshold: 3 },
    { name: "Semipro", threshold: 20 },
    { name: "Profissa", threshold: 40 },
    { name: "Lenda", threshold: 60 },
    { name: "Quase Otaku", threshold: 80 },
    { name: "Otakeiro", threshold: 100 },
    { name: "Imperador animeiro", threshold: 500 }
];

function readStorage(key, fallback) {
    try {
        const value = localStorage.getItem(key);
        return value ? JSON.parse(value) : fallback;
    } catch (error) {
        console.error(`Nao foi possivel ler os dados locais (${key}).`, error);
        return fallback;
    }
}

const savedFavorites = readStorage(FAVORITES_KEY, []);
let favorites = new Set(Array.isArray(savedFavorites) ? savedFavorites : []);

const elements = {
    grid: document.querySelector("#animeGrid"),
    ranking: document.querySelector("#rankingList"),
    empty: document.querySelector("#emptyState"),
    search: document.querySelector("#searchInput"),
    favoriteCount: document.querySelector("#favoriteCount"),
    modal: document.querySelector("#animeModal"),
    modalContent: document.querySelector("#modalContent"),
    hero: document.querySelector(".hero")
};

const DEFAULT_GENRES = [
    ["Action", "Acao"],
    ["Adventure", "Aventura"],
    ["Fantasy", "Fantasia"],
    ["Drama", "Drama"],
    ["Comedy", "Comedia"],
    ["Romance", "Romance"]
];

function escapeHtml(value) {
    const div = document.createElement("div");
    div.textContent = value == null ? "" : String(value);
    return div.innerHTML;
}

function getWebUrl(value) {
    try {
        const url = new URL(value);
        return ["https:", "http:"].includes(url.protocol) ? url.href : null;
    } catch {
        return null;
    }
}

function getSecureWebUrl(value) {
    const webUrl = getWebUrl(value);
    if (!webUrl) return null;
    const url = new URL(webUrl);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
}

function normalizeAnimeMetadataTitle(value) {
    return String(value || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLocaleLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
        .replace(/\s+/g, " ");
}

function exactAnimeMetadataMatches(candidates, query) {
    const normalizedQuery = normalizeAnimeMetadataTitle(query);
    return candidates.filter(candidate => [
        candidate.title,
        candidate.title_english,
        candidate.title_japanese,
        ...(candidate.title_synonyms || [])
    ].some(title => normalizeAnimeMetadataTitle(title) === normalizedQuery));
}

function normalizeKitsuAnime(anime, included = []) {
    const attributes = anime?.attributes;
    if (!attributes) return null;
    const titles = attributes.titles || {};
    const subtype = String(attributes.subtype || attributes.showType || "").toLowerCase();
    const status = String(attributes.status || "").toLowerCase();
    const rating = attributes.averageRating == null ? NaN : Number(attributes.averageRating);
    const year = Number(String(attributes.startDate || "").slice(0, 4));
    const type = ({
        tv: "TV",
        movie: "Movie",
        ova: "OVA",
        ona: "ONA",
        special: "Special"
    })[subtype] || "Special";
    const normalizedStatus = status === "current"
        ? "Currently Airing"
        : status === "upcoming"
            ? "Not yet aired"
            : "Finished Airing";
    const genres = included
        .filter(item => item.type === "genres" && item.attributes?.name)
        .map(item => ({ name: item.attributes.name }));
    const poster = attributes.posterImage?.large || attributes.posterImage?.original || "";

    return {
        title: attributes.canonicalTitle || titles.en_jp || titles.en || "",
        title_english: titles.en || titles.en_jp || attributes.canonicalTitle || "",
        title_japanese: titles.ja_jp || "",
        title_synonyms: Array.isArray(attributes.abbreviatedTitles) ? attributes.abbreviatedTitles : [],
        type,
        year: Number.isInteger(year) && year >= 1900 ? year : null,
        score: Number.isFinite(rating) ? Number((rating / 10).toFixed(1)) : null,
        images: { webp: { large_image_url: poster } },
        synopsis: attributes.synopsis || "",
        status: normalizedStatus,
        rating: attributes.ageRating || "",
        genres,
        explicit_genres: [],
        themes: [],
        demographics: [],
        metadata_source: "Kitsu"
    };
}

function normalizeAniListAnime(anime) {
    if (!anime) return null;
    const titles = anime.title || {};
    const type = ({
        TV: "TV",
        TV_SHORT: "TV",
        MOVIE: "Movie",
        SPECIAL: "Special",
        OVA: "OVA",
        ONA: "ONA"
    })[anime.format] || "Special";
    const status = ({
        RELEASING: "Currently Airing",
        NOT_YET_RELEASED: "Not yet aired",
        FINISHED: "Finished Airing",
        CANCELLED: "Finished Airing"
    })[anime.status] || "Finished Airing";
    const score = anime.averageScore == null ? NaN : Number(anime.averageScore);
    const poster = anime.coverImage?.extraLarge || anime.coverImage?.large || "";

    return {
        title: titles.romaji || titles.english || titles.native || "",
        title_english: titles.english || titles.romaji || "",
        title_japanese: titles.native || "",
        title_synonyms: Array.isArray(anime.synonyms) ? anime.synonyms : [],
        type,
        year: Number.isInteger(anime.startDate?.year) ? anime.startDate.year : null,
        score: Number.isFinite(score) ? Number((score / 10).toFixed(1)) : null,
        images: { webp: { large_image_url: poster } },
        synopsis: anime.description || "",
        status,
        rating: "",
        genres: (Array.isArray(anime.genres) ? anime.genres : []).map(name => ({ name })),
        explicit_genres: [],
        themes: [],
        demographics: [],
        metadata_source: "AniList"
    };
}

async function searchJikanMetadata(query) {
    const params = new URLSearchParams({ q: query, limit: "5", sfw: "true" });
    let result;
    try {
        const response = await fetch(`https://api.jikan.moe/v4/anime?${params}`);
        if (!response.ok) {
            if (response.status === 429) throw new Error("Limite de buscas atingido.");
            throw new Error(`Jikan respondeu com erro (${response.status}).`);
        }
        result = await response.json();
    } catch (directError) {
        const isNetworkError = directError instanceof TypeError ||
            ["AbortError", "TimeoutError"].includes(directError?.name);
        if (!isNetworkError || !supabaseClient) throw directError;
        const { data, error } = await supabaseClient.functions.invoke("jikan-search", {
            body: { query }
        });
        if (error) {
            const status = error.context?.status;
            throw new Error(`A busca pelo Supabase falhou${status ? ` (${status})` : ""}.`);
        }
        result = data;
    }

    if (!result || !Array.isArray(result.data)) {
        throw new Error("Jikan respondeu em um formato inválido.");
    }
    return result.data.map(candidate => ({ ...candidate, metadata_source: "Jikan" }));
}

async function searchKitsuMetadata(query) {
    const url = new URL("https://kitsu.io/api/edge/anime");
    url.search = new URLSearchParams({
        "filter[text]": query,
        "page[limit]": "5",
        include: "genres"
    }).toString();
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Kitsu respondeu com erro (${response.status}).`);
    const result = await response.json();
    if (!Array.isArray(result.data)) throw new Error("Kitsu respondeu em um formato inválido.");
    return result.data
        .map(anime => normalizeKitsuAnime(anime, result.included || []))
        .filter(Boolean);
}

async function searchAniListMetadata(query) {
    const graphQuery = `query SearchAnime($search: String) {
        Page(perPage: 5) {
            media(search: $search, type: ANIME, isAdult: false) {
                title { romaji english native }
                synonyms
                startDate { year }
                averageScore
                format
                status
                description(asHtml: false)
                coverImage { extraLarge large }
                genres
            }
        }
    }`;
    const response = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ query: graphQuery, variables: { search: query } })
    });
    if (!response.ok) throw new Error(`AniList respondeu com erro (${response.status}).`);
    const result = await response.json();
    if (result.errors?.length) throw new Error("AniList não conseguiu concluir a busca.");
    const anime = result.data?.Page?.media;
    if (!Array.isArray(anime)) throw new Error("AniList respondeu em um formato inválido.");
    return anime.map(normalizeAniListAnime).filter(Boolean);
}

function setStatus(message, kind) {
    const status = document.querySelector("#backendStatus");
    status.textContent = message;
    status.className = `backend-status ${kind || ""}`;
    status.hidden = !message;
}

function confirmAction({ title, message, confirmLabel }) {
    const dialog = document.querySelector("#confirmDialog");
    dialog.querySelector("#confirmDialogTitle").textContent = title;
    dialog.querySelector("#confirmDialogMessage").textContent = message;
    dialog.querySelector('[value="confirm"]').textContent = confirmLabel;
    dialog.returnValue = "";

    return new Promise(resolve => {
        dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true });
        dialog.showModal();
    });
}

function createDialog(className, content, closeOnBackdrop = false) {
    const dialog = document.createElement("dialog");
    dialog.className = `anime-modal ${className}`;
    dialog.innerHTML = content;
    document.body.append(dialog);
    dialog.querySelector(".modal-close").addEventListener("click", () => dialog.close());
    if (closeOnBackdrop) {
        dialog.addEventListener("click", event => {
            if (event.target === dialog) dialog.close();
        });
    }
    return dialog;
}

function setupAdminAccess() {
    const navActions = document.querySelector(".nav-actions");
    const accessButton = document.createElement("button");
    accessButton.className = "admin-access-button";
    accessButton.type = "button";
    accessButton.textContent = "Entrar";
    accessButton.setAttribute("aria-label", "Entrar ou criar conta");
    navActions.insertBefore(accessButton, navActions.querySelector("#profileButton"));

    const loginDialog = createDialog("form-modal login-modal", `
        <button class="modal-close" type="button" aria-label="Fechar login">×</button>
        <form class="anime-form" id="accountForm">
            <span class="section-kicker">Reis Anime</span>
            <h2>Minha conta</h2>
            <p class="form-intro">Entre ou crie uma conta para continuar.</p>
            <label>E-mail
                <input name="email" type="email" autocomplete="username" required>
            </label>
            <label>Senha
                <input name="password" type="password" autocomplete="current-password" required>
            </label>
            <button class="text-button" id="forgotPasswordButton" type="button">Esqueci minha senha</button>
            <p class="form-message" aria-live="polite"></p>
            <div class="account-actions">
                <button class="primary-button" type="submit" name="action" value="login">Entrar</button>
                <button class="secondary-button" type="submit" name="action" value="signup">Criar conta</button>
            </div>
        </form>
    `, false);
    accountDialog = loginDialog;

    passwordRecoveryDialog = createDialog("form-modal login-modal", `
        <button class="modal-close" type="button" aria-label="Fechar recuperacao">×</button>
        <form class="anime-form" id="passwordRecoveryForm">
            <span class="section-kicker">Recuperar acesso</span>
            <h2>Definir nova senha</h2>
            <label>Nova senha
                <input name="password" type="password" autocomplete="new-password" minlength="6" required>
            </label>
            <label>Confirme a nova senha
                <input name="passwordConfirmation" type="password" autocomplete="new-password" minlength="6" required>
            </label>
            <p class="form-message" aria-live="polite"></p>
            <button class="primary-button" type="submit">Salvar nova senha</button>
        </form>
    `, false);

    loginDialog.querySelector("#forgotPasswordButton").addEventListener("click", async () => {
        const emailInput = loginDialog.querySelector('input[name="email"]');
        const message = loginDialog.querySelector(".form-message");
        message.textContent = "";
        if (!emailInput.reportValidity()) return;
        if (window.location.protocol === "file:") {
            message.textContent = "Abra o site publicado para solicitar a recuperacao de senha.";
            return;
        }

        const redirectTo = `${window.location.origin}${window.location.pathname}`;
        const { error } = await supabaseClient.auth.resetPasswordForEmail(emailInput.value.trim(), { redirectTo });
        if (error) {
            message.textContent = "Nao foi possivel enviar o link. Confira o e-mail e tente novamente.";
            console.error("Falha ao solicitar recuperacao de senha.", error);
            return;
        }
        message.textContent = "Se houver uma conta com esse e-mail, enviaremos um link para redefinir a senha.";
    });

    passwordRecoveryDialog.querySelector("#passwordRecoveryForm").addEventListener("submit", async event => {
        event.preventDefault();
        const form = event.currentTarget;
        if (!form.reportValidity()) return;
        const formData = new FormData(form);
        const password = String(formData.get("password"));
        const confirmation = String(formData.get("passwordConfirmation"));
        const message = passwordRecoveryDialog.querySelector(".form-message");
        if (password !== confirmation) {
            message.textContent = "As senhas nao conferem.";
            return;
        }

        const { error } = await supabaseClient.auth.updateUser({ password });
        if (error) {
            message.textContent = "Nao foi possivel atualizar a senha. Abra novamente o link de recuperacao.";
            console.error("Falha ao definir nova senha.", error);
            return;
        }

        passwordRecoveryDialog.close();
        form.reset();
        const { data, error: sessionError } = await supabaseClient.auth.getSession();
        if (sessionError) {
            setStatus("Senha atualizada. Entre novamente com a nova senha.", "success");
            console.error("Falha ao ler sessao apos redefinir a senha.", sessionError);
            return;
        }
        await checkAdmin(data.session);
        setStatus("Senha atualizada com sucesso.", "success");
    });

    function showPasswordRecovery() {
        if (accountDialog.open) accountDialog.close();
        passwordRecoveryDialog.querySelector(".form-message").textContent = "";
        passwordRecoveryDialog.showModal();
    }

    accessButton.addEventListener("click", async () => {
        if (!hasSupabaseConfig || !supabaseClient) {
            setStatus("Configure a URL e a chave anon publica em supabase-config.js para habilitar o login.", "error");
            document.querySelector("#catalogo").scrollIntoView();
            return;
        }
        if (currentUser) {
            const { error } = await supabaseClient.auth.signOut();
            if (error) {
                console.error("Falha ao encerrar sessao.", error);
                setStatus("Nao foi possivel encerrar a sessao.", "error");
                return;
            }
            return;
        }
        loginDialog.querySelector(".form-message").textContent = "";
        loginDialog.showModal();
    });

    loginDialog.querySelector("#accountForm").addEventListener("submit", async event => {
        event.preventDefault();
        const form = event.currentTarget;
        if (!form.reportValidity()) return;
        const message = loginDialog.querySelector(".form-message");
        const formData = new FormData(form);
        const credentials = {
            email: String(formData.get("email")).trim(),
            password: String(formData.get("password"))
        };

        if (event.submitter?.value === "signup") {
            if (credentials.password.length < 6) {
                message.textContent = "Use uma senha com pelo menos 6 caracteres.";
                return;
            }
            const { data, error } = await supabaseClient.auth.signUp(credentials);
            if (error) {
                message.textContent = "Nao foi possivel criar a conta. Confira os dados e tente novamente.";
                console.error("Falha ao criar conta.", error);
                return;
            }
            if (data.session) {
                await checkAdmin(data.session);
                loginDialog.close();
                form.reset();
            } else {
                message.textContent = "Cadastro recebido. Confirme seu e-mail para ativar a conta e depois entre.";
            }
            return;
        }

        const { data, error } = await supabaseClient.auth.signInWithPassword(credentials);
        if (error) {
            message.textContent = "Nao foi possivel entrar. Confira o e-mail e a senha.";
            console.error("Falha no login.", error);
            return;
        }
        await checkAdmin(data.session);
        loginDialog.close();
        form.reset();
    });

    return { accessButton, showPasswordRecovery };
}

const { accessButton: adminAccessButton, showPasswordRecovery } = setupAdminAccess();

function requestAccount(message) {
    if (!supabaseClient) {
        setStatus("Configure o Supabase para entrar ou criar uma conta.", "error");
        document.querySelector("#catalogo").scrollIntoView();
        return;
    }
    accountDialog.querySelector(".form-message").textContent = message;
    accountDialog.showModal();
}

function setupCatalogControls() {
    const heading = document.querySelector("#catalogo .section-heading");
    const addButton = document.createElement("button");
    addButton.className = "add-anime-button";
    addButton.type = "button";
    addButton.textContent = "+ Adicionar anime";
    addButton.hidden = true;
    heading.insertBefore(addButton, heading.querySelector(".search-box"));

    const auditButton = document.createElement("button");
    auditButton.className = "secondary-button admin-audit-button";
    auditButton.type = "button";
    auditButton.textContent = "Histórico";
    auditButton.hidden = true;
    heading.insertBefore(auditButton, heading.querySelector(".search-box"));

    const status = document.createElement("p");
    status.id = "backendStatus";
    status.className = "backend-status";
    status.hidden = true;
    document.querySelector("#genreList").after(status);

    const dialog = createDialog("form-modal", `
        <button class="modal-close" type="button" aria-label="Fechar cadastro">×</button>
        <form class="anime-form" id="addAnimeForm">
            <span class="section-kicker">Somente administrador</span>
            <h2 id="animeFormTitle">Adicionar anime</h2>
            <label>Titulo
                <input name="title" type="text" maxlength="100" required>
            </label>
            <div class="metadata-lookup">
                <button class="secondary-button metadata-search-button" id="metadataSearchButton" type="button">Buscar novamente</button>
                <p class="field-hint" id="metadataSearchStatus" aria-live="polite">Ao digitar o título, buscaremos dados automaticamente em Jikan, Kitsu e AniList. Revise as informações antes de salvar.</p>
                <div class="metadata-results" id="metadataResults" aria-live="polite" hidden></div>
            </div>
            <div class="form-row two-column">
                <label>Ano
                    <span class="number-input">
                        <input name="year" type="number" min="1900" max="2200">
                        <span class="number-stepper">
                            <button class="number-step" type="button" data-number-step="up" aria-label="Aumentar ano"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 14 5-5 5 5"/></svg></button>
                            <button class="number-step" type="button" data-number-step="down" aria-label="Diminuir ano"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg></button>
                        </span>
                    </span>
                </label>
                <label>Nota (0 a 10)
                    <span class="number-input">
                        <input name="score" type="number" min="0" max="10" step="0.1" required>
                        <span class="number-stepper">
                            <button class="number-step" type="button" data-number-step="up" aria-label="Aumentar nota"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 14 5-5 5 5"/></svg></button>
                            <button class="number-step" type="button" data-number-step="down" aria-label="Diminuir nota"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg></button>
                        </span>
                    </span>
                </label>
            </div>
            <div class="form-row">
                <label>Formato
                    <select name="format">
                        <option value="TV">Série / TV</option>
                        <option value="Movie">Filme</option>
                        <option value="OVA">OVA</option>
                        <option value="ONA">ONA</option>
                        <option value="Special">Especial</option>
                    </select>
                </label>
                <label>Status
                    <select name="status">
                        <option value="completed">Concluído</option>
                        <option value="ongoing">Em lançamento</option>
                        <option value="upcoming">Em breve</option>
                        <option value="paused">Em pausa</option>
                    </select>
                </label>
                <label>Classificação indicativa
                    <input name="age_rating" type="text" maxlength="20" placeholder="Ex.: 14+">
                </label>
                <label>Publicação
                    <select name="publication_status">
                        <option value="draft">Rascunho (só administradores)</option>
                        <option value="published">Publicado</option>
                    </select>
                </label>
            </div>
            <label>Gêneros
                <select name="genres" multiple size="4">
                    <option value="Action">Acao</option>
                    <option value="Adventure">Aventura</option>
                    <option value="Fantasy">Fantasia</option>
                    <option value="Drama">Drama</option>
                    <option value="Comedy">Comedia</option>
                    <option value="Romance">Romance</option>
                </select>
            </label>
            <label>Outros gêneros <span class="field-hint">Opcional; separe por vírgulas.</span>
                <input name="custom_genres" type="text" maxlength="250" placeholder="Ex.: Mistério, Ficção científica">
            </label>
            <label>URL da imagem do poster
                <input name="image" type="url" required placeholder="https://exemplo.com/poster.jpg">
            </label>
            <label>URL da imagem de destaque <span class="field-hint">Opcional; se vazio, sera usado o poster.</span>
                <input name="banner" type="url" placeholder="https://exemplo.com/destaque.jpg">
            </label>
            <label>Sinopse
                <textarea name="synopsis" rows="3"></textarea>
            </label>
            <p class="form-message" aria-live="polite"></p>
            <button class="primary-button" type="submit">Salvar anime</button>
        </form>
    `);

    const metadataSearchButton = dialog.querySelector("#metadataSearchButton");
    const metadataSearchStatus = dialog.querySelector("#metadataSearchStatus");
    const metadataResults = dialog.querySelector("#metadataResults");
    let metadataCandidates = [];
    let metadataSearchGeneration = 0;
    let metadataSearchTimeout = null;

    async function searchAnimeMetadata(automatic = false) {
        const query = formTitleValue();
        if (!query) {
            if (!automatic) {
                metadataSearchStatus.textContent = "Digite o título do anime antes de buscar.";
                dialog.querySelector('input[name="title"]').focus();
            }
            return;
        }

        const generation = ++metadataSearchGeneration;
        metadataSearchButton.disabled = true;
        metadataSearchStatus.textContent = "Buscando em Jikan, Kitsu e AniList…";
        metadataResults.hidden = true;
        metadataCandidates = [];
        try {
            const sources = [
                { name: "Jikan", search: searchJikanMetadata },
                { name: "Kitsu", search: searchKitsuMetadata },
                { name: "AniList", search: searchAniListMetadata }
            ];
            const candidates = [];
            const failedSources = [];
            for (const source of sources) {
                try {
                    candidates.push(...await source.search(query));
                } catch (error) {
                    failedSources.push(source.name);
                    console.error(`Falha ao buscar metadados em ${source.name}.`, error);
                }
                if (generation !== metadataSearchGeneration) return;
                if (exactAnimeMetadataMatches(candidates, query).length === 1) break;
            }

            const uniqueCandidates = new Map();
            candidates.forEach(candidate => {
                const key = normalizeAnimeMetadataTitle(
                    candidate.title_english || candidate.title || candidate.title_japanese
                );
                if (key && !uniqueCandidates.has(key)) uniqueCandidates.set(key, candidate);
            });
            metadataCandidates = [...uniqueCandidates.values()];
            if (!metadataCandidates.length) {
                metadataSearchStatus.textContent = failedSources.length
                    ? `Não foi possível obter resultados. Fontes indisponíveis: ${failedSources.join(", ")}. Você pode preencher os dados manualmente.`
                    : "Nenhum resultado encontrado em Jikan, Kitsu ou AniList. Você pode preencher os dados manualmente.";
                return;
            }
            const exactMatches = exactAnimeMetadataMatches(metadataCandidates, query);
            const availableSources = [...new Set(metadataCandidates.map(candidate => candidate.metadata_source))].join(", ");
            if (exactMatches.length === 1) {
                applyAnimeMetadata(exactMatches[0]);
                metadataSearchStatus.textContent = `Correspondência exata encontrada em ${exactMatches[0].metadata_source}. Revise os dados antes de salvar.`;
                return;
            }
            metadataResults.innerHTML = metadataCandidates.map((candidate, index) => {
                const year = candidate.year || candidate.aired?.prop?.from?.year || "";
                const type = candidate.type || "Anime";
                return `<button class="metadata-result" type="button" data-metadata-index="${index}">
                    <strong>${escapeHtml(candidate.title_english || candidate.title || "Título sem nome")}</strong>
                    <span>${escapeHtml([type, year, candidate.metadata_source].filter(Boolean).join(" · "))}</span>
                </button>`;
            }).join("");
            metadataResults.hidden = false;
            metadataSearchStatus.textContent = exactMatches.length > 1
                ? `Encontramos mais de uma correspondência exata (${availableSources}). Escolha a correta.`
                : `Escolha a correspondência correta entre os resultados de ${availableSources}.`;
        } catch (error) {
            if (generation !== metadataSearchGeneration) return;
            const errorMessage = error instanceof Error ? error.message : "";
            const isNetworkError = error instanceof TypeError && /fetch|network|load failed/i.test(errorMessage);
            metadataSearchStatus.textContent = isNetworkError
                ? "Não foi possível conectar às fontes de anime. Verifique sua conexão ou tente novamente."
                : errorMessage || "Não foi possível concluir a busca automática. Tente novamente ou preencha as informações manualmente.";
            console.error("Falha ao consultar os metadados do anime.", error);
        } finally {
            if (generation === metadataSearchGeneration) metadataSearchButton.disabled = false;
        }
    }

    function formTitleValue() {
        return dialog.querySelector('input[name="title"]').value.trim();
    }

    function scheduleAutomaticMetadataSearch() {
        if (dialog.querySelector("#addAnimeForm").dataset.animeId) return;
        window.clearTimeout(metadataSearchTimeout);
        metadataSearchGeneration += 1;
        metadataSearchButton.disabled = false;
        metadataCandidates = [];
        metadataResults.replaceChildren();
        metadataResults.hidden = true;
        const query = formTitleValue();
        if (query.length < 3) {
            metadataSearchStatus.textContent = "Digite pelo menos 3 caracteres para buscar os dados automaticamente.";
            return;
        }
        metadataSearchStatus.textContent = "A busca automática começará quando você terminar de digitar…";
        metadataSearchTimeout = window.setTimeout(() => {
            metadataSearchTimeout = null;
            void searchAnimeMetadata(true);
        }, 650);
    }

    function applyAnimeMetadata(candidate) {
        const form = dialog.querySelector("#addAnimeForm");
        const title = candidate.title_english || candidate.title;
        const year = candidate.year || candidate.aired?.prop?.from?.year;
        const poster = getSecureWebUrl(
            candidate.images?.webp?.large_image_url ||
            candidate.images?.jpg?.large_image_url ||
            candidate.images?.webp?.image_url ||
            candidate.images?.jpg?.image_url ||
            ""
        );
        if (title) form.elements.title.value = String(title).slice(0, 100);
        if (Number.isInteger(year) && year >= 1900 && year <= 2200) form.elements.year.value = year;
        const score = Number(candidate.score);
        if (candidate.score !== null && candidate.score !== undefined && Number.isFinite(score) && score >= 0 && score <= 10) {
            form.elements.score.value = score.toFixed(1);
        }
        if (poster) {
            form.elements.image.value = poster;
            if (!form.elements.banner.value || form.elements.banner.dataset.autoFilled === "true") {
                form.elements.banner.value = poster;
                form.elements.banner.dataset.autoFilled = "true";
            }
        }
        if (candidate.synopsis) form.elements.synopsis.value = String(candidate.synopsis).trim();

        const format = ["TV", "Movie", "OVA", "ONA", "Special"].includes(candidate.type)
            ? candidate.type
            : "Special";
        form.elements.format.value = format;
        const status = String(candidate.status || "").toLowerCase();
        form.elements.status.value = status.includes("not yet") || status.includes("upcoming")
            ? "upcoming"
            : status.includes("currently airing")
                ? "ongoing"
                : "completed";
        const rating = String(candidate.rating || "").split(" - ")[0];
        if (rating) form.elements.age_rating.value = rating.slice(0, 20);

        const genreNames = [...new Set([
            ...(candidate.genres || []),
            ...(candidate.explicit_genres || []),
            ...(candidate.themes || []),
            ...(candidate.demographics || [])
        ].map(genre => String(genre.name || "").trim()).filter(Boolean))];
        if (genreNames.length) {
            const knownGenres = [...form.elements.genres.options].map(option => option.value);
            [...form.elements.genres.options].forEach(option => {
                option.selected = genreNames.includes(option.value);
            });
            form.elements.custom_genres.value = genreNames.filter(genre => !knownGenres.includes(genre)).join(", ");
        }
        metadataCandidates = [];
        metadataResults.replaceChildren();
        metadataResults.hidden = true;
        metadataSearchStatus.textContent = `Dados de ${candidate.metadata_source || "Jikan"} preenchidos. Revise as informações e as imagens antes de salvar.`;
    }

    metadataSearchButton.addEventListener("click", () => searchAnimeMetadata());
    dialog.querySelector('input[name="title"]').addEventListener("input", scheduleAutomaticMetadataSearch);
    dialog.addEventListener("close", () => {
        window.clearTimeout(metadataSearchTimeout);
        metadataSearchTimeout = null;
        metadataSearchGeneration += 1;
        metadataSearchButton.disabled = false;
    });
    metadataResults.addEventListener("click", event => {
        const resultButton = event.target.closest("[data-metadata-index]");
        const candidate = metadataCandidates[Number(resultButton?.dataset.metadataIndex)];
        if (candidate) applyAnimeMetadata(candidate);
    });

    dialog.querySelector('input[name="banner"]').addEventListener("input", event => {
        delete event.currentTarget.dataset.autoFilled;
    });

    addButton.addEventListener("click", () => {
        window.clearTimeout(metadataSearchTimeout);
        metadataSearchTimeout = null;
        metadataSearchGeneration += 1;
        metadataSearchButton.disabled = false;
        const form = dialog.querySelector("#addAnimeForm");
        form.reset();
        delete form.dataset.animeId;
        delete form.elements.banner.dataset.autoFilled;
        dialog.querySelector("#animeFormTitle").textContent = "Adicionar anime";
        dialog.querySelector(".form-message").textContent = "";
        metadataSearchStatus.textContent = "Ao digitar o título, buscaremos dados automaticamente em Jikan, Kitsu e AniList. Revise as informações antes de salvar.";
        metadataResults.replaceChildren();
        metadataResults.hidden = true;
        dialog.showModal();
    });

    async function editAnime(anime) {
        window.clearTimeout(metadataSearchTimeout);
        metadataSearchTimeout = null;
        metadataSearchGeneration += 1;
        metadataSearchButton.disabled = false;
        const form = dialog.querySelector("#addAnimeForm");
        form.reset();
        form.dataset.animeId = anime.id;
        form.elements.title.value = anime.title || "";
        form.elements.year.value = anime.year || "";
        form.elements.score.value = anime.score ?? 0;
        form.elements.format.value = anime.format || "TV";
        form.elements.status.value = anime.status || "completed";
        form.elements.publication_status.value = anime.publication_status || "published";
        form.elements.age_rating.value = anime.age_rating || "";
        form.elements.image.value = anime.image_url || anime.image || "";
        form.elements.banner.value = anime.banner_url || anime.banner || "";
        delete form.elements.banner.dataset.autoFilled;
        form.elements.synopsis.value = anime.synopsis || "";
        const knownGenres = [...form.elements.genres.options].map(option => option.value);
        const genres = Array.isArray(anime.genres) ? anime.genres : [];
        [...form.elements.genres.options].forEach(option => {
            option.selected = genres.includes(option.value);
        });
        form.elements.custom_genres.value = genres.filter(genre => !knownGenres.includes(genre)).join(", ");
        dialog.querySelector("#animeFormTitle").textContent = "Editar anime";
        dialog.querySelector(".form-message").textContent = "";
        metadataSearchStatus.textContent = "Busque em Jikan, Kitsu e AniList para preencher poster e informações; revise os dados antes de salvar.";
        metadataResults.replaceChildren();
        metadataResults.hidden = true;
        dialog.showModal();
    }

    dialog.querySelector("#addAnimeForm").addEventListener("submit", async event => {
        event.preventDefault();
        const form = event.currentTarget;
        if (!form.reportValidity()) return;

        const data = new FormData(form);
        const imageUrl = getSecureWebUrl(String(data.get("image")).trim());
        const bannerValue = String(data.get("banner")).trim();
        const bannerUrl = bannerValue ? getSecureWebUrl(bannerValue) : imageUrl;
        const message = dialog.querySelector(".form-message");
        if (!imageUrl || !bannerUrl) {
            message.textContent = "Use URLs HTTPS validas, sem usuario ou senha no endereco.";
            return;
        }

        const knownGenres = data.getAll("genres");
        const customGenres = String(data.get("custom_genres") || "")
            .split(",")
            .map(genre => genre.trim())
            .filter(Boolean);
        const anime = {
            title: String(data.get("title")).trim(),
            year: data.get("year") ? Number(data.get("year")) : null,
            score: Number(data.get("score")),
            genres: [...new Set([...knownGenres, ...customGenres])],
            synopsis: String(data.get("synopsis")).trim(),
            image_url: imageUrl,
            banner_url: bannerUrl,
            format: String(data.get("format")),
            status: String(data.get("status")),
            age_rating: String(data.get("age_rating")).trim(),
            publication_status: String(data.get("publication_status"))
        };
        const query = form.dataset.animeId
            ? supabaseClient.from("animes").update(anime).eq("id", form.dataset.animeId)
            : supabaseClient.from("animes").insert(anime);
        const editedAnimeId = form.dataset.animeId;
        const { error } = await query;
        if (error) {
            message.textContent = "Nao foi possivel salvar o anime. Confira os dados, a conexao e as permissoes.";
            console.error("Falha ao salvar anime.", error);
            return;
        }

        form.reset();
        delete form.dataset.animeId;
        dialog.close();
        searchTerm = "";
        activeGenre = "Todos";
        elements.search.value = "";
        document.querySelectorAll(".genre").forEach(button => {
            const selected = button.dataset.genre === "Todos";
            button.classList.toggle("active", selected);
            button.setAttribute("aria-pressed", String(selected));
        });
        await loadCatalog();
        if (editedAnimeId) {
            const updatedAnime = animes.find(item => String(item.id) === String(editedAnimeId));
            if (updatedAnime && elements.modal.open) openAnimeModal(updatedAnime);
        }
        document.querySelector("#catalogo").scrollIntoView();
    });

    return { addButton, auditButton, editAnime };
}

const { addButton: addAnimeButton, auditButton: adminAuditButton, editAnime } = setupCatalogControls();

const episodeDialog = createDialog("form-modal", `
    <button class="modal-close" type="button" aria-label="Fechar episodio">×</button>
    <form class="anime-form" id="addEpisodeForm">
        <span class="section-kicker">Somente administrador</span>
        <h2 id="episodeFormTitle">Adicionar episodio</h2>
        <details class="bulk-import-panel" id="bulkImportPanel">
            <summary>Importar vários episódios por arquivo</summary>
            <p class="field-hint">CSV com temporada, episódio, título, URL e fonte; ou JSON com uma lista de episódios. Cada episódio importado terá uma fonte. Até 500 por importação.</p>
            <label>Publicação do lote
                <select id="bulkEpisodePublicationStatus">
                    <option value="draft">Rascunho (só administradores)</option>
                    <option value="published">Publicado</option>
                </select>
            </label>
            <button class="secondary-button" id="downloadEpisodeTemplate" type="button">Baixar modelo CSV</button>
            <label>Arquivo CSV ou JSON
                <input id="bulkEpisodesFile" type="file" accept=".csv,.json,text/csv,application/json">
            </label>
            <p class="bulk-import-status" id="bulkImportStatus" role="status" aria-live="polite"></p>
            <button class="secondary-button" id="bulkImportButton" type="button" disabled>Importar episódios</button>
        </details>
        <div class="form-row two-column">
            <label>Temporada
                <span class="number-input">
                    <input name="season_number" type="number" min="1" value="1" required>
                    <span class="number-stepper">
                        <button class="number-step" type="button" data-number-step="up" aria-label="Aumentar temporada"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 14 5-5 5 5"/></svg></button>
                        <button class="number-step" type="button" data-number-step="down" aria-label="Diminuir temporada"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg></button>
                    </span>
                </span>
            </label>
            <label>Numero do episodio
                <span class="number-input">
                    <input name="episode_number" type="number" min="1" required>
                    <span class="number-stepper">
                        <button class="number-step" type="button" data-number-step="up" aria-label="Aumentar episódio"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 14 5-5 5 5"/></svg></button>
                        <button class="number-step" type="button" data-number-step="down" aria-label="Diminuir episódio"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg></button>
                    </span>
                </span>
            </label>
        </div>
        <label>Publicação
            <select name="publication_status">
                <option value="draft">Rascunho (só administradores)</option>
                <option value="published">Publicado</option>
            </select>
        </label>
        <label>Titulo do episodio
            <input name="title" type="text" maxlength="120" placeholder="Opcional">
        </label>
        <div class="episode-sources-editor">
            <div class="episode-sources-heading">
                <strong>Opções de reprodução</strong>
                <span class="field-hint">Adicione uma ou mais fontes. O usuário poderá escolher no player; a primeira será selecionada inicialmente.</span>
            </div>
            <div id="episodeSourcesList"></div>
            <button class="secondary-button" id="addEpisodeSource" type="button">+ Adicionar opção</button>
        </div>
        <p class="field-hint">Use URLs HTTPS. No Drive, permita acesso a quem tiver o link. Para Embed, use uma URL ou código iframe do EmbedMovies. Disponibilize apenas conteúdo autorizado.</p>
        <p class="form-message" aria-live="polite"></p>
        <button class="primary-button" type="submit">Salvar episodio</button>
    </form>
`);

const seasonEmbedDialog = createDialog("form-modal", `
    <button class="modal-close" type="button" aria-label="Fechar cadastro de iframe">×</button>
    <form class="anime-form" id="seasonEmbedForm">
        <span class="section-kicker">Somente administrador</span>
        <h2 id="seasonEmbedFormTitle">Adicionar iframe de temporada</h2>
        <label>Temporada
            <input name="season_number" type="number" min="1" required>
        </label>
        <label>Publicação
            <select name="publication_status">
                <option value="draft">Rascunho (só administradores)</option>
                <option value="published">Publicado</option>
            </select>
        </label>
        <label>URL ou código iframe do EmbedMovies
            <textarea name="iframe_url" rows="4" required placeholder="https://myembed.biz/... ou código <iframe>"></textarea>
        </label>
        <p class="field-hint">Será extraído somente o atributo src, validado por HTTPS e pelos domínios embedmovies.org ou myembed.biz (ou subdomínios). HTML arbitrário não será inserido no site.</p>
        <p class="form-message" aria-live="polite"></p>
        <button class="primary-button" type="submit">Salvar iframe</button>
    </form>
`);

const seasonEpisodeGenerationDialog = createDialog("form-modal", `
    <button class="modal-close" type="button" aria-label="Fechar geração de episódios">×</button>
    <form class="anime-form" id="seasonEpisodeGenerationForm">
        <span class="section-kicker">Somente administrador</span>
        <h2>Gerar episódios individuais</h2>
        <p class="field-hint" id="seasonEpisodeGenerationSource"></p>
        <label>Quantidade de episódios
            <input name="episode_count" type="number" min="1" max="500" required>
        </label>
        <label>Publicação dos episódios
            <select name="publication_status">
                <option value="draft">Rascunho (só administradores)</option>
                <option value="published">Publicado</option>
            </select>
        </label>
        <p class="field-hint">Serão criados links individuais no padrão /serie/ID/TEMPORADA/EPISÓDIO. Episódios já cadastrados serão mantidos sem alteração.</p>
        <p class="form-message" aria-live="polite"></p>
        <button class="primary-button" type="submit">Gerar episódios</button>
    </form>
`);

const playerDialog = createDialog("player-modal", `
    <button class="modal-close" type="button" aria-label="Fechar player">×</button>
    <div class="player-content">
        <div class="player-heading">
            <span class="section-kicker">Reis Anime Player</span>
            <h2 id="playerAnimeTitle"></h2>
            <p id="playerEpisodeTitle"></p>
        </div>
        <video id="animeVideo" controls playsinline preload="metadata"></video>
        <div class="player-frame" id="playerFrame" hidden>
            <iframe id="episodeEmbed" title="Player do episodio" sandbox="allow-scripts allow-same-origin allow-presentation" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="no-referrer"></iframe>
            <div class="telegram-widget-container" id="telegramWidgetContainer" hidden></div>
            <div class="player-loading" id="playerLoading" role="status">
                <span class="player-loading-spinner" aria-hidden="true"></span>
                <span>Carregando player...</span>
            </div>
        </div>
        <p class="player-message" id="playerMessage" aria-live="polite"></p>
        <div class="player-toolbar">
            <label class="player-select-label">Episodio
                <select id="playerEpisodeSelect"></select>
            </label>
            <label class="player-select-label player-source-label" id="playerSourceLabel" hidden>Reprodutor
                <select id="playerSourceSelect"></select>
            </label>
            <label class="player-select-label" id="playbackRateLabel">Velocidade
                <select id="playbackRate">
                    <option value="0.75">0.75x</option>
                    <option value="1" selected>1x</option>
                    <option value="1.25">1.25x</option>
                    <option value="1.5">1.5x</option>
                    <option value="2">2x</option>
                </select>
            </label>
        </div>
        <div class="player-navigation">
            <button class="secondary-button" id="previousEpisode" type="button">← Episodio anterior</button>
            <button class="primary-button" id="nextEpisode" type="button">Proximo episodio →</button>
        </div>
    </div>
`);

const profileDialog = createDialog("form-modal profile-modal", `
    <button class="modal-close" type="button" aria-label="Fechar perfil">×</button>
    <div class="profile-content">
        <div class="profile-progress">
            <span class="section-kicker">Sua jornada</span>
            <h2>Meu perfil</h2>
        </div>
        <div class="profile-tabs" role="tablist" aria-label="Seções do perfil">
            <button class="profile-tab active" type="button" role="tab" aria-selected="true" data-profile-tab="account">Perfil</button>
            <button class="profile-tab" type="button" role="tab" aria-selected="false" data-profile-tab="favorites">Favoritos</button>
            <button class="profile-tab" type="button" role="tab" aria-selected="false" data-profile-tab="history">Histórico</button>
        </div>
        <section class="profile-panel" role="tabpanel" data-profile-panel="account">
            <form class="profile-form" id="profileForm">
                <div class="profile-avatar-row">
                    <div class="profile-avatar-preview">
                        <span id="profileAvatarLetter">M</span>
                        <img id="profileAvatarPreview" alt="Prévia da foto do perfil" hidden>
                    </div>
                    <label>Foto do perfil
                        <input id="profilePhoto" name="avatar" type="file" accept="image/jpeg,image/png,image/webp">
                        <span class="field-hint">JPG, PNG ou WebP; até 3 MB. A foto fica privada na sua conta.</span>
                    </label>
                </div>
                <label>Nome
                    <input id="profileDisplayName" name="display_name" type="text" maxlength="40" autocomplete="nickname" required>
                </label>
                <div>
                    <p class="profile-identity">
                        <strong id="profileNameDisplay">Membro</strong>
                        <span class="profile-rank-badge" id="profileRankBadge">Membro</span>
                    </p>
                    <p class="profile-stats">Você já iniciou <strong id="profileWatchedCount">0</strong> animes.</p>
                </div>
                <p class="profile-message" id="profileMessage" aria-live="polite"></p>
                <button class="primary-button" type="submit">Salvar perfil</button>
            </form>
        </section>
        <section class="profile-panel" role="tabpanel" data-profile-panel="favorites" hidden>
            <div class="profile-grid" id="profileFavorites"></div>
            <p class="field-hint" id="profileFavoritesEmpty" hidden>Nenhum favorito salvo ainda.</p>
        </section>
        <section class="profile-panel" role="tabpanel" data-profile-panel="history" hidden>
            <ol class="profile-history-list" id="profileHistory"></ol>
            <p class="field-hint" id="profileHistoryEmpty" hidden>Seu histórico aparecerá quando você iniciar um episódio.</p>
        </section>
    </div>
`);

const adminAuditDialog = createDialog("form-modal admin-audit-modal", `
    <button class="modal-close" type="button" aria-label="Fechar histórico">×</button>
    <div class="admin-audit-content">
        <span class="section-kicker">Somente administrador</span>
        <h2>Histórico de alterações</h2>
        <p class="form-intro">Registro de criações, edições e remoções do catálogo.</p>
        <p class="admin-audit-status" id="adminAuditStatus" role="status" aria-live="polite"></p>
        <ol class="admin-audit-list" id="adminAuditEntries"></ol>
    </div>
`);

function episodeList(anime) {
    return [...(anime.anime_episodes || [])].sort((a, b) =>
        Number(a.season_number || 1) - Number(b.season_number || 1) ||
        Number(a.episode_number) - Number(b.episode_number)
    );
}

function animeStatusLabel(status) {
    return ({
        completed: "Concluído",
        ongoing: "Em lançamento",
        upcoming: "Em breve",
        paused: "Em pausa"
    })[status] || status || "Concluído";
}

function rankForCount(count) {
    let rankIndex = 0;
    RANKS.forEach((rank, index) => {
        if (count >= rank.threshold) rankIndex = index;
    });
    return { ...RANKS[rankIndex], index: rankIndex };
}

function profileInitial(name) {
    return Array.from(String(name || "M"))[0].toLocaleUpperCase("pt-BR");
}

function setAvatarView(image, initial, url, name) {
    initial.textContent = profileInitial(name);
    if (url) {
        image.src = url;
        image.hidden = false;
        initial.hidden = true;
    } else {
        image.removeAttribute("src");
        image.hidden = true;
        initial.hidden = false;
    }
}

function updateProfileHeader() {
    const userName = profile?.display_name ||
        currentUser?.user_metadata?.full_name ||
        currentUser?.user_metadata?.name ||
        "Membro";
    const rank = rankForCount(watchedAnimeCount);
    document.querySelector("#profileDisplayNameNav").textContent = currentUser ? userName : "Perfil";
    document.querySelector("#profileRankNav").textContent = rank.name;
    document.querySelector("#profileRankNav").hidden = !currentUser;
    document.querySelector("#profileButton").setAttribute(
        "aria-label",
        currentUser ? `Abrir perfil de ${userName}, título ${rank.name}` : "Entrar ou abrir perfil"
    );
    setAvatarView(
        document.querySelector("#profileAvatarImage"),
        document.querySelector("#profileAvatarInitial"),
        avatarPreviewUrl || profileAvatarUrl,
        userName
    );

    document.querySelector("#profileNameDisplay").textContent = userName;
    document.querySelector("#profileRankBadge").textContent = rank.name;
    document.querySelector("#profileWatchedCount").textContent = watchedAnimeCount;
    setAvatarView(
        document.querySelector("#profileAvatarPreview"),
        document.querySelector("#profileAvatarLetter"),
        avatarPreviewUrl || profileAvatarUrl,
        userName
    );
}

function renderProfileCollections() {
    const favoriteAnimes = animes.filter(anime => isFavorite(anime.id));
    const favoritesContainer = document.querySelector("#profileFavorites");
    favoritesContainer.innerHTML = favoriteAnimes.map(anime => `
        <article class="profile-favorite-card">
            <button class="profile-favorite-open" type="button" data-profile-anime="${escapeHtml(anime.id)}">
                <img src="${escapeHtml(anime.image)}" alt="${escapeHtml(anime.title)}" loading="lazy">
                <span>${escapeHtml(anime.title)}</span>
            </button>
            <button class="profile-favorite-remove" type="button" data-profile-favorite="${escapeHtml(anime.id)}" aria-label="Remover ${escapeHtml(anime.title)} dos favoritos">♥</button>
        </article>
    `).join("");
    document.querySelector("#profileFavoritesEmpty").hidden = favoriteAnimes.length > 0;

    const historyContainer = document.querySelector("#profileHistory");
    const visibleHistory = watchHistory.filter(entry => entry.episode?.anime);
    historyContainer.innerHTML = visibleHistory.map(entry => {
        const episode = entry.episode;
        const anime = episode.anime;
        const watchedDate = new Date(entry.last_watched_at);
        const dateLabel = Number.isNaN(watchedDate.getTime())
            ? ""
            : watchedDate.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
        return `
            <li class="profile-history-item">
                <img src="${escapeHtml(anime.image_url || "")}" alt="" loading="lazy">
                <button class="profile-history-open" type="button" data-profile-anime="${escapeHtml(anime.id)}">
                    <strong>${escapeHtml(anime.title)}</strong>
                    <span>Temporada ${Number(episode.season_number || 1)} · Episódio ${Number(episode.episode_number)}${entry.completed ? " · Concluído" : ""}</span>
                </button>
                <time>${escapeHtml(dateLabel)}</time>
            </li>
        `;
    }).join("");
    document.querySelector("#profileHistoryEmpty").hidden = visibleHistory.length > 0;
}

function renderContinueWatching() {
    const section = document.querySelector("#continueSection");
    const entry = currentUser && watchHistory.find(item =>
        item.episode?.anime &&
        !item.completed &&
        Number(item.position_seconds) > 5
    );
    if (!entry) {
        section.hidden = true;
        return;
    }

    const episode = entry.episode;
    const anime = animes.find(item => String(item.id) === String(episode.anime.id));
    if (!anime) {
        section.hidden = true;
        return;
    }

    const position = Number(entry.position_seconds) || 0;
    const duration = Number(entry.duration_seconds) || 0;
    const percentage = duration > 0 ? Math.min(100, Math.round(position / duration * 100)) : 0;
    document.querySelector("#continuePoster").src = anime.image;
    document.querySelector("#continuePoster").alt = `Pôster de ${anime.title}`;
    document.querySelector("#continueAnimeTitle").textContent = anime.title;
    document.querySelector("#continueEpisodeTitle").textContent =
        `Temporada ${Number(episode.season_number || 1)} · Episódio ${Number(episode.episode_number)}${episode.title ? ` — ${episode.title}` : ""}`;
    const progress = document.querySelector(".continue-progress");
    progress.setAttribute("aria-valuenow", String(percentage));
    document.querySelector("#continueProgressBar").style.width = `${percentage}%`;
    document.querySelector("#continueProgressLabel").textContent =
        duration > 0 ? `${percentage}% assistido` : "Progresso salvo";
    document.querySelector("#continueButton").dataset.episodeId = String(episode.id);
    section.hidden = false;
}

function setProfileTab(tabName) {
    profileDialog.querySelectorAll("[data-profile-tab]").forEach(button => {
        const selected = button.dataset.profileTab === tabName;
        button.classList.toggle("active", selected);
        button.setAttribute("aria-selected", String(selected));
    });
    profileDialog.querySelectorAll("[data-profile-panel]").forEach(panel => {
        panel.hidden = panel.dataset.profilePanel !== tabName;
    });
}

async function loadWatchData() {
    if (!currentUser || !supabaseClient) return;
    const userId = currentUser.id;
    const [countResult, historyResult] = await Promise.all([
        supabaseClient.rpc("get_my_watched_anime_count"),
        supabaseClient
            .from("watch_history")
            .select("episode_id,last_watched_at,position_seconds,duration_seconds,completed,episode:anime_episodes(id,anime_id,episode_number,season_number,title,anime:animes(id,title,image_url))")
            .order("last_watched_at", { ascending: false })
            .limit(100)
    ]);
    if (currentUser?.id !== userId) return;

    if (countResult.error) {
        console.error("Falha ao carregar o total de animes assistidos.", countResult.error);
        profileErrorMessage = "Execute a versão atualizada de supabase-setup.sql para ativar o histórico.";
    } else {
        watchedAnimeCount = Number(countResult.data) || 0;
    }
    if (historyResult.error) {
        console.error("Falha ao carregar o histórico de episódios.", historyResult.error);
        profileErrorMessage = "Não foi possível carregar o histórico. Confira a configuração do banco.";
        watchHistory = [];
    } else {
        watchHistory = historyResult.data || [];
    }
    updateProfileHeader();
    renderProfileCollections();
    renderContinueWatching();
}

async function loadProfileData() {
    if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    avatarPreviewUrl = null;
    profile = null;
    profileAvatarUrl = null;
    watchHistory = [];
    watchedAnimeCount = 0;
    profileErrorMessage = "";
    updateProfileHeader();
    renderProfileCollections();
    renderContinueWatching();
    if (!currentUser || !supabaseClient) {
        return;
    }

    const userId = currentUser.id;
    const { data, error } = await supabaseClient
        .from("profiles")
        .select("display_name,avatar_path")
        .eq("user_id", currentUser.id)
        .maybeSingle();
    if (currentUser?.id !== userId) return;
    if (error) {
        console.error("Falha ao carregar o perfil.", error);
        profileErrorMessage = "Execute a versão atualizada de supabase-setup.sql para ativar o perfil.";
        profile = null;
        profileAvatarUrl = null;
        updateProfileHeader();
        return;
    }

    if (data) {
        profile = data;
    } else {
        const defaultName = String(
            currentUser.user_metadata?.full_name || currentUser.user_metadata?.name || ""
        ).trim().slice(0, 40);
        const { data: createdProfile, error: createError } = await supabaseClient
            .from("profiles")
            .insert({ user_id: currentUser.id, display_name: defaultName })
            .select("display_name,avatar_path")
            .single();
        if (currentUser?.id !== userId) return;
        if (createError) {
            console.error("Falha ao criar o perfil.", createError);
            profileErrorMessage = "Não foi possível criar o perfil. Confira as políticas do Supabase.";
            profile = null;
            updateProfileHeader();
            return;
        }
        profile = createdProfile;
    }

    profileAvatarUrl = null;
    if (profile.avatar_path) {
        const { data: signedAvatar, error: avatarError } = await supabaseClient
            .storage
            .from(AVATAR_BUCKET)
            .createSignedUrl(profile.avatar_path, 3600);
        if (currentUser?.id !== userId) return;
        if (avatarError) {
            console.error("Falha ao carregar a foto privada do perfil.", avatarError);
            profileErrorMessage = "Não foi possível carregar sua foto. Confira o bucket privado de avatares.";
        } else {
            profileAvatarUrl = signedAvatar.signedUrl;
        }
    }

    await loadWatchData();
    if (currentUser?.id !== userId) return;
    updateProfileHeader();
}

async function openProfile(tabName) {
    if (!currentUser) {
        requestAccount("Entre ou crie uma conta para acessar seu perfil.");
        return;
    }
    await loadProfileData();
    profileDialog.querySelector("#profileDisplayName").value = profile?.display_name || "";
    profileDialog.querySelector("#profilePhoto").value = "";
    profileDialog.querySelector("#profileMessage").textContent = profileErrorMessage;
    setProfileTab(tabName);
    if (!profileDialog.open) profileDialog.showModal();
}

function showRankPromotion(rank) {
    const messages = {
        Amador: "Sua jornada anime começou com tudo. Continue explorando!",
        Semipro: "Você já conhece muitos mundos. A próxima maratona espera!",
        Profissa: "Esse catálogo não tem mais segredos para você!",
        Lenda: "Seu nome já ecoa entre os grandes fãs de anime!",
        "Quase Otaku": "Falta pouco para alcançar o nível supremo!",
        Otakeiro: "Uma coleção incrível. Você está quase no topo!",
        "Imperador animeiro": "O trono é seu. Sua lenda está completa!"
    };
    const toast = document.querySelector("#rankToast");
    document.querySelector("#rankToastName").textContent = rank.name;
    document.querySelector("#rankToastMessage").textContent = messages[rank.name] || "Nova conquista desbloqueada!";
    toast.hidden = false;
    toast.classList.remove("show");
    window.requestAnimationFrame(() => toast.classList.add("show"));
    window.clearTimeout(rankToastTimer);
    rankToastTimer = window.setTimeout(() => {
        toast.classList.remove("show");
        toast.hidden = true;
    }, 7000);
}

async function recordEpisodeView(episode) {
    if (!currentUser || !supabaseClient) return;
    const userId = currentUser.id;
    const previousRank = rankForCount(watchedAnimeCount);
    const { error } = await supabaseClient.rpc("record_episode_view", {
        p_episode_id: episode.id
    });
    if (currentUser?.id !== userId) return;
    if (error) {
        console.error("Falha ao salvar o histórico do episódio.", error);
        if (profileDialog.open) {
            profileDialog.querySelector("#profileMessage").textContent =
                "Não foi possível salvar o histórico. Confira a configuração do Supabase.";
        }
        return;
    }

    await loadWatchData();
    const currentRank = rankForCount(watchedAnimeCount);
    if (currentRank.index > previousRank.index) showRankPromotion(currentRank);
}

profileDialog.querySelector(".profile-tabs").addEventListener("click", event => {
    const tab = event.target.closest("[data-profile-tab]");
    if (tab) setProfileTab(tab.dataset.profileTab);
});

profileDialog.addEventListener("click", event => {
    const favorite = event.target.closest("[data-profile-favorite]");
    if (favorite) {
        toggleFavorite(favorite.dataset.profileFavorite);
        return;
    }
    const animeButton = event.target.closest("[data-profile-anime]");
    if (animeButton) {
        const anime = animes.find(item => String(item.id) === animeButton.dataset.profileAnime);
        if (anime) {
            profileDialog.close();
            openAnimeModal(anime);
        }
    }
});

document.querySelector("#profileButton").addEventListener("click", () => openProfile("account"));
document.querySelector("#rankToastClose").addEventListener("click", () => {
    window.clearTimeout(rankToastTimer);
    document.querySelector("#rankToast").hidden = true;
});

document.querySelector("#profilePhoto").addEventListener("change", event => {
    const file = event.currentTarget.files[0];
    const message = profileDialog.querySelector("#profileMessage");
    message.textContent = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 3 * 1024 * 1024) {
        message.textContent = "Escolha JPG, PNG ou WebP com até 3 MB.";
        event.currentTarget.value = "";
        return;
    }
    if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    avatarPreviewUrl = URL.createObjectURL(file);
    updateProfileHeader();
});

profileDialog.querySelector("#profileForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity() || !currentUser || !supabaseClient) return;
    const message = profileDialog.querySelector("#profileMessage");
    const displayName = String(new FormData(form).get("display_name") || "").trim();
    if (!displayName) {
        message.textContent = "Informe um nome para o perfil.";
        return;
    }
    const file = profileDialog.querySelector("#profilePhoto").files[0];
    let avatarPath = profile?.avatar_path || null;

    if (file) {
        const { error: uploadError } = await supabaseClient.storage
            .from(AVATAR_BUCKET)
            .upload(`${currentUser.id}/avatar`, file, {
                upsert: true,
                contentType: file.type,
                cacheControl: "3600"
            });
        if (uploadError) {
            message.textContent = "Não foi possível enviar a foto. Confira o bucket e as permissões.";
            console.error("Falha ao enviar foto de perfil.", uploadError);
            return;
        }
        avatarPath = `${currentUser.id}/avatar`;
    }

    const { data, error } = await supabaseClient
        .from("profiles")
        .upsert({
            user_id: currentUser.id,
            display_name: displayName,
            avatar_path: avatarPath,
            updated_at: new Date().toISOString()
        }, { onConflict: "user_id" })
        .select("display_name,avatar_path")
        .single();
    if (error) {
        message.textContent = "Não foi possível salvar o perfil. Confira as políticas do Supabase.";
        console.error("Falha ao salvar perfil.", error);
        return;
    }

    profile = data;
    if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    avatarPreviewUrl = null;
    await loadProfileData();
    message.textContent = "Perfil salvo com sucesso.";
});

function renderGenreControls() {
    const genres = [...new Set([
        ...DEFAULT_GENRES.map(([value]) => value),
        ...animes.flatMap(anime => Array.isArray(anime.genres) ? anime.genres : [])
    ])];
    if (!genres.includes(activeGenre)) activeGenre = "Todos";
    const labels = new Map(DEFAULT_GENRES);
    document.querySelector("#genreList").innerHTML = [
        ["Todos", "Todos"],
        ...genres.map(genre => [genre, labels.get(genre) || genre])
    ].map(([value, label]) => `
        <button class="genre ${activeGenre === value ? "active" : ""}" type="button" data-genre="${escapeHtml(value)}" aria-pressed="${activeGenre === value}">${escapeHtml(label)}</button>
    `).join("");
}

function updateAdminControls() {
    adminAccessButton.textContent = !currentUser ? "Entrar" : isAdmin ? "Admin · Sair" : "Sair";
    adminAccessButton.setAttribute(
        "aria-label",
        !currentUser ? "Entrar ou criar conta" : isAdmin ? "Administrador conectado; sair" : "Sair da conta"
    );
    addAnimeButton.hidden = !isAdmin;
    adminAuditButton.hidden = !isAdmin;
    updateProfileHeader();
}

async function checkAdmin(session) {
    const previousUserId = currentUser?.id || null;
    currentUser = session?.user || null;
    if (previousUserId !== (currentUser?.id || null)) {
        if (profileDialog.open) profileDialog.close();
        const key = currentUser ? `${FAVORITES_KEY}:${currentUser.id}` : FAVORITES_KEY;
        const userFavorites = readStorage(key, []);
        favorites = new Set(Array.isArray(userFavorites) ? userFavorites : []);
        updateFavoriteCount();
        await loadProfileData();
    }
    if (!session || !supabaseClient) {
        isAdmin = false;
        updateAdminControls();
        return false;
    }
    const { data, error } = await supabaseClient.rpc("is_site_admin");
    if (error) {
        isAdmin = false;
        updateAdminControls();
        setStatus("Nao foi possivel validar o administrador. Execute supabase-setup.sql e confira a configuracao.", "error");
        console.error("Falha ao verificar permissao administrativa.", error);
        return null;
    }
    isAdmin = data === true;
    updateAdminControls();
    if (isAdmin) setStatus("Sessao administrativa ativa.", "success");
    return isAdmin;
}

async function loadCatalog() {
    if (!supabaseClient) {
        animes = [];
        renderGenreControls();
        renderAnimes();
        renderRanking();
        renderProfileCollections();
        setHero(null);
        return;
    }
    setStatus("Carregando catalogo...", "");
    const requestUserId = currentUser?.id || null;
    const { data, error } = await supabaseClient
        .from("animes")
        .select("*, anime_episodes(*), anime_season_embeds(*)")
        .order("created_at", { ascending: false });

    if (requestUserId !== (currentUser?.id || null)) return;
    if (error) {
        animes = [];
        renderAnimes();
        renderRanking();
        renderProfileCollections();
        setHero(null);
        setStatus("Falha ao carregar o catalogo. Confira o banco e execute supabase-setup.sql.", "error");
        console.error("Falha ao carregar catalogo.", error);
        return;
    }
    animes = (data || []).map(anime => ({
        ...anime,
        publication_status: anime.publication_status || "published",
        titleEnglish: anime.title,
        image: anime.image_url,
        banner: anime.banner_url || anime.image_url,
        episodes: episodeList(anime).length
    }));
    const favoritesSyncError = currentUser ? await loadFavoritesFromAccount() : "";
    if (requestUserId !== (currentUser?.id || null)) return;
    renderGenreControls();
    renderAnimes();
    renderRanking();
    renderProfileCollections();
    renderContinueWatching();
    setHero(animes[0] || null);
    setStatus(
        favoritesSyncError || (isAdmin ? "Sessao administrativa ativa." : currentUser ? "Conta conectada." : ""),
        favoritesSyncError ? "error" : isAdmin ? "success" : ""
    );
}

function isFavorite(id) {
    return favorites.has(String(id));
}

function updateFavoriteCount() {
    elements.favoriteCount.textContent = favorites.size;
}

function saveFavoriteCache(userId, ids) {
    try {
        localStorage.setItem(`${FAVORITES_KEY}:${userId}`, JSON.stringify(ids));
    } catch (error) {
        console.error("Nao foi possivel salvar os favoritos neste navegador.", error);
    }
}

async function loadFavoritesFromAccount() {
    const userId = currentUser?.id;
    if (!userId || !supabaseClient) return "";
    const favoriteKey = `${FAVORITES_KEY}:${userId}`;
    const localIds = readStorage(favoriteKey, []);
    const validAnimeIds = new Set(animes
        .filter(anime => isAdmin || anime.publication_status === "published")
        .map(anime => String(anime.id)));
    const localFavorites = [...new Set((Array.isArray(localIds) ? localIds : [])
        .map(String)
        .filter(id => validAnimeIds.has(id)))];
    const { data, error } = await supabaseClient
        .from("user_favorites")
        .select("anime_id")
        .eq("user_id", userId);
    if (currentUser?.id !== userId) return "";
    if (error) {
        favorites = new Set(localFavorites);
        updateFavoriteCount();
        console.error("Falha ao carregar os favoritos sincronizados.", error);
        return "Favoritos disponíveis neste navegador; não foi possível sincronizá-los com a conta.";
    }

    const accountFavorites = [...new Set((data || [])
        .map(row => String(row.anime_id))
        .filter(id => validAnimeIds.has(id)))];
    const mergedFavorites = [...new Set([...accountFavorites, ...localFavorites])];
    const favoritesToSync = localFavorites
        .filter(id => !accountFavorites.includes(id))
        .map(animeId => ({ user_id: userId, anime_id: animeId }));
    let syncError = null;
    if (favoritesToSync.length) {
        const result = await supabaseClient
            .from("user_favorites")
            .upsert(favoritesToSync, { onConflict: "user_id,anime_id", ignoreDuplicates: true });
        syncError = result.error;
    }
    if (currentUser?.id !== userId) return "";

    favorites = new Set(mergedFavorites);
    saveFavoriteCache(userId, mergedFavorites);
    updateFavoriteCount();
    if (syncError) {
        console.error("Falha ao migrar favoritos locais para a conta.", syncError);
        return "Alguns favoritos permanecem neste navegador e ainda não foram sincronizados.";
    }
    return "";
}

async function toggleFavorite(id) {
    if (!currentUser) {
        requestAccount("Entre ou crie uma conta para salvar seus favoritos.");
        return;
    }
    const userId = currentUser.id;
    const key = String(id);
    const wasFavorite = favorites.has(key);
    const previousFavorites = new Set(favorites);
    wasFavorite ? favorites.delete(key) : favorites.add(key);
    saveFavoriteCache(userId, [...favorites]);
    updateFavoriteCount();
    renderAnimes();
    renderRanking();
    updateHeroFavorite();
    renderProfileCollections();

    const query = wasFavorite
        ? supabaseClient.from("user_favorites").delete().eq("user_id", userId).eq("anime_id", key)
        : supabaseClient.from("user_favorites").insert({ user_id: userId, anime_id: key });
    const { error } = await query;
    if (currentUser?.id !== userId) return;
    if (error) {
        favorites = previousFavorites;
        saveFavoriteCache(userId, [...favorites]);
        updateFavoriteCount();
        renderAnimes();
        renderRanking();
        updateHeroFavorite();
        renderProfileCollections();
        setStatus("Não foi possível sincronizar o favorito. Confira a migração e as permissões do Supabase.", "error");
        console.error("Falha ao sincronizar favorito.", error);
    }
}

function filteredAnimes() {
    return animes.filter(anime => {
        const title = `${anime.title || ""} ${anime.titleEnglish || ""}`.toLowerCase();
        const genreMatch = activeGenre === "Todos" || (anime.genres || []).includes(activeGenre);
        return title.includes(searchTerm.toLowerCase()) && genreMatch;
    });
}

function renderAnimes() {
    const filtered = filteredAnimes();
    elements.grid.innerHTML = filtered.map(anime => `
        <article class="anime-card" data-id="${escapeHtml(anime.id)}" tabindex="0">
            <div class="poster-wrap">
                <img src="${escapeHtml(anime.image)}" alt="${escapeHtml(anime.title)}" loading="lazy">
                <span class="card-score">★ ${Number(anime.score || 0).toFixed(1)}</span>
                ${isAdmin && anime.publication_status === "draft" ? '<span class="anime-card-draft">Rascunho</span>' : ""}
                <button class="card-favorite ${isFavorite(anime.id) ? "active" : ""}" type="button" data-favorite="${escapeHtml(anime.id)}" aria-label="${isFavorite(anime.id) ? "Remover" : "Adicionar"} ${escapeHtml(anime.title)} ${isFavorite(anime.id) ? "dos" : "aos"} favoritos" aria-pressed="${isFavorite(anime.id)}">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78Z"/></svg>
                </button>
            </div>
            <h3>${escapeHtml(anime.titleEnglish || anime.title)}</h3>
            <p>${escapeHtml(anime.format || "TV")} · ${anime.year || "Ano nao informado"} · ${new Set(episodeList(anime).map(episode => Number(episode.season_number || 1))).size} temporadas</p>
        </article>
    `).join("");
    elements.empty.hidden = filtered.length !== 0;
    if (!filtered.length) {
        elements.empty.querySelector("span").textContent = animes.length ? "Sem resultados" : "Catalogo vazio";
        elements.empty.querySelector("p").textContent = animes.length
            ? "Tente buscar por outro titulo ou genero."
            : isAdmin ? "Use Adicionar anime para criar o primeiro titulo." : "O catalogo ainda nao tem animes.";
    }
}

function renderRanking() {
    const ranked = [...animes].sort((a, b) => Number(b.score || 0) - Number(a.score || 0)).slice(0, 6);
    elements.ranking.innerHTML = ranked.map((anime, index) => `
        <article class="ranking-card" data-id="${escapeHtml(anime.id)}" tabindex="0">
            <span class="rank">${String(index + 1).padStart(2, "0")}</span>
            <img src="${escapeHtml(anime.image)}" alt="${escapeHtml(anime.title)}" loading="lazy">
            <div>
                <h3>${escapeHtml(anime.titleEnglish || anime.title)}</h3>
                <p>★ ${Number(anime.score || 0).toFixed(1)}</p>
            </div>
        </article>
    `).join("");
}

function updateHeroFavorite() {
    const heroButton = document.querySelector("#heroFavorite");
    const hero = animes[0];
    heroButton.disabled = !hero;
    heroButton.classList.toggle("active", Boolean(hero && isFavorite(hero.id)));
    heroButton.setAttribute("aria-pressed", String(Boolean(hero && isFavorite(hero.id))));
    heroButton.setAttribute(
        "aria-label",
        hero ? `${isFavorite(hero.id) ? "Remover" : "Adicionar"} ${hero.title} ${isFavorite(hero.id) ? "dos" : "aos"} favoritos` : "Favorito indisponível"
    );
}

function setHero(anime) {
    elements.hero.hidden = !anime;
    if (!anime) {
        updateHeroFavorite();
        return;
    }
    document.querySelector("#heroBackdrop").style.backgroundImage = `url("${anime.banner || anime.image}")`;
    document.querySelector("#heroTitle").textContent = anime.titleEnglish || anime.title;
    document.querySelector("#heroRating").textContent = Number(anime.score || 0).toFixed(1);
    document.querySelector("#heroYear").textContent = anime.year || "Ano nao informado";
    document.querySelector("#heroEpisodes").textContent = `${episodeList(anime).length} episodios`;
    document.querySelector(".hero-meta .badge").textContent = anime.age_rating || anime.format || "Anime";
    document.querySelector("#heroSynopsis").textContent = anime.synopsis || "";
    updateHeroFavorite();
}

async function deleteAnime(anime) {
    const confirmed = isAdmin && await confirmAction({
        title: "Remover anime?",
        message: `Remover "${anime.title}" e todos os episódios cadastrados? Esta ação não pode ser desfeita.`,
        confirmLabel: "Remover anime"
    });
    if (!confirmed) return;
    const { error } = await supabaseClient.from("animes").delete().eq("id", anime.id);
    if (error) {
        setStatus("Nao foi possivel remover o anime.", "error");
        console.error("Falha ao remover anime.", error);
        return;
    }
    elements.modal.close();
    await loadCatalog();
}

async function publishAnime(anime) {
    if (!isAdmin || !anime || anime.publication_status === "published") return;
    const confirmed = await confirmAction({
        title: "Publicar anime?",
        message: `"${anime.title}" e os episódios publicados ficarão visíveis no catálogo.`,
        confirmLabel: "Publicar"
    });
    if (!confirmed) return;
    const { error } = await supabaseClient
        .from("animes")
        .update({ publication_status: "published" })
        .eq("id", anime.id);
    if (error) {
        setStatus("Não foi possível publicar o anime. Confira as permissões e a migração do banco.", "error");
        console.error("Falha ao publicar anime.", error);
        return;
    }
    await loadCatalog();
    const publishedAnime = animes.find(item => String(item.id) === String(anime.id));
    if (publishedAnime) openAnimeModal(publishedAnime);
}

async function publishEpisode(episodeId) {
    if (!isAdmin || !activeAnime) return;
    const episode = episodeList(activeAnime).find(item => String(item.id) === String(episodeId));
    if (!episode || episode.publication_status === "published") return;
    const confirmed = await confirmAction({
        title: "Publicar episódio?",
        message: activeAnime.publication_status === "published"
            ? `O episódio ${episode.episode_number} da temporada ${episode.season_number || 1} ficará visível para todos.`
            : `O episódio será marcado como publicado, mas continuará privado até o anime "${activeAnime.title}" ser publicado.`,
        confirmLabel: "Publicar"
    });
    if (!confirmed) return;
    const animeId = activeAnime.id;
    const { error } = await supabaseClient
        .from("anime_episodes")
        .update({ publication_status: "published" })
        .eq("id", episode.id);
    if (error) {
        setStatus("Não foi possível publicar o episódio. Confira as permissões e a migração do banco.", "error");
        console.error("Falha ao publicar episódio.", error);
        return;
    }
    await loadCatalog();
    const updatedAnime = animes.find(item => String(item.id) === String(animeId));
    if (updatedAnime) openAnimeModal(updatedAnime);
}

function formatAuditValue(value) {
    if (value === null || value === undefined || value === "") return "—";
    if (Array.isArray(value)) return value.map(formatAuditValue).join(", ");
    if (typeof value === "object") return JSON.stringify(value);
    return String(value);
}

function auditDetailsMarkup(entry) {
    const before = entry.old_data || {};
    const after = entry.new_data || {};
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])]
        .filter(field => !["id", "anime_id", "created_at", "updated_at"].includes(field))
        .filter(field => entry.operation !== "UPDATE" || JSON.stringify(before[field]) !== JSON.stringify(after[field]));
    if (!fields.length) return "";

    const fieldLabels = {
        age_rating: "Classificação",
        banner_url: "Banner",
        episode_number: "Número do episódio",
        format: "Formato",
        genres: "Gêneros",
        image_url: "Pôster",
        publication_status: "Publicação",
        iframe_url: "URL do iframe",
        season_number: "Temporada",
        status: "Status",
        synopsis: "Sinopse",
        title: "Título",
        video_url: "Link do vídeo",
        year: "Ano"
    };
    return `<details class="admin-audit-details">
        <summary>Ver dados (${fields.length})</summary>
        <dl>${fields.map(field => {
            const label = fieldLabels[field] || field.replace(/_/g, " ");
            const oldValue = entry.operation === "INSERT" ? after[field] : before[field];
            const newValue = entry.operation === "DELETE" ? before[field] : after[field];
            const values = entry.operation === "INSERT"
                ? `<span>Valor: ${escapeHtml(formatAuditValue(oldValue))}</span>`
                : entry.operation === "DELETE"
                    ? `<span>Valor: ${escapeHtml(formatAuditValue(newValue))}</span>`
                    : `<span>Antes: ${escapeHtml(formatAuditValue(oldValue))}</span><span>Depois: ${escapeHtml(formatAuditValue(newValue))}</span>`;
            return `<div><dt>${escapeHtml(label)}</dt><dd>${values}</dd></div>`;
        }).join("")}</dl>
    </details>`;
}

function renderAuditEntries(data, list, emptyMessage) {
    if (!data?.length) {
        list.innerHTML = `<li class="admin-audit-empty">${escapeHtml(emptyMessage)}</li>`;
        return;
    }

    const actionLabels = { INSERT: "criado", UPDATE: "atualizado", DELETE: "removido" };
    list.innerHTML = data.map(entry => {
        const snapshot = entry.new_data || entry.old_data || {};
        const entityName = entry.entity_type === "episode"
            ? snapshot.title || `T${snapshot.season_number || 1} · Episódio ${snapshot.episode_number || ""}`
            : entry.entity_type === "season"
                ? `Temporada ${snapshot.season_number || ""}`
                : snapshot.title || "Anime";
        const entityLabel = entry.entity_type === "episode"
            ? "Episódio"
            : entry.entity_type === "season" ? "Iframe de temporada" : "Anime";
        const action = actionLabels[entry.operation] || "alterado";
        const date = new Date(entry.created_at);
        const dateLabel = Number.isNaN(date.getTime())
            ? ""
            : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
        const actor = entry.actor_user_id === currentUser?.id ? "Você" : "Administrador";
        return `<li class="admin-audit-item">
            <div class="admin-audit-summary">
                <span>${actor} ${action} ${entityLabel.toLowerCase()}: ${escapeHtml(entityName)}</span>
                <time>${escapeHtml(dateLabel)}</time>
            </div>
            ${auditDetailsMarkup(entry)}
        </li>`;
    }).join("");
}

async function loadAnimeAudit(animeId) {
    const generation = ++animeAuditRequestGeneration;
    const list = elements.modalContent.querySelector("#animeAuditHistory");
    if (!list || !isAdmin || !supabaseClient) return;
    const { data, error } = await supabaseClient
        .from("anime_change_log")
        .select("actor_user_id,entity_type,operation,old_data,new_data,created_at")
        .eq("anime_id", animeId)
        .order("created_at", { ascending: false })
        .limit(30);
    if (generation !== animeAuditRequestGeneration || String(activeAnime?.id) !== String(animeId)) return;
    if (error) {
        list.innerHTML = '<li class="admin-audit-empty">Histórico indisponível. Execute a migração do Supabase.</li>';
        console.error("Falha ao carregar o histórico administrativo.", error);
        return;
    }
    renderAuditEntries(data, list, "Ainda não há alterações registradas.");
}

async function openAdminAuditHistory() {
    if (!isAdmin || !supabaseClient) return;
    const generation = ++globalAuditRequestGeneration;
    const list = document.querySelector("#adminAuditEntries");
    const status = document.querySelector("#adminAuditStatus");
    list.innerHTML = "";
    status.textContent = "Carregando histórico...";
    adminAuditDialog.showModal();
    const { data, error } = await supabaseClient
        .from("anime_change_log")
        .select("anime_id,actor_user_id,entity_type,operation,old_data,new_data,created_at")
        .order("created_at", { ascending: false })
        .limit(100);
    if (generation !== globalAuditRequestGeneration || !adminAuditDialog.open) return;
    if (error) {
        status.textContent = "Histórico indisponível. Execute a migração atualizada do Supabase.";
        console.error("Falha ao carregar o histórico administrativo global.", error);
        return;
    }
    status.textContent = "";
    renderAuditEntries(data, list, "Ainda não há alterações registradas.");
}

function openAnimeModal(anime) {
    if (!anime) return;
    activeAnime = anime;
    const episodes = episodeList(anime);
    const seasonEmbeds = (anime.anime_season_embeds || [])
        .slice()
        .sort((left, right) => Number(left.season_number) - Number(right.season_number));
    const seasons = [...new Set([
        ...episodes.map(episode => Number(episode.season_number || 1)),
        ...seasonEmbeds.map(embed => Number(embed.season_number))
    ])].sort((left, right) => left - right);
    elements.modalContent.innerHTML = `
        <div class="modal-banner"></div>
        <div class="modal-info">
            <img src="${escapeHtml(anime.image)}" alt="${escapeHtml(anime.title)}">
            <div class="modal-text">
                <h2>${escapeHtml(anime.titleEnglish || anime.title)}</h2>
                ${isAdmin ? `<span class="publication-label">${anime.publication_status === "published" ? "Publicado" : "Rascunho — pré-visualização"}</span>` : ""}
                <div class="modal-meta">★ ${Number(anime.score || 0).toFixed(1)} · ${anime.year || "Ano nao informado"} · ${escapeHtml(anime.format || "TV")} · ${escapeHtml(animeStatusLabel(anime.status))} · ${escapeHtml(anime.age_rating || "Classificação livre")} · ${episodes.length} episodios</div>
                <p>${escapeHtml(anime.synopsis || "Descricao indisponivel.")}</p>
                ${anime.genres?.length ? `<p class="anime-genres">${anime.genres.map(genre => `<span>${escapeHtml(genre)}</span>`).join("")}</p>` : ""}
                ${isAdmin ? '<button class="small-action" type="button" data-edit-anime>Editar informações do anime</button>' : ""}
                ${isAdmin && anime.publication_status !== "published" ? '<button class="primary-button publish-anime-button" type="button" data-publish-anime>Publicar anime</button>' : ""}
                <div class="episode-heading">
                    <h3>Temporadas e episodios</h3>
                    ${isAdmin ? '<button class="small-action" type="button" data-add-episode>+ Adicionar episodio</button>' : ""}
                    ${isAdmin ? '<button class="small-action" type="button" data-add-season-embed>+ Iframe de temporada</button>' : ""}
                </div>
                ${seasons.length ? seasons.map(season => {
                    const seasonEmbed = seasonEmbeds.find(embed => Number(embed.season_number) === season);
                    const seasonEpisodes = episodes.map((episode, index) => ({ episode, index }))
                        .filter(item => Number(item.episode.season_number || 1) === season);
                    const generatedDraftCount = seasonEmbed
                        ? generatedSeasonEpisodes(anime, seasonEmbed)
                            .filter(episode => episode.publication_status === "draft").length
                        : 0;
                    return `
                    <section class="season-group">
                        <div class="season-group-heading">
                            <h4>Temporada ${season}</h4>
                            ${isAdmin && !seasonEmbed ? `<button class="small-action" type="button" data-add-season-embed="${season}">+ Iframe da temporada</button>` : ""}
                            ${seasonEmbed && !seasonEpisodes.length && (isAdmin || seasonEmbed.publication_status === "published") ? `<button class="season-embed-play" type="button" data-play-season-embed="${escapeHtml(seasonEmbed.id)}">▶ Assistir temporada inteira</button>` : ""}
                            ${isAdmin && generatedDraftCount ? `<button class="episode-publish" type="button" data-publish-season-episodes="${escapeHtml(seasonEmbed.id)}">Publicar ${generatedDraftCount} ${generatedDraftCount === 1 ? "episódio" : "episódios"}</button>` : ""}
                            ${isAdmin && seasonEmbed ? `<button class="small-action" type="button" data-generate-season-episodes="${escapeHtml(seasonEmbed.id)}">Gerar episódios individuais</button>${seasonEmbed.publication_status === "draft" ? `<button class="episode-publish" type="button" data-publish-season-embed="${escapeHtml(seasonEmbed.id)}">Publicar</button>` : ""}<button class="episode-edit" type="button" data-edit-season-embed="${escapeHtml(seasonEmbed.id)}">Editar iframe</button><button class="episode-delete" type="button" data-delete-season-embed="${escapeHtml(seasonEmbed.id)}" aria-label="Remover iframe da temporada ${season}">×</button>` : ""}
                            ${isAdmin ? `<button class="danger-button season-remove-button" type="button" data-delete-season="${season}" aria-label="Remover temporada ${season} e todos os episódios">Remover temporada</button>` : ""}
                        </div>
                        ${seasonEmbed && isAdmin && seasonEmbed.publication_status === "draft" ? '<p class="publication-label">Iframe da temporada em rascunho</p>' : ""}
                        ${seasonEpisodes.length ? `<ol class="episode-list">${seasonEpisodes.map(({ episode, index }) => `
                            <li>
                                <button class="episode-play" type="button" data-play-episode="${index}">
                                    <span class="episode-number">${String(episode.episode_number).padStart(2, "0")}</span>
                                    <span>${escapeHtml(episode.title || `Episodio ${episode.episode_number}`)}${isAdmin && episode.publication_status === "draft" ? ' <small class="publication-label">Rascunho</small>' : ""}</span>
                                    <span class="episode-play-icon">▶</span>
                                </button>
                                ${isAdmin ? `${episode.publication_status === "draft" ? `<button class="episode-publish" type="button" data-publish-episode="${escapeHtml(episode.id)}">Publicar</button>` : ""}<button class="episode-edit" type="button" data-edit-episode="${escapeHtml(episode.id)}" aria-label="Editar episodio ${episode.episode_number}">Editar</button><button class="episode-delete" type="button" data-delete-episode="${escapeHtml(episode.id)}" aria-label="Remover episodio ${episode.episode_number}">×</button>` : ""}
                            </li>
                        `).join("")}</ol>` : '<p class="field-hint">Nenhum episódio individual nesta temporada.</p>'}
                    </section>
                `}).join("") : '<p class="field-hint">Nenhum episodio cadastrado.</p>'}
                ${isAdmin ? '<section class="admin-audit"><h3>Histórico de alterações</h3><ol class="admin-audit-list" id="animeAuditHistory"><li class="admin-audit-empty">Carregando histórico…</li></ol></section>' : ""}
                ${isAdmin ? '<button class="danger-button" type="button" data-delete-anime>Remover anime</button>' : ""}
            </div>
        </div>
    `;
    const banner = elements.modalContent.querySelector(".modal-banner");
    banner.style.backgroundImage = `linear-gradient(90deg, rgba(9,9,15,.15), rgba(9,9,15,.55)), url("${anime.banner || anime.image}")`;
    if (!elements.modal.open) elements.modal.showModal();
    if (isAdmin) void loadAnimeAudit(anime.id);
}

const episodeSourcesList = episodeDialog.querySelector("#episodeSourcesList");
const editableEpisodeProviders = [
    ["direct", "Player nativo (MP4/WebM)"],
    ["embedmovies", "Embed (EmbedMovies)"],
    ["vimeo", "Vimeo"],
    ["google_drive", "Google Drive"]
];

function episodeProviderLabel(provider) {
    return ({
        direct: "Player nativo",
        embedmovies: "Embed",
        vimeo: "Vimeo",
        google_drive: "Google Drive",
        embed: "Fonte antiga",
        telegram: "Fonte antiga"
    })[provider] || "Fonte";
}

function episodeSourceRowHtml(source = {}) {
    const provider = String(source.provider || "direct");
    const options = [...editableEpisodeProviders];
    const legacyProvider = ["embed", "telegram"].includes(provider) ? provider : "";
    if (!options.some(([value]) => value === provider)) {
        options.push([provider, "Fonte antiga (substitua ou remova)"]);
    }
    return `
        <div class="episode-source-row"${legacyProvider ? ` data-legacy-provider="${legacyProvider}"` : ""}>
            <div class="form-row two-column">
                <label>Reprodutor
                    <select data-source-provider required>
                        ${options.map(([value, label]) => `<option value="${escapeHtml(value)}"${value === provider ? " selected" : ""}>${escapeHtml(label)}</option>`).join("")}
                    </select>
                </label>
                <label>Link
                    <input data-source-url type="text" inputmode="url" required value="${escapeHtml(source.video_url || "")}" placeholder="URL HTTPS">
                </label>
            </div>
            <p class="field-hint link-status" data-source-status aria-live="polite"></p>
            <button class="episode-source-remove" type="button" data-remove-episode-source>Remover opção</button>
        </div>
    `;
}

function addEpisodeSourceRow(source) {
    episodeSourcesList.insertAdjacentHTML("beforeend", episodeSourceRowHtml(source));
    updateEpisodeSourceStatus(episodeSourcesList.lastElementChild, false);
}

function updateEpisodeSourceStatus(row, allowDetection) {
    const providerSelect = row.querySelector("[data-source-provider]");
    const urlInput = row.querySelector("[data-source-url]");
    const status = row.querySelector("[data-source-status]");
    const value = urlInput.value.trim();
    if (!value) {
        status.textContent = "Informe a URL HTTPS desta fonte.";
        status.dataset.kind = "";
        return;
    }

    const detectedProvider = detectEpisodeProvider(value);
    if (allowDetection && detectedProvider &&
        [...providerSelect.options].some(option => option.value === detectedProvider)) {
        providerSelect.value = detectedProvider;
    }
    const provider = providerSelect.value;
    const normalizedUrl = normalizedEpisodeVideoUrl(value, provider);
    if (!normalizedUrl) {
        status.textContent = provider === "google_drive"
            ? "Use um link compartilhável válido do Google Drive."
            : provider === "vimeo"
                ? "Use um link válido de vídeo do Vimeo."
                : provider === "embedmovies"
                    ? "Use HTTPS com endereço em embedmovies.org ou myembed.biz (ou subdomínio)."
                    : provider === "embed" || provider === "telegram"
                        ? "Essa fonte antiga precisa ser substituída por uma opção disponível."
                        : "Link inválido para este reprodutor. Confira HTTPS e o formato do vídeo.";
        status.dataset.kind = "error";
        return;
    }

    status.dataset.kind = "success";
    status.textContent = provider === "google_drive"
        ? "Confirme que o arquivo permite acesso a quem tem o link."
        : provider === "embedmovies"
            ? "Embed reconhecido; será usado somente o endereço seguro do iframe."
            : provider === "vimeo"
                ? "Link do Vimeo reconhecido."
                : "Fonte pronta. Confirme se o vídeo está acessível.";
}

function episodeSourcesForForm(episode) {
    if (!episode) return [{ provider: "direct", video_url: "" }];
    return [
        { provider: episode.provider || "direct", video_url: episode.video_url || "" },
        ...(Array.isArray(episode.alternate_sources) ? episode.alternate_sources : [])
    ];
}

async function addEpisode(anime, episode = null) {
    const form = episodeDialog.querySelector("#addEpisodeForm");
    episodeDialog.querySelector(".form-message").textContent = "";
    form.reset();
    episodeSourcesList.replaceChildren();
    form.dataset.animeId = anime.id;
    document.querySelector("#bulkEpisodesFile").value = "";
    document.querySelector("#bulkImportStatus").textContent = "";
    document.querySelector("#bulkImportButton").textContent = "Importar episódios";
    document.querySelector("#bulkImportButton").disabled = true;
    const bulkImportPanel = document.querySelector("#bulkImportPanel");
    bulkImportPanel.hidden = Boolean(episode);
    bulkImportPanel.open = false;
    preparedBulkEpisodes = [];
    bulkImportAnimeId = String(anime.id);
    if (episode) {
        form.dataset.episodeId = episode.id;
        form.elements.season_number.value = episode.season_number || 1;
        form.elements.episode_number.value = episode.episode_number;
        form.elements.title.value = episode.title || "";
        form.elements.publication_status.value = episode.publication_status || "published";
        episodeSourcesForForm(episode).forEach(addEpisodeSourceRow);
        episodeDialog.querySelector("#episodeFormTitle").textContent = "Editar episodio";
    } else {
        delete form.dataset.episodeId;
        const seasons = episodeList(anime).map(item => Number(item.season_number || 1));
        form.elements.season_number.value = seasons.length ? Math.max(...seasons) : 1;
        addEpisodeSourceRow();
        episodeDialog.querySelector("#episodeFormTitle").textContent = "Adicionar episodio";
    }
    episodeDialog.showModal();
}

function openSeasonEmbedForm(anime, seasonNumber = null, seasonEmbed = null) {
    if (!isAdmin || !anime) return;
    const form = seasonEmbedDialog.querySelector("#seasonEmbedForm");
    form.reset();
    delete form.dataset.seasonEmbedId;
    form.dataset.animeId = anime.id;
    const existingSeasons = [
        ...episodeList(anime).map(episode => Number(episode.season_number || 1)),
        ...(anime.anime_season_embeds || []).map(embed => Number(embed.season_number))
    ];
    form.elements.season_number.value = seasonEmbed?.season_number
        || seasonNumber
        || (existingSeasons.length ? Math.max(...existingSeasons) + 1 : 1);
    form.elements.publication_status.value = seasonEmbed?.publication_status || "draft";
    form.elements.iframe_url.value = seasonEmbed?.iframe_url || "";
    if (seasonEmbed) form.dataset.seasonEmbedId = seasonEmbed.id;
    seasonEmbedDialog.querySelector("#seasonEmbedFormTitle").textContent =
        seasonEmbed ? "Editar iframe de temporada" : "Adicionar iframe de temporada";
    seasonEmbedDialog.querySelector(".form-message").textContent = "";
    seasonEmbedDialog.showModal();
}

function openSeasonEpisodeGenerationDialog(anime, seasonEmbed) {
    if (!isAdmin || !anime || !seasonEmbed) return;
    const form = seasonEpisodeGenerationDialog.querySelector("#seasonEpisodeGenerationForm");
    form.reset();
    form.dataset.animeId = anime.id;
    form.dataset.seasonEmbedId = seasonEmbed.id;
    form.elements.publication_status.value = seasonEmbed.publication_status || "draft";
    seasonEpisodeGenerationDialog.querySelector("#seasonEpisodeGenerationSource").textContent =
        `Temporada ${seasonEmbed.season_number} · ${seasonEmbed.iframe_url}`;
    seasonEpisodeGenerationDialog.querySelector(".form-message").textContent = "";
    seasonEpisodeGenerationDialog.showModal();
}

function iframeInputUrl(value) {
    const input = String(value || "").trim();
    if (/^<iframe(?:\s|>)/i.test(input)) {
        const template = document.createElement("template");
        template.innerHTML = input;
        const frames = template.content.querySelectorAll("iframe");
        if (frames.length !== 1) return null;
        return getSecureWebUrl(frames[0].getAttribute("src") || "");
    }
    return getSecureWebUrl(input);
}

function embedMoviesUrl(value) {
    const secureUrl = iframeInputUrl(value);
    if (!secureUrl) return null;
    const url = new URL(secureUrl);
    const hostname = url.hostname.toLowerCase();
    const allowedDomains = ["embedmovies.org", "myembed.biz"];
    return !url.port && allowedDomains.some(domain =>
        hostname === domain || hostname.endsWith(`.${domain}`)
    )
        ? secureUrl
        : null;
}

function embedMoviesSeriesDetails(value) {
    const secureUrl = embedMoviesUrl(value);
    if (!secureUrl) return null;
    const url = new URL(secureUrl);
    const match = url.pathname.match(/^\/serie\/([1-9]\d*)\/([1-9]\d*)\/?$/i);
    if (!match) return null;
    return {
        origin: url.origin,
        seriesId: match[1],
        seasonNumber: Number(match[2])
    };
}

function embedMoviesEpisodeUrl(series, episodeNumber) {
    if (!series || !Number.isInteger(episodeNumber) || episodeNumber < 1) return null;
    return embedMoviesUrl(
        `${series.origin}/serie/${series.seriesId}/${series.seasonNumber}/${episodeNumber}`
    );
}

function generatedSeasonEpisodes(anime, seasonEmbed) {
    const series = embedMoviesSeriesDetails(seasonEmbed?.iframe_url);
    if (!anime || !series || series.seasonNumber !== Number(seasonEmbed.season_number)) return [];
    return episodeList(anime).filter(episode => {
        const episodeNumber = Number(episode.episode_number);
        const generatedUrl = embedMoviesEpisodeUrl(series, episodeNumber);
        const storedUrl = episode.provider === "embedmovies" ? embedMoviesUrl(episode.video_url) : null;
        if (!generatedUrl || !storedUrl || Number(episode.season_number || 1) !== series.seasonNumber) return false;
        const expected = new URL(generatedUrl);
        const actual = new URL(storedUrl);
        return actual.origin === expected.origin &&
            actual.pathname.replace(/\/+$/, "") === expected.pathname;
    });
}

function googleDrivePreviewUrl(value) {
    try {
        const secureUrl = getSecureWebUrl(value);
        if (!secureUrl) return null;
        const url = new URL(secureUrl);
        if (url.hostname !== "drive.google.com") return null;
        const pathMatch = url.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
        const id = pathMatch?.[1] || url.searchParams.get("id");
        if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) return null;
        return `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`;
    } catch {
        return null;
    }
}

function safeEmbedUrl(value) {
    const secureUrl = getSecureWebUrl(value);
    if (!secureUrl) return null;
    const url = new URL(secureUrl);

    if (["youtu.be", "youtube.com", "www.youtube.com", "m.youtube.com", "www.youtube-nocookie.com"].includes(url.hostname)) {
        const pathMatch = url.pathname.match(/^\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})\/?$/);
        const videoId = url.hostname === "youtu.be"
            ? url.pathname.split("/").filter(Boolean)[0]
            : url.searchParams.get("v") || pathMatch?.[1];
        if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
        return `https://www.youtube-nocookie.com/embed/${videoId}`;
    }

    if (["vimeo.com", "www.vimeo.com", "player.vimeo.com"].includes(url.hostname)) {
        const videoId = url.hostname === "player.vimeo.com"
            ? url.pathname.match(/^\/video\/(\d+)\/?$/)?.[1]
            : url.pathname.match(/^\/(\d+)\/?$/)?.[1];
        if (!videoId) return null;
        return `https://player.vimeo.com/video/${videoId}`;
    }

    return null;
}

function vimeoEmbedUrl(value) {
    const secureUrl = getSecureWebUrl(value);
    if (!secureUrl) return null;
    const url = new URL(secureUrl);
    if (!["vimeo.com", "www.vimeo.com", "player.vimeo.com"].includes(url.hostname)) return null;
    return safeEmbedUrl(secureUrl);
}

function telegramPostPath(value) {
    const secureUrl = getSecureWebUrl(value);
    if (!secureUrl) return null;
    const url = new URL(secureUrl);
    if (!["t.me", "www.t.me"].includes(url.hostname)) return null;
    const match = url.pathname.match(/^\/([A-Za-z0-9_]{5,32})\/([1-9]\d*)\/?$/);
    return match ? `${match[1]}/${match[2]}` : null;
}

function detectEpisodeProvider(value) {
    if (embedMoviesUrl(value)) return "embedmovies";
    const secureUrl = getSecureWebUrl(value);
    if (!secureUrl) return null;
    const url = new URL(secureUrl);
    if (url.hostname === "drive.google.com") return "google_drive";
    if (telegramPostPath(secureUrl)) return "telegram";
    if (["vimeo.com", "www.vimeo.com", "player.vimeo.com"].includes(url.hostname)) return "vimeo";
    if (["youtu.be", "youtube.com", "www.youtube.com", "m.youtube.com", "www.youtube-nocookie.com"].includes(url.hostname)) {
        return "embed";
    }
    if (/\.(mp4|webm)$/i.test(url.pathname)) return "direct";
    return null;
}

function normalizedEpisodeVideoUrl(value, provider) {
    if (provider === "embedmovies") return embedMoviesUrl(value);
    const secureUrl = getSecureWebUrl(value);
    if (!secureUrl) return null;
    if (provider === "google_drive") return googleDrivePreviewUrl(secureUrl) ? secureUrl : null;
    if (provider === "telegram") return telegramPostPath(secureUrl) ? secureUrl : null;
    if (provider === "vimeo") return vimeoEmbedUrl(secureUrl);
    if (provider === "embed") return safeEmbedUrl(secureUrl);
    if (provider === "direct") {
        const detectedProvider = detectEpisodeProvider(secureUrl);
        return detectedProvider && detectedProvider !== "direct" ? null : secureUrl;
    }
    return null;
}

function normalizeImportHeader(value) {
    return String(value || "")
        .trim()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
}

function parseCsvRows(source) {
    const text = String(source).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const header = text.split("\n", 1)[0];
    const commaCount = (header.match(/,/g) || []).length;
    const semicolonCount = (header.match(/;/g) || []).length;
    const delimiter = semicolonCount > commaCount ? ";" : ",";
    const rows = [];
    let fields = [];
    let field = "";
    let quoted = false;

    for (let index = 0; index < text.length; index += 1) {
        const character = text[index];
        if (character === '"') {
            if (quoted && text[index + 1] === '"') {
                field += '"';
                index += 1;
            } else if (quoted) {
                quoted = false;
            } else if (!field) {
                quoted = true;
            } else {
                field += character;
            }
        } else if (character === delimiter && !quoted) {
            fields.push(field.trim());
            field = "";
        } else if (character === "\n" && !quoted) {
            fields.push(field.trim());
            if (fields.some(value => value !== "")) rows.push(fields);
            fields = [];
            field = "";
        } else {
            field += character;
        }
    }
    if (quoted) throw new Error("O CSV tem um campo de texto com aspas sem fechamento.");
    fields.push(field.trim());
    if (fields.some(value => value !== "")) rows.push(fields);
    if (rows.length < 2) throw new Error("O CSV precisa ter uma linha de cabeçalho e pelo menos um episódio.");

    const headers = rows[0].map(normalizeImportHeader);
    if (headers.some(headerName => !headerName)) throw new Error("O cabeçalho CSV contém uma coluna sem nome.");
    return rows.slice(1).map(row => Object.fromEntries(
        headers.map((headerName, index) => [headerName, row[index] || ""])
    ));
}

function readImportField(record, aliases) {
    for (const alias of aliases) {
        const value = record[normalizeImportHeader(alias)];
        if (value !== undefined && String(value).trim() !== "") return String(value).trim();
    }
    return "";
}

function prepareBulkEpisodes(records, anime) {
    if (!Array.isArray(records) || !records.length) throw new Error("O arquivo não contém episódios para importar.");
    if (records.length > 500) throw new Error("Importe no máximo 500 episódios por vez.");
    const existing = new Set(episodeList(anime).map(episode =>
        `${Number(episode.season_number || 1)}:${Number(episode.episode_number)}`
    ));
    const seen = new Set();

    return records.map((record, index) => {
        const row = Object.fromEntries(Object.entries(record || {}).map(([key, value]) => [
            normalizeImportHeader(key),
            value == null ? "" : String(value).trim()
        ]));
        const rowLabel = `Registro ${index + 1}`;
        const seasonNumber = Number(readImportField(row, ["season_number", "season", "temporada"]) || 1);
        const episodeNumber = Number(readImportField(row, ["episode_number", "episode", "episodio", "numero_do_episodio"]));
        const title = readImportField(row, ["title", "episode_title", "titulo", "titulo_do_episodio"]);
        const rawUrl = readImportField(row, ["video_url", "url", "link", "video"]);
        const providerValue = normalizeImportHeader(readImportField(row, ["provider", "source", "fonte", "provedor"]));

        if (!Number.isInteger(seasonNumber) || seasonNumber < 1 || seasonNumber > 2147483647) {
            throw new Error(`${rowLabel}: temporada deve ser um inteiro positivo.`);
        }
        if (!Number.isInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 2147483647) {
            throw new Error(`${rowLabel}: informe um número de episódio inteiro e positivo.`);
        }
        if (title.length > 120) throw new Error(`${rowLabel}: o título pode ter no máximo 120 caracteres.`);
        if (!rawUrl) throw new Error(`${rowLabel}: URL do vídeo não informada.`);

        const providerAliases = {
            direct: "direct",
            video_direto: "direct",
            google_drive: "google_drive",
            drive: "google_drive",
            embedmovies: "embedmovies",
            embed_movies: "embedmovies",
            embed: "embed",
            youtube: "embed",
            vimeo: "vimeo"
        };
        const provider = providerValue
            ? providerAliases[providerValue]
            : detectEpisodeProvider(rawUrl) || "direct";
        if (!provider) throw new Error(`${rowLabel}: fonte "${providerValue}" não reconhecida.`);
        if (provider === "telegram") {
            throw new Error(`${rowLabel}: Telegram não está mais disponível para novos episódios.`);
        }
        const videoUrl = normalizedEpisodeVideoUrl(rawUrl, provider);
        if (!videoUrl) {
            throw new Error(`${rowLabel}: link inválido para a fonte ${provider}. Confira HTTPS e o domínio esperado para essa fonte.`);
        }

        const key = `${seasonNumber}:${episodeNumber}`;
        if (existing.has(key) || seen.has(key)) {
            throw new Error(`${rowLabel}: episódio ${episodeNumber} da temporada ${seasonNumber} já existe ou está duplicado no arquivo.`);
        }
        seen.add(key);
        return {
            anime_id: anime.id,
            season_number: seasonNumber,
            episode_number: episodeNumber,
            title,
            video_url: videoUrl,
            provider
        };
    });
}

let preparedBulkEpisodes = [];
let bulkImportAnimeId = "";
const bulkEpisodesFile = document.querySelector("#bulkEpisodesFile");
const bulkImportStatus = document.querySelector("#bulkImportStatus");
const bulkImportButton = document.querySelector("#bulkImportButton");

document.querySelector("#downloadEpisodeTemplate").addEventListener("click", () => {
    const csv = [
        "season_number,episode_number,title,video_url,provider",
        "1,1,Episodio 1,https://exemplo.com/episodio-1.mp4,direct"
    ].join("\r\n");
    const objectUrl = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const downloadLink = document.createElement("a");
    downloadLink.href = objectUrl;
    downloadLink.download = "reis-anime-episodios.csv";
    document.body.append(downloadLink);
    downloadLink.click();
    downloadLink.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
});

bulkEpisodesFile.addEventListener("change", async event => {
    preparedBulkEpisodes = [];
    bulkImportButton.disabled = true;
    bulkImportStatus.textContent = "";
    const file = event.currentTarget.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
        bulkImportStatus.textContent = "O arquivo é maior que o limite de 2 MB.";
        return;
    }

    const animeId = episodeDialog.querySelector("#addEpisodeForm").dataset.animeId;
    const anime = animes.find(item => String(item.id) === String(animeId));
    if (!anime) {
        bulkImportStatus.textContent = "Não foi possível identificar o anime atual. Feche e abra o cadastro novamente.";
        return;
    }
    bulkImportStatus.textContent = "Lendo e validando o arquivo…";
    try {
        const content = await file.text();
        if (episodeDialog.querySelector("#addEpisodeForm").dataset.animeId !== animeId) return;
        let records;
        if (/\.json$/i.test(file.name)) {
            const parsed = JSON.parse(content.replace(/^\uFEFF/, ""));
            records = Array.isArray(parsed) ? parsed : parsed.episodes;
        } else {
            records = parseCsvRows(content);
        }
        const publicationStatus = document.querySelector("#bulkEpisodePublicationStatus").value;
        preparedBulkEpisodes = prepareBulkEpisodes(records, anime).map(episode => ({
            ...episode,
            publication_status: publicationStatus
        }));
        bulkImportAnimeId = String(animeId);
        const episodeCount = preparedBulkEpisodes.length;
        const episodeNoun = episodeCount === 1 ? "episódio" : "episódios";
        const validationLabel = episodeCount === 1 ? "validado" : "validados";
        bulkImportStatus.textContent = `${episodeCount} ${episodeNoun} ${validationLabel}. A importação será enviada como uma única operação.`;
        bulkImportButton.textContent = `Importar ${episodeCount} ${episodeNoun}`;
        bulkImportButton.disabled = false;
    } catch (error) {
        preparedBulkEpisodes = [];
        bulkImportStatus.textContent = error.message || "Não foi possível validar o arquivo.";
        console.error("Falha ao validar a importação de episódios.", error);
    }
});

bulkImportButton.addEventListener("click", async () => {
    const form = episodeDialog.querySelector("#addEpisodeForm");
    const animeId = String(form.dataset.animeId || "");
    if (!isAdmin || !supabaseClient || !preparedBulkEpisodes.length || animeId !== bulkImportAnimeId) {
        bulkImportStatus.textContent = "Importação indisponível. Reabra o cadastro do anime e selecione um arquivo válido.";
        return;
    }

    bulkImportButton.disabled = true;
    bulkImportStatus.textContent = "Importando episódios…";
    try {
        const publicationStatus = document.querySelector("#bulkEpisodePublicationStatus").value;
        const episodesToInsert = preparedBulkEpisodes.map(episode => ({
            ...episode,
            publication_status: publicationStatus
        }));
        const { error } = await supabaseClient.from("anime_episodes").insert(episodesToInsert);
        if (error) throw error;
    } catch (error) {
        bulkImportButton.disabled = false;
        bulkImportStatus.textContent = "A importação falhou. Nenhum episódio foi salvo; confira duplicatas, permissões e conexão.";
        console.error("Falha ao importar episódios em lote.", error);
        return;
    }

    preparedBulkEpisodes = [];
    bulkEpisodesFile.value = "";
    bulkImportStatus.textContent = "Episódios importados com sucesso.";
    episodeDialog.close();
    await loadCatalog();
    const updatedAnime = animes.find(item => String(item.id) === animeId);
    if (updatedAnime) openAnimeModal(updatedAnime);
});

episodeSourcesList.addEventListener("input", event => {
    const row = event.target.closest(".episode-source-row");
    if (row && event.target.matches("[data-source-url]")) updateEpisodeSourceStatus(row, true);
});
episodeSourcesList.addEventListener("change", event => {
    const row = event.target.closest(".episode-source-row");
    if (row && event.target.matches("[data-source-provider]")) updateEpisodeSourceStatus(row, false);
});
episodeSourcesList.addEventListener("click", event => {
    const removeButton = event.target.closest("[data-remove-episode-source]");
    if (!removeButton) return;
    const rows = episodeSourcesList.querySelectorAll(".episode-source-row");
    if (rows.length === 1) {
        episodeDialog.querySelector(".form-message").textContent = "Cada episódio precisa ter pelo menos uma opção de reprodução.";
        return;
    }
    removeButton.closest(".episode-source-row").remove();
});
episodeDialog.querySelector("#addEpisodeSource").addEventListener("click", () => {
    episodeDialog.querySelector(".form-message").textContent = "";
    addEpisodeSourceRow();
});

episodeDialog.querySelector("#addEpisodeForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const message = episodeDialog.querySelector(".form-message");
    const sourceRows = [...episodeSourcesList.querySelectorAll(".episode-source-row")];
    if (!sourceRows.length) {
        message.textContent = "Adicione pelo menos uma opção de reprodução.";
        return;
    }
    const sources = [];
    for (const [index, row] of sourceRows.entries()) {
        const provider = row.querySelector("[data-source-provider]").value;
        const rawUrl = row.querySelector("[data-source-url]").value.trim();
        const isNewProvider = editableEpisodeProviders.some(([value]) => value === provider);
        const isExistingLegacyProvider = Boolean(form.dataset.episodeId) &&
            row.dataset.legacyProvider === provider &&
            ["embed", "telegram"].includes(provider);
        const videoUrl = isNewProvider || isExistingLegacyProvider
            ? normalizedEpisodeVideoUrl(rawUrl, provider)
            : null;
        if (!videoUrl) {
            updateEpisodeSourceStatus(row, false);
            message.textContent = `Corrija a opção de reprodução ${index + 1} antes de salvar.`;
            row.querySelector("[data-source-url]").focus();
            return;
        }
        sources.push({ provider, video_url: videoUrl });
    }
    const episode = {
        anime_id: form.dataset.animeId,
        season_number: Number(data.get("season_number")),
        episode_number: Number(data.get("episode_number")),
        title: String(data.get("title")).trim(),
        video_url: sources[0].video_url,
        provider: sources[0].provider,
        alternate_sources: sources.slice(1),
        publication_status: String(data.get("publication_status"))
    };
    const query = form.dataset.episodeId
        ? supabaseClient.from("anime_episodes").update(episode).eq("id", form.dataset.episodeId)
        : supabaseClient.from("anime_episodes").insert(episode);
    const { error } = await query;
    if (error) {
        message.textContent = /alternate_sources|anime_episodes_(provider|vimeo_url)_check/i.test(String(error.message || ""))
            ? "Atualize o banco executando o supabase-setup.sql atualizado no SQL Editor do Supabase."
            : "Nao foi possivel salvar. Confira se esse episodio ja existe nesta temporada.";
        console.error("Falha ao salvar episodio.", error);
        return;
    }
    const animeId = form.dataset.animeId;
    episodeDialog.close();
    await loadCatalog();
    const anime = animes.find(item => item.id === animeId);
    if (anime) openAnimeModal(anime);
});

seasonEmbedDialog.querySelector("#seasonEmbedForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity() || !isAdmin || !supabaseClient) return;
    const data = new FormData(form);
    const seasonNumber = Number(data.get("season_number"));
    const iframeUrl = embedMoviesUrl(String(data.get("iframe_url")).trim());
    const message = seasonEmbedDialog.querySelector(".form-message");
    if (!Number.isInteger(seasonNumber) || seasonNumber < 1) {
        message.textContent = "Informe um número inteiro de temporada maior que zero.";
        return;
    }
    if (!iframeUrl) {
        message.textContent = "Use HTTPS com src em embedmovies.org ou myembed.biz (ou subdomínio).";
        return;
    }
    const seasonEmbed = {
        anime_id: form.dataset.animeId,
        season_number: seasonNumber,
        iframe_url: iframeUrl,
        publication_status: String(data.get("publication_status"))
    };
    const query = form.dataset.seasonEmbedId
        ? supabaseClient.from("anime_season_embeds").update(seasonEmbed).eq("id", form.dataset.seasonEmbedId)
        : supabaseClient.from("anime_season_embeds").insert(seasonEmbed);
    const { error } = await query;
    if (error) {
        const errorDetails = [error.code, error.message].filter(Boolean).join(" — ");
        message.textContent = error.code === "23505"
            ? "Já existe um iframe cadastrado para essa temporada. Edite o iframe existente ou escolha outra temporada."
            : error.code === "23514"
                ? `O banco rejeitou o endereço ou os dados. Execute novamente o supabase-setup.sql atualizado. ${errorDetails}`
                : `Não foi possível salvar o iframe. ${errorDetails || "Confira as permissões e a configuração do Supabase."}`;
        console.error("Falha ao salvar iframe da temporada.", error);
        return;
    }
    const animeId = form.dataset.animeId;
    seasonEmbedDialog.close();
    await loadCatalog();
    const anime = animes.find(item => String(item.id) === animeId);
    if (anime) openAnimeModal(anime);
});

seasonEpisodeGenerationDialog.querySelector("#seasonEpisodeGenerationForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity() || !isAdmin || !supabaseClient) return;
    const data = new FormData(form);
    const episodeCount = Number(data.get("episode_count"));
    const message = seasonEpisodeGenerationDialog.querySelector(".form-message");
    if (!Number.isInteger(episodeCount) || episodeCount < 1 || episodeCount > 500) {
        message.textContent = "Informe uma quantidade inteira entre 1 e 500.";
        return;
    }

    const anime = animes.find(item => String(item.id) === form.dataset.animeId);
    const seasonEmbed = (anime?.anime_season_embeds || [])
        .find(embed => String(embed.id) === form.dataset.seasonEmbedId);
    const series = embedMoviesSeriesDetails(seasonEmbed?.iframe_url);
    if (!anime || !seasonEmbed || !series) {
        message.textContent = "O iframe salvo precisa usar o padrão de temporada /serie/ID/TEMPORADA/. Edite o iframe e tente novamente.";
        return;
    }
    if (series.seasonNumber !== Number(seasonEmbed.season_number)) {
        message.textContent = `A temporada do link (${series.seasonNumber}) não corresponde à temporada cadastrada (${seasonEmbed.season_number}). Edite o iframe ou corrija a temporada.`;
        return;
    }

    const existingNumbers = new Set(episodeList(anime)
        .filter(episode => Number(episode.season_number || 1) === series.seasonNumber)
        .map(episode => Number(episode.episode_number)));
    const publicationStatus = String(data.get("publication_status"));
    const episodesToInsert = [];
    for (let episodeNumber = 1; episodeNumber <= episodeCount; episodeNumber += 1) {
        if (existingNumbers.has(episodeNumber)) continue;
        const videoUrl = embedMoviesEpisodeUrl(series, episodeNumber);
        if (!videoUrl) {
            message.textContent = `Não foi possível validar o link do episódio ${episodeNumber}.`;
            return;
        }
        episodesToInsert.push({
            anime_id: anime.id,
            season_number: series.seasonNumber,
            episode_number: episodeNumber,
            title: `Episódio ${episodeNumber}`,
            video_url: videoUrl,
            provider: "embedmovies",
            publication_status: publicationStatus
        });
    }

    if (!episodesToInsert.length) {
        message.textContent = `Os episódios de 1 a ${episodeCount} já estão cadastrados. Nenhum registro foi alterado.`;
        return;
    }
    const { error } = await supabaseClient.from("anime_episodes").insert(episodesToInsert);
    if (error) {
        const errorDetails = [error.code, error.message].filter(Boolean).join(" — ");
        message.textContent = `Não foi possível gerar os episódios. ${errorDetails || "Confira as permissões e a configuração do Supabase."}`;
        console.error("Falha ao gerar episódios a partir do iframe da temporada.", error);
        return;
    }

    const createdCount = episodesToInsert.length;
    const skippedCount = episodeCount - createdCount;
    await loadCatalog();
    const updatedAnime = animes.find(item => String(item.id) === String(anime.id));
    if (updatedAnime) openAnimeModal(updatedAnime);
    message.textContent = skippedCount
        ? `${createdCount} episódios criados; ${skippedCount} já existentes foram mantidos.`
        : `${createdCount} episódios criados individualmente.`;
});

async function editEpisode(episodeId) {
    const episode = episodeList(activeAnime).find(item => String(item.id) === String(episodeId));
    if (episode) await addEpisode(activeAnime, episode);
}

async function removeEpisode(episodeId) {
    const confirmed = isAdmin && await confirmAction({
        title: "Remover episódio?",
        message: "Este episódio será removido permanentemente do catálogo.",
        confirmLabel: "Remover episódio"
    });
    if (!confirmed) return;
    const animeId = activeAnime.id;
    const { error } = await supabaseClient.from("anime_episodes").delete().eq("id", episodeId);
    if (error) {
        setStatus("Nao foi possivel remover o episodio.", "error");
        console.error("Falha ao remover episodio.", error);
        return;
    }
    await loadCatalog();
    const anime = animes.find(item => item.id === animeId);
    if (anime) openAnimeModal(anime);
}

async function editSeasonEmbed(seasonEmbedId) {
    const seasonEmbed = (activeAnime?.anime_season_embeds || [])
        .find(embed => String(embed.id) === String(seasonEmbedId));
    if (seasonEmbed) openSeasonEmbedForm(activeAnime, seasonEmbed.season_number, seasonEmbed);
}

async function publishSeasonEmbed(seasonEmbedId) {
    const seasonEmbed = (activeAnime?.anime_season_embeds || [])
        .find(embed => String(embed.id) === String(seasonEmbedId));
    if (!isAdmin || !seasonEmbed) return;
    const confirmed = await confirmAction({
        title: "Publicar iframe da temporada?",
        message: "O iframe ficará disponível para visitantes quando o anime também estiver publicado.",
        confirmLabel: "Publicar iframe"
    });
    if (!confirmed) return;
    const animeId = activeAnime.id;
    const { error } = await supabaseClient
        .from("anime_season_embeds")
        .update({ publication_status: "published" })
        .eq("id", seasonEmbedId);
    if (error) {
        setStatus("Não foi possível publicar o iframe da temporada.", "error");
        console.error("Falha ao publicar iframe da temporada.", error);
        return;
    }
    await loadCatalog();
    const anime = animes.find(item => String(item.id) === animeId);
    if (anime) openAnimeModal(anime);
}

async function publishGeneratedSeasonEpisodes(seasonEmbedId) {
    if (!isAdmin || !supabaseClient || !activeAnime) return;
    const seasonEmbed = (activeAnime.anime_season_embeds || [])
        .find(embed => String(embed.id) === String(seasonEmbedId));
    if (!seasonEmbed) return;
    const draftEpisodes = generatedSeasonEpisodes(activeAnime, seasonEmbed)
        .filter(episode => episode.publication_status === "draft");
    if (!draftEpisodes.length) return;
    const confirmed = await confirmAction({
        title: `Publicar ${draftEpisodes.length} ${draftEpisodes.length === 1 ? "episódio" : "episódios"}?`,
        message: `Todos os episódios individuais gerados para a temporada ${seasonEmbed.season_number} serão publicados. Eles ficarão visíveis quando o anime também estiver publicado.`,
        confirmLabel: "Publicar episódios"
    });
    if (!confirmed) return;

    const animeId = activeAnime.id;
    const { error } = await supabaseClient
        .from("anime_episodes")
        .update({ publication_status: "published" })
        .in("id", draftEpisodes.map(episode => episode.id));
    if (error) {
        setStatus("Não foi possível publicar os episódios gerados.", "error");
        console.error("Falha ao publicar episódios individuais da temporada.", error);
        return;
    }

    await loadCatalog();
    const anime = animes.find(item => String(item.id) === String(animeId));
    if (anime) openAnimeModal(anime);
    const episodeLabel = draftEpisodes.length === 1 ? "episódio foi" : "episódios foram";
    setStatus(`${draftEpisodes.length} ${episodeLabel} publicado${draftEpisodes.length === 1 ? "" : "s"} na temporada ${seasonEmbed.season_number}.`, "success");
}

async function removeSeasonEmbed(seasonEmbedId) {
    const confirmed = isAdmin && await confirmAction({
        title: "Remover iframe da temporada?",
        message: "O iframe será removido permanentemente desta temporada.",
        confirmLabel: "Remover iframe"
    });
    if (!confirmed) return;
    const animeId = activeAnime.id;
    const { error } = await supabaseClient.from("anime_season_embeds").delete().eq("id", seasonEmbedId);
    if (error) {
        setStatus("Não foi possível remover o iframe da temporada.", "error");
        console.error("Falha ao remover iframe da temporada.", error);
        return;
    }
    await loadCatalog();
    const anime = animes.find(item => String(item.id) === animeId);
    if (anime) openAnimeModal(anime);
}

async function removeSeason(seasonNumber) {
    if (!isAdmin || !supabaseClient || !activeAnime) return;
    const animeId = activeAnime.id;
    const episodeCount = episodeList(activeAnime)
        .filter(episode => Number(episode.season_number || 1) === Number(seasonNumber)).length;
    const hasSeasonEmbed = (activeAnime.anime_season_embeds || [])
        .some(embed => Number(embed.season_number) === Number(seasonNumber));
    const itemsToRemove = [];
    if (episodeCount) itemsToRemove.push(`${episodeCount} ${episodeCount === 1 ? "episódio" : "episódios"}`);
    if (hasSeasonEmbed) itemsToRemove.push("o iframe da temporada");
    const confirmed = await confirmAction({
        title: `Remover temporada ${seasonNumber}?`,
        message: `Esta ação removerá permanentemente ${itemsToRemove.join(" e ") || "todo o conteúdo"} desta temporada, mas não afetará o anime nem as outras temporadas.`,
        confirmLabel: "Remover temporada"
    });
    if (!confirmed) return;

    const { error: episodesError } = await supabaseClient
        .from("anime_episodes")
        .delete()
        .eq("anime_id", animeId)
        .eq("season_number", seasonNumber);
    if (episodesError) {
        setStatus("Não foi possível remover os episódios da temporada.", "error");
        console.error("Falha ao remover episódios da temporada.", episodesError);
        return;
    }

    const { error: embedError } = await supabaseClient
        .from("anime_season_embeds")
        .delete()
        .eq("anime_id", animeId)
        .eq("season_number", seasonNumber);
    if (embedError) {
        await loadCatalog();
        const updatedAnime = animes.find(item => String(item.id) === String(animeId));
        if (updatedAnime) openAnimeModal(updatedAnime);
        setStatus("Os episódios foram removidos, mas não foi possível remover o iframe da temporada. Tente novamente.", "error");
        console.error("Falha ao remover o iframe da temporada depois da exclusão dos episódios.", embedError);
        return;
    }

    await loadCatalog();
    const updatedAnime = animes.find(item => String(item.id) === String(animeId));
    if (updatedAnime) openAnimeModal(updatedAnime);
    setStatus(`A temporada ${seasonNumber} e seus episódios foram removidos.`, "success");
}

function savedProgressKey(episode) {
    return `${PROGRESS_KEY}:${currentUser?.id || "guest"}:${episode.id}`;
}

function updateWatchHistoryProgress(episode, position, duration) {
    const anime = activeAnime || animes.find(item => String(item.id) === String(episode.anime_id));
    if (!anime) return;
    const now = new Date().toISOString();
    const existing = watchHistory.find(item => String(item.episode_id) === String(episode.id));
    const completed = Number.isFinite(duration) && duration > 0 && position >= duration - 5;
    if (existing) {
        existing.position_seconds = position;
        existing.duration_seconds = Number.isFinite(duration) && duration > 0 ? duration : null;
        existing.completed = completed;
        existing.last_watched_at = now;
    } else {
        watchHistory.unshift({
            episode_id: episode.id,
            last_watched_at: now,
            position_seconds: position,
            duration_seconds: Number.isFinite(duration) && duration > 0 ? duration : null,
            completed,
            episode: {
                ...episode,
                anime: { id: anime.id, title: anime.title, image_url: anime.image_url }
            }
        });
    }
    watchHistory.sort((a, b) => new Date(b.last_watched_at) - new Date(a.last_watched_at));
    watchHistory = watchHistory.slice(0, 100);
    renderContinueWatching();
    if (profileDialog.open) renderProfileCollections();
}

function saveEpisodeProgress(episode, position, duration, force = false, sourceProvider = activeEpisodeSource?.provider) {
    const currentPosition = Number(position);
    const currentDuration = Number.isFinite(Number(duration)) && Number(duration) > 0
        ? Number(duration)
        : null;
    if (!episode || sourceProvider !== "direct" || !Number.isFinite(currentPosition) || currentPosition < 1) {
        return Promise.resolve();
    }

    const now = Date.now();
    if (force || now - lastProgressLocalSaveAt >= 5000) {
        try {
            localStorage.setItem(savedProgressKey(episode), JSON.stringify(currentPosition));
        } catch (error) {
            console.error("Nao foi possivel salvar o progresso local do episodio.", error);
        }
        lastProgressLocalSaveAt = now;
    }

    if (!currentUser || !supabaseClient) return Promise.resolve();
    if (!force && now - lastProgressSyncAt < 15000) return Promise.resolve();
    lastProgressSyncAt = now;
    updateWatchHistoryProgress(episode, currentPosition, currentDuration || NaN);
    const userId = currentUser.id;
    const request = progressSyncQueue.then(async () => {
        if (currentUser?.id !== userId) return;
        const { error } = await supabaseClient.rpc("record_episode_progress", {
            p_episode_id: episode.id,
            p_position_seconds: currentPosition,
            p_duration_seconds: currentDuration
        });
        if (currentUser?.id !== userId) return;
        if (error) {
            console.error("Falha ao sincronizar o progresso do episodio.", error);
            document.querySelector("#playerMessage").textContent =
                "Progresso salvo neste navegador, mas não sincronizado com a conta.";
            return;
        }
    });
    progressSyncQueue = request.catch(error => {
        console.error("Falha inesperada ao sincronizar o progresso do episodio.", error);
        document.querySelector("#playerMessage").textContent =
            "Progresso salvo neste navegador, mas não sincronizado com a conta.";
    });
    return progressSyncQueue;
}

async function loadSavedEpisodeProgress(episode) {
    const localProgress = Number(readStorage(savedProgressKey(episode), 0)) || 0;
    if (!currentUser || !supabaseClient) return localProgress;
    const userId = currentUser.id;
    const { data, error } = await supabaseClient
        .from("watch_history")
        .select("position_seconds,completed")
        .eq("episode_id", episode.id)
        .maybeSingle();
    if (currentUser?.id !== userId) return localProgress;
    if (error) {
        console.error("Falha ao carregar o progresso sincronizado.", error);
        return localProgress;
    }
    if (data?.completed) return 0;
    return Math.max(localProgress, Number(data?.position_seconds) || 0);
}

function syncPlayerNavigation() {
    const episodes = episodeList(activeAnime);
    document.querySelector("#previousEpisode").disabled = activeEpisodeIndex <= 0;
    document.querySelector("#nextEpisode").disabled = activeEpisodeIndex >= episodes.length - 1;
    document.querySelector("#playerEpisodeSelect").value = String(activeEpisodeIndex);
}

function playbackSourcesForEpisode(episode) {
    const sources = [
        { provider: episode.provider || "direct", video_url: episode.video_url },
        ...(Array.isArray(episode.alternate_sources) ? episode.alternate_sources : [])
    ];
    return sources.flatMap(source => {
        const provider = String(source?.provider || "");
        const videoUrl = normalizedEpisodeVideoUrl(source?.video_url, provider);
        return videoUrl ? [{ provider, video_url: videoUrl }] : [];
    });
}

function syncPlayerSourcePicker(sources, selectedIndex = 0) {
    const select = document.querySelector("#playerSourceSelect");
    const label = document.querySelector("#playerSourceLabel");
    const totals = new Map();
    const seen = new Map();
    sources.forEach(source => totals.set(source.provider, (totals.get(source.provider) || 0) + 1));
    select.innerHTML = sources.map((source, index) => {
        const occurrence = (seen.get(source.provider) || 0) + 1;
        seen.set(source.provider, occurrence);
        const suffix = totals.get(source.provider) > 1 ? ` ${occurrence}` : "";
        return `<option value="${index}">${escapeHtml(episodeProviderLabel(source.provider) + suffix)}</option>`;
    }).join("");
    select.value = String(selectedIndex);
    label.hidden = sources.length < 2;
}

function openEpisodePlayer(anime, episodeId) {
    const episodes = episodeList(anime);
    const episodeIndex = episodes.findIndex(episode => String(episode.id) === String(episodeId));
    if (episodeIndex < 0) return;
    activeAnime = anime;
    if (elements.modal.open) elements.modal.close();
    reopenAnimeAfterPlayer = true;
    document.querySelector("#playerEpisodeSelect").innerHTML = episodes.map((episode, index) =>
        `<option value="${index}">T${episode.season_number || 1} · ${episode.episode_number}. ${escapeHtml(episode.title || `Episodio ${episode.episode_number}`)}</option>`
    ).join("");
    playerDialog.showModal();
    playEpisode(episodeIndex, true);
}

function openSeasonEmbedPlayer(anime, seasonEmbed) {
    const iframeUrl = embedMoviesUrl(seasonEmbed?.iframe_url);
    if (!iframeUrl || (!isAdmin && seasonEmbed.publication_status !== "published")) return;
    activeAnime = anime;
    if (elements.modal.open) elements.modal.close();
    reopenAnimeAfterPlayer = true;
    activePlayingEpisode = null;
    activeEpisodeSources = [];
    activeEpisodeSource = null;
    activeEpisodeIndex = -1;
    playerDialog.classList.add("season-embed-player");
    const video = document.querySelector("#animeVideo");
    const embed = document.querySelector("#episodeEmbed");
    const playerFrame = document.querySelector("#playerFrame");
    const playerLoading = document.querySelector("#playerLoading");
    const telegramWidgetContainer = document.querySelector("#telegramWidgetContainer");
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.hidden = true;
    document.querySelector("#playbackRateLabel").hidden = true;
    document.querySelector("#playerSourceLabel").hidden = true;
    document.querySelector("#playerSourceSelect").replaceChildren();
    document.querySelector("#playerAnimeTitle").textContent = anime.title;
    document.querySelector("#playerEpisodeTitle").textContent = `Temporada ${seasonEmbed.season_number} completa`;
    document.querySelector("#playerMessage").textContent = "A reprodução incorporada depende das permissões e da disponibilidade do link.";
    embed.title = `${anime.title} - Temporada ${seasonEmbed.season_number}`;
    embed.hidden = false;
    embed.onload = () => {
        playerLoading.hidden = true;
        playerFrame.classList.add("is-loaded");
    };
    playerFrame.hidden = false;
    playerFrame.classList.remove("is-telegram", "is-loaded");
    playerLoading.hidden = false;
    telegramWidgetContainer.replaceChildren();
    telegramWidgetContainer.hidden = true;
    embed.src = iframeUrl;
    playerDialog.showModal();
}

function playEpisode(index, autoplay, requestedSourceIndex = 0) {
    const episodes = episodeList(activeAnime);
    if (index < 0 || index >= episodes.length) return;
    const episode = episodes[index];
    const video = document.querySelector("#animeVideo");
    const sameEpisode = activePlayingEpisode && String(activePlayingEpisode.id) === String(episode.id);
    const sources = playbackSourcesForEpisode(episode);
    if (!sources.length) {
        if (activePlayingEpisode && !sameEpisode) {
            void saveEpisodeProgress(
                activePlayingEpisode,
                video.currentTime,
                video.duration,
                true,
                activeEpisodeSource?.provider
            );
        }
        video.pause();
        video.onloadedmetadata = null;
        video.onerror = null;
        video.onended = null;
        video.removeAttribute("src");
        video.load();
        video.hidden = true;
        document.querySelector("#playbackRateLabel").hidden = true;
        document.querySelector("#playerSourceLabel").hidden = true;
        document.querySelector("#playerSourceSelect").replaceChildren();
        const embed = document.querySelector("#episodeEmbed");
        const playerFrame = document.querySelector("#playerFrame");
        const telegramWidgetContainer = document.querySelector("#telegramWidgetContainer");
        embed.removeAttribute("src");
        embed.onload = null;
        embed.hidden = true;
        telegramWidgetContainer.replaceChildren();
        telegramWidgetContainer.hidden = true;
        playerFrame.classList.remove("is-telegram", "is-loaded");
        playerFrame.hidden = true;
        playerDialog.classList.remove("season-embed-player");
        document.querySelector("#playerMessage").textContent = "Este episódio não tem uma opção de reprodução válida.";
        activeEpisodeIndex = index;
        activePlayingEpisode = episode;
        activeEpisodeSources = [];
        activeEpisodeSource = null;
        activeEpisodeSourceIndex = 0;
        syncPlayerNavigation();
        return;
    }
    const sourceIndex = Number.isInteger(requestedSourceIndex) &&
        requestedSourceIndex >= 0 && requestedSourceIndex < sources.length
        ? requestedSourceIndex
        : 0;
    const source = sources[sourceIndex];
    if (activePlayingEpisode && (!sameEpisode || activeEpisodeSourceIndex !== sourceIndex)) {
        void saveEpisodeProgress(
            activePlayingEpisode,
            video.currentTime,
            video.duration,
            true,
            activeEpisodeSource?.provider
        );
        if (sameEpisode) lastProgressSyncAt = 0;
    }
    activePlayingEpisode = episode;
    activeEpisodeSources = sources;
    activeEpisodeSourceIndex = sourceIndex;
    activeEpisodeSource = source;
    activeEpisodeIndex = index;
    playerDialog.classList.remove("season-embed-player");
    if (!sameEpisode) {
        lastProgressSyncAt = 0;
        recordEpisodeView(episode).catch(error => {
            console.error("Falha inesperada ao salvar o histórico.", error);
            if (profileDialog.open) {
                profileDialog.querySelector("#profileMessage").textContent =
                    "Não foi possível salvar o histórico deste episódio.";
            }
        });
    }
    const embed = document.querySelector("#episodeEmbed");
    const playerFrame = document.querySelector("#playerFrame");
    const playerLoading = document.querySelector("#playerLoading");
    const telegramWidgetContainer = document.querySelector("#telegramWidgetContainer");
    document.querySelector("#playerAnimeTitle").textContent = activeAnime.title;
    document.querySelector("#playerEpisodeTitle").textContent = `Temporada ${episode.season_number || 1} · ${episode.episode_number}. ${episode.title || `Episodio ${episode.episode_number}`}`;
    document.querySelector("#playerMessage").textContent = "";
    video.pause();
    video.onloadedmetadata = null;
    video.onerror = null;
    video.onended = null;
    embed.hidden = true;
    embed.removeAttribute("src");
    embed.onload = null;
    telegramWidgetContainer.replaceChildren();
    telegramWidgetContainer.hidden = true;
    playerFrame.classList.remove("is-telegram");
    playerFrame.hidden = true;
    playerDialog.classList.remove("season-embed-player");
    playerFrame.classList.remove("is-loaded");
    playerLoading.hidden = false;
    video.hidden = source.provider !== "direct";
    document.querySelector("#playbackRateLabel").hidden = video.hidden;
    syncPlayerSourcePicker(sources, sourceIndex);
    if (video.hidden) {
        const telegramPost = source.provider === "telegram" ? telegramPostPath(source.video_url) : null;
        const embedUrl = source.provider === "google_drive"
            ? googleDrivePreviewUrl(source.video_url)
            : source.provider === "telegram"
                ? null
                : source.provider === "embedmovies"
                    ? embedMoviesUrl(source.video_url)
                    : source.provider === "vimeo"
                        ? vimeoEmbedUrl(source.video_url)
                        : source.provider === "embed"
                            ? safeEmbedUrl(source.video_url)
                            : null;
        if (source.provider === "telegram" && telegramPost) {
            playerFrame.hidden = false;
            playerFrame.classList.add("is-telegram");
            telegramWidgetContainer.hidden = false;
            const telegramWidget = document.createElement("script");
            telegramWidget.async = true;
            telegramWidget.src = "https://telegram.org/js/telegram-widget.js?1";
            telegramWidget.dataset.telegramPost = telegramPost;
            telegramWidget.dataset.width = "100%";
            telegramWidget.dataset.dark = "1";
            telegramWidget.onload = () => {
                playerLoading.hidden = true;
                playerFrame.classList.add("is-loaded");
            };
            telegramWidget.onerror = () => {
                playerLoading.hidden = true;
                document.querySelector("#playerMessage").textContent =
                    "Não foi possível carregar a publicação pública do Telegram.";
                console.error("Falha ao carregar o widget público do Telegram.");
            };
            telegramWidgetContainer.append(telegramWidget);
            document.querySelector("#playerMessage").textContent =
                "A publicação precisa continuar pública para que todos possam assistir.";
        } else if (!embedUrl) {
            document.querySelector("#playerMessage").textContent = "O link incorporado deste episodio nao e valido.";
        } else {
            embed.title = `${activeAnime.title} - ${episode.title || `Episodio ${episode.episode_number}`}`;
            playerFrame.hidden = false;
            playerFrame.classList.remove("is-loaded");
            playerLoading.hidden = false;
            embed.onload = () => {
                playerLoading.hidden = true;
                playerFrame.classList.add("is-loaded");
            };
            embed.hidden = false;
            embed.src = embedUrl;
            document.querySelector("#playerMessage").textContent = "A reprodução incorporada depende das permissões e da disponibilidade do link.";
        }
        video.removeAttribute("src");
        video.load();
    } else {
        video.src = source.video_url;
        video.load();
        video.onloadedmetadata = async () => {
            const progress = await loadSavedEpisodeProgress(episode);
            if (String(episodeList(activeAnime)[activeEpisodeIndex]?.id) !== String(episode.id)) return;
            if (progress > 5 && (!video.duration || progress < video.duration - 5)) video.currentTime = progress;
        };
        video.onerror = () => {
            document.querySelector("#playerMessage").textContent = "Nao foi possivel carregar este video. Verifique o link, o formato MP4/WebM e as permissoes do servidor.";
        };
        video.onended = () => {
            if (activeEpisodeIndex < episodes.length - 1) {
                playEpisode(activeEpisodeIndex + 1, true);
            } else {
                void saveEpisodeProgress(episode, video.currentTime, video.duration, true);
                document.querySelector("#playerMessage").textContent = "Voce chegou ao ultimo episodio.";
            }
        };
    }
    syncPlayerNavigation();
    if (autoplay && !video.hidden) {
        video.play().catch(error => {
            console.warn("A reproducao automatica foi bloqueada pelo navegador.", error);
            document.querySelector("#playerMessage").textContent = "O episodio esta pronto. Pressione Play para iniciar.";
        });
    }
}

document.querySelector("#animeVideo").addEventListener("timeupdate", event => {
    const episode = episodeList(activeAnime || {})[activeEpisodeIndex];
    if (!episode || event.currentTarget.currentTime < 1) return;
    void saveEpisodeProgress(episode, event.currentTarget.currentTime, event.currentTarget.duration);
});

document.querySelector("#animeVideo").addEventListener("error", () => {
    document.querySelector("#playerMessage").textContent = "Nao foi possivel carregar este video. Verifique o link, o formato MP4/WebM e as permissoes do servidor.";
});

document.querySelector("#playbackRate").addEventListener("change", event => {
    document.querySelector("#animeVideo").playbackRate = Number(event.target.value);
});
document.querySelector("#playerEpisodeSelect").addEventListener("change", event => playEpisode(Number(event.target.value), true));
document.querySelector("#playerSourceSelect").addEventListener("change", event => {
    const sourceIndex = Number(event.target.value);
    if (!activePlayingEpisode || sourceIndex === activeEpisodeSourceIndex) return;
    playEpisode(activeEpisodeIndex, true, sourceIndex);
});
document.querySelector("#previousEpisode").addEventListener("click", () => playEpisode(activeEpisodeIndex - 1, true));
document.querySelector("#nextEpisode").addEventListener("click", () => playEpisode(activeEpisodeIndex + 1, true));

playerDialog.addEventListener("close", () => {
    const video = document.querySelector("#animeVideo");
    const embed = document.querySelector("#episodeEmbed");
    const telegramWidgetContainer = document.querySelector("#telegramWidgetContainer");
    const playerFrame = document.querySelector("#playerFrame");
    if (activePlayingEpisode) {
        void saveEpisodeProgress(activePlayingEpisode, video.currentTime, video.duration, true, activeEpisodeSource?.provider);
    }
    video.pause();
    video.hidden = false;
    document.querySelector("#playbackRateLabel").hidden = false;
    video.removeAttribute("src");
    video.load();
    embed.removeAttribute("src");
    telegramWidgetContainer.replaceChildren();
    telegramWidgetContainer.hidden = true;
    playerFrame.classList.remove("is-telegram");
    playerFrame.hidden = true;
    playerDialog.classList.remove("season-embed-player");
    document.querySelector("#playerSourceLabel").hidden = true;
    document.querySelector("#playerSourceSelect").replaceChildren();
    embed.onload = null;
    activePlayingEpisode = null;
    activeEpisodeSources = [];
    activeEpisodeSource = null;
    activeEpisodeSourceIndex = 0;
    embed.hidden = true;
    if (reopenAnimeAfterPlayer && activeAnime) openAnimeModal(activeAnime);
    reopenAnimeAfterPlayer = false;
});

document.addEventListener("click", event => {
    const stepButton = event.target.closest("[data-number-step]");
    if (!stepButton) return;
    const input = stepButton.closest(".number-input").querySelector('input[type="number"]');
    if (stepButton.dataset.numberStep === "up") input.stepUp();
    else input.stepDown();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
});

elements.search.addEventListener("input", event => {
    searchTerm = event.target.value.trim();
    renderAnimes();
});

document.querySelector("#genreList").addEventListener("click", event => {
    const button = event.target.closest(".genre");
    if (!button) return;
    activeGenre = button.dataset.genre;
    document.querySelectorAll(".genre").forEach(item => {
        const selected = item === button;
        item.classList.toggle("active", selected);
        item.setAttribute("aria-pressed", String(selected));
    });
    renderAnimes();
});

elements.grid.addEventListener("click", event => {
    const favorite = event.target.closest("[data-favorite]");
    if (favorite) {
        event.stopPropagation();
        toggleFavorite(favorite.dataset.favorite);
        return;
    }
    const card = event.target.closest("[data-id]");
    if (card) openAnimeModal(animes.find(anime => String(anime.id) === card.dataset.id));
});

elements.grid.addEventListener("keydown", event => {
    if (!["Enter", " "].includes(event.key) || event.target.closest("button")) return;
    const card = event.target.closest("[data-id]");
    if (card) {
        event.preventDefault();
        openAnimeModal(animes.find(anime => String(anime.id) === card.dataset.id));
    }
});

elements.ranking.addEventListener("click", event => {
    const card = event.target.closest("[data-id]");
    if (card) openAnimeModal(animes.find(anime => String(anime.id) === card.dataset.id));
});

elements.ranking.addEventListener("keydown", event => {
    if (!["Enter", " "].includes(event.key)) return;
    const card = event.target.closest("[data-id]");
    if (card) {
        event.preventDefault();
        openAnimeModal(animes.find(anime => String(anime.id) === card.dataset.id));
    }
});

document.querySelector("#modalClose").addEventListener("click", () => elements.modal.close());
adminAuditButton.addEventListener("click", openAdminAuditHistory);
elements.modal.addEventListener("click", async event => {
    const seasonPlayButton = event.target.closest("[data-play-season-embed]");
    if (seasonPlayButton) {
        const seasonEmbed = (activeAnime?.anime_season_embeds || [])
            .find(embed => String(embed.id) === seasonPlayButton.dataset.playSeasonEmbed);
        if (seasonEmbed) openSeasonEmbedPlayer(activeAnime, seasonEmbed);
        return;
    }
    const playButton = event.target.closest("[data-play-episode]");
    if (playButton) {
        const episodes = episodeList(activeAnime);
        const episode = episodes[Number(playButton.dataset.playEpisode)];
        if (episode) openEpisodePlayer(activeAnime, episode.id);
        return;
    }
    if (event.target.closest("[data-add-episode]")) {
        await addEpisode(activeAnime);
        return;
    }
    const addSeasonEmbedButton = event.target.closest("[data-add-season-embed]");
    if (addSeasonEmbedButton) {
        openSeasonEmbedForm(activeAnime, addSeasonEmbedButton.dataset.addSeasonEmbed || null);
        return;
    }
    const publishGeneratedEpisodesButton = event.target.closest("[data-publish-season-episodes]");
    if (publishGeneratedEpisodesButton) {
        await publishGeneratedSeasonEpisodes(publishGeneratedEpisodesButton.dataset.publishSeasonEpisodes);
        return;
    }
    const generateSeasonEpisodesButton = event.target.closest("[data-generate-season-episodes]");
    if (generateSeasonEpisodesButton) {
        const seasonEmbed = (activeAnime?.anime_season_embeds || [])
            .find(embed => String(embed.id) === generateSeasonEpisodesButton.dataset.generateSeasonEpisodes);
        if (seasonEmbed) openSeasonEpisodeGenerationDialog(activeAnime, seasonEmbed);
        return;
    }
    const editSeasonEmbedButton = event.target.closest("[data-edit-season-embed]");
    if (editSeasonEmbedButton) {
        await editSeasonEmbed(editSeasonEmbedButton.dataset.editSeasonEmbed);
        return;
    }
    const publishSeasonEmbedButton = event.target.closest("[data-publish-season-embed]");
    if (publishSeasonEmbedButton) {
        await publishSeasonEmbed(publishSeasonEmbedButton.dataset.publishSeasonEmbed);
        return;
    }
    const deleteSeasonEmbedButton = event.target.closest("[data-delete-season-embed]");
    if (deleteSeasonEmbedButton) {
        await removeSeasonEmbed(deleteSeasonEmbedButton.dataset.deleteSeasonEmbed);
        return;
    }
    const deleteSeasonButton = event.target.closest("[data-delete-season]");
    if (deleteSeasonButton) {
        await removeSeason(Number(deleteSeasonButton.dataset.deleteSeason));
        return;
    }
    if (event.target.closest("[data-edit-anime]")) {
        await editAnime(activeAnime);
        return;
    }
    const editEpisodeButton = event.target.closest("[data-edit-episode]");
    if (editEpisodeButton) {
        await editEpisode(editEpisodeButton.dataset.editEpisode);
        return;
    }
    if (event.target.closest("[data-publish-anime]")) {
        await publishAnime(activeAnime);
        return;
    }
    const publishEpisodeButton = event.target.closest("[data-publish-episode]");
    if (publishEpisodeButton) {
        await publishEpisode(publishEpisodeButton.dataset.publishEpisode);
        return;
    }
    const deleteEpisodeButton = event.target.closest("[data-delete-episode]");
    if (deleteEpisodeButton) {
        await removeEpisode(deleteEpisodeButton.dataset.deleteEpisode);
        return;
    }
    if (event.target.closest("[data-delete-anime]")) await deleteAnime(activeAnime);
});

document.querySelector("#themeToggle").addEventListener("click", () => {
    document.body.classList.toggle("light");
    localStorage.setItem("reis-anime-theme", document.body.classList.contains("light") ? "light" : "dark");
});

document.querySelector("#favoritesButton").addEventListener("click", () => {
    if (!currentUser) {
        requestAccount("Entre ou crie uma conta para ver seus favoritos.");
        return;
    }
    openProfile("favorites");
});

document.querySelector("#heroFavorite").addEventListener("click", () => {
    if (animes[0]) toggleFavorite(animes[0].id);
});
document.querySelector("#watchButton").addEventListener("click", () => openAnimeModal(animes[0]));
document.querySelector("#continueButton").addEventListener("click", event => {
    const historyEntry = watchHistory.find(item => String(item.episode_id) === event.currentTarget.dataset.episodeId);
    const animeId = historyEntry?.episode?.anime?.id;
    const anime = animes.find(item => String(item.id) === String(animeId));
    if (anime && historyEntry) openEpisodePlayer(anime, historyEntry.episode_id);
});

async function initialize() {
    if (localStorage.getItem("reis-anime-theme") === "light") document.body.classList.add("light");
    updateFavoriteCount();
    renderAnimes();
    renderRanking();
    setHero(null);

    if (!hasSupabaseConfig) {
        setStatus("Configure supabase-config.js e o banco Supabase para carregar o catalogo e habilitar a administracao.", "error");
        return;
    }
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
        setStatus("A biblioteca Supabase nao carregou. Verifique sua conexao com a internet.", "error");
        return;
    }

    try {
        supabaseClient = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey);
    } catch (error) {
        setStatus("A configuracao Supabase e invalida. Confira a URL e a chave publica em supabase-config.js.", "error");
        console.error("Nao foi possivel inicializar o Supabase.", error);
        return;
    }
    supabaseClient.auth.onAuthStateChange((event, session) => {
        if (event === "PASSWORD_RECOVERY") showPasswordRecovery();
        window.setTimeout(() => {
            checkAdmin(session)
                .then(() => loadCatalog())
                .catch(error => {
                    console.error("Falha ao atualizar a sessao autenticada.", error);
                    setStatus("Nao foi possivel atualizar a conta. Tente recarregar a pagina.", "error");
                });
        }, 0);
    });
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) {
        setStatus("Nao foi possivel iniciar a autenticacao.", "error");
        console.error("Falha ao iniciar sessao Supabase.", error);
        return;
    }
    await checkAdmin(data.session);
    await loadCatalog();
}

initialize();
