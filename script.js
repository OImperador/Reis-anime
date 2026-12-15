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
let reopenAnimeAfterPlayer = false;
let profile = null;
let profileAvatarUrl = null;
let avatarPreviewUrl = null;
let watchHistory = [];
let watchedAnimeCount = 0;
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
                <button class="secondary-button metadata-search-button" id="metadataSearchButton" type="button">Buscar dados automaticamente</button>
                <p class="field-hint" id="metadataSearchStatus" aria-live="polite">Busque no catálogo Jikan para preencher poster e informações; revise os dados antes de salvar.</p>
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
                        <input name="score" type="number" min="0" max="10" step="0.1" value="8" required>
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

    async function searchAnimeMetadata() {
        const query = formTitleValue();
        if (!query) {
            metadataSearchStatus.textContent = "Digite o título do anime antes de buscar.";
            dialog.querySelector('input[name="title"]').focus();
            return;
        }

        const generation = ++metadataSearchGeneration;
        metadataSearchButton.disabled = true;
        metadataSearchStatus.textContent = "Buscando correspondências…";
        metadataResults.hidden = true;
        metadataCandidates = [];
        try {
            const params = new URLSearchParams({ q: query, limit: "5", sfw: "true" });
            const response = await fetch(`https://api.jikan.moe/v4/anime?${params}`);
            if (generation !== metadataSearchGeneration) return;
            if (!response.ok) {
                if (response.status === 429) throw new Error("Limite de buscas atingido. Aguarde um minuto e tente novamente.");
                throw new Error(`O catálogo de dados respondeu com erro (${response.status}).`);
            }
            const result = await response.json();
            if (generation !== metadataSearchGeneration) return;
            metadataCandidates = Array.isArray(result.data) ? result.data : [];
            if (!metadataCandidates.length) {
                metadataSearchStatus.textContent = "Nenhum resultado encontrado. Você pode preencher os dados manualmente.";
                return;
            }
            metadataResults.innerHTML = metadataCandidates.map((candidate, index) => {
                const year = candidate.year || candidate.aired?.prop?.from?.year || "";
                const type = candidate.type || "Anime";
                return `<button class="metadata-result" type="button" data-metadata-index="${index}">
                    <strong>${escapeHtml(candidate.title_english || candidate.title || "Título sem nome")}</strong>
                    <span>${escapeHtml([type, year].filter(Boolean).join(" · "))}</span>
                </button>`;
            }).join("");
            metadataResults.hidden = false;
            metadataSearchStatus.textContent = "Escolha a correspondência correta para preencher os campos.";
        } catch (error) {
            if (generation !== metadataSearchGeneration) return;
            const errorMessage = error instanceof Error ? error.message : "";
            const isNetworkError = error instanceof TypeError && /fetch|network|load failed/i.test(errorMessage);
            const isKnownApiError = errorMessage.startsWith("Limite de buscas") ||
                errorMessage.startsWith("O catálogo de dados respondeu");
            metadataSearchStatus.textContent = isNetworkError
                ? "Não foi possível conectar ao catálogo Jikan. Verifique sua conexão e tente novamente mais tarde; você pode preencher os dados manualmente."
                : isKnownApiError
                    ? errorMessage
                    : "Não foi possível concluir a busca automática. Tente novamente ou preencha as informações manualmente.";
            console.error("Falha ao consultar os metadados do anime.", error);
        } finally {
            if (generation === metadataSearchGeneration) metadataSearchButton.disabled = false;
        }
    }

    function formTitleValue() {
        return dialog.querySelector('input[name="title"]').value.trim();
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
        form.elements.age_rating.value = rating.slice(0, 20);

        const genreNames = [...new Set([
            ...(candidate.genres || []),
            ...(candidate.explicit_genres || []),
            ...(candidate.themes || []),
            ...(candidate.demographics || [])
        ].map(genre => String(genre.name || "").trim()).filter(Boolean))];
        const knownGenres = [...form.elements.genres.options].map(option => option.value);
        [...form.elements.genres.options].forEach(option => {
            option.selected = genreNames.includes(option.value);
        });
        form.elements.custom_genres.value = genreNames.filter(genre => !knownGenres.includes(genre)).join(", ");
        metadataCandidates = [];
        metadataResults.replaceChildren();
        metadataResults.hidden = true;
        metadataSearchStatus.textContent = "Dados do Jikan preenchidos. Revise as informações e as imagens antes de salvar.";
    }

    metadataSearchButton.addEventListener("click", searchAnimeMetadata);
    metadataResults.addEventListener("click", event => {
        const resultButton = event.target.closest("[data-metadata-index]");
        const candidate = metadataCandidates[Number(resultButton?.dataset.metadataIndex)];
        if (candidate) applyAnimeMetadata(candidate);
    });

    dialog.querySelector('input[name="banner"]').addEventListener("input", event => {
        delete event.currentTarget.dataset.autoFilled;
    });

    addButton.addEventListener("click", () => {
        metadataSearchGeneration += 1;
        metadataSearchButton.disabled = false;
        const form = dialog.querySelector("#addAnimeForm");
        form.reset();
        delete form.dataset.animeId;
        delete form.elements.banner.dataset.autoFilled;
        dialog.querySelector("#animeFormTitle").textContent = "Adicionar anime";
        dialog.querySelector(".form-message").textContent = "";
        metadataSearchStatus.textContent = "Busque no catálogo Jikan para preencher poster e informações; revise os dados antes de salvar.";
        metadataResults.replaceChildren();
        metadataResults.hidden = true;
        dialog.showModal();
    });

    async function editAnime(anime) {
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
        metadataSearchStatus.textContent = "Busque no catálogo Jikan para preencher poster e informações; revise os dados antes de salvar.";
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
            age_rating: String(data.get("age_rating")).trim()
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
        document.querySelectorAll(".genre").forEach(button => button.classList.toggle("active", button.dataset.genre === "Todos"));
        await loadCatalog();
        if (editedAnimeId) {
            const updatedAnime = animes.find(item => String(item.id) === String(editedAnimeId));
            if (updatedAnime && elements.modal.open) openAnimeModal(updatedAnime);
        }
        document.querySelector("#catalogo").scrollIntoView();
    });

    return { addButton, editAnime };
}

const { addButton: addAnimeButton, editAnime } = setupCatalogControls();

const episodeDialog = createDialog("form-modal", `
    <button class="modal-close" type="button" aria-label="Fechar episodio">×</button>
    <form class="anime-form" id="addEpisodeForm">
        <span class="section-kicker">Somente administrador</span>
        <h2 id="episodeFormTitle">Adicionar episodio</h2>
        <details class="bulk-import-panel" id="bulkImportPanel">
            <summary>Importar vários episódios por arquivo</summary>
            <p class="field-hint">CSV com temporada, episódio, título, URL e fonte; ou JSON com uma lista de episódios. Até 500 por importação.</p>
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
        <label>Fonte do video
            <select name="provider">
                <option value="direct">Video direto (MP4/WebM)</option>
                <option value="google_drive">Google Drive</option>
                <option value="embed">YouTube / Vimeo (incorporado)</option>
            </select>
        </label>
        <label>Titulo do episodio
            <input name="title" type="text" maxlength="120" placeholder="Opcional">
        </label>
        <label>Link do video
            <input name="video_url" type="url" required placeholder="https://exemplo.com/episodio-1.mp4">
        </label>
        <p class="field-hint link-status" id="episodeLinkStatus" aria-live="polite">Cole um link HTTPS para verificar o formato e sugerir a fonte.</p>
        <p class="field-hint">Use links HTTPS. No Drive, permita acesso a quem tiver o link. Incorporados aceitam links do YouTube ou Vimeo. Disponibilize apenas conteudo autorizado.</p>
        <p class="form-message" aria-live="polite"></p>
        <button class="primary-button" type="submit">Salvar episodio</button>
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
        <iframe id="episodeEmbed" title="Player do episodio" sandbox="allow-scripts allow-same-origin allow-presentation" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="no-referrer" hidden></iframe>
        <p class="player-message" id="playerMessage" aria-live="polite"></p>
        <div class="player-toolbar">
            <label class="player-select-label">Episodio
                <select id="playerEpisodeSelect"></select>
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
                    <span>Temporada ${Number(episode.season_number || 1)} · Episódio ${Number(episode.episode_number)}</span>
                </button>
                <time>${escapeHtml(dateLabel)}</time>
            </li>
        `;
    }).join("");
    document.querySelector("#profileHistoryEmpty").hidden = visibleHistory.length > 0;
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
            .select("episode_id,last_watched_at,episode:anime_episodes(episode_number,season_number,title,anime:animes(id,title,image_url))")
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
        <button class="genre ${activeGenre === value ? "active" : ""}" type="button" data-genre="${escapeHtml(value)}">${escapeHtml(label)}</button>
    `).join("");
}

function updateAdminControls() {
    adminAccessButton.textContent = !currentUser ? "Entrar" : isAdmin ? "Admin · Sair" : "Sair";
    adminAccessButton.setAttribute(
        "aria-label",
        !currentUser ? "Entrar ou criar conta" : isAdmin ? "Administrador conectado; sair" : "Sair da conta"
    );
    addAnimeButton.hidden = !isAdmin;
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
    const { data, error } = await supabaseClient
        .from("animes")
        .select("*, anime_episodes(*)")
        .order("created_at", { ascending: false });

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
        titleEnglish: anime.title,
        image: anime.image_url,
        banner: anime.banner_url || anime.image_url,
        episodes: episodeList(anime).length
    }));
    renderGenreControls();
    renderAnimes();
    renderRanking();
    renderProfileCollections();
    setHero(animes[0] || null);
    setStatus(
        isAdmin ? "Sessao administrativa ativa." : currentUser ? "Conta conectada." : "",
        isAdmin ? "success" : ""
    );
}

function isFavorite(id) {
    return favorites.has(String(id));
}

function updateFavoriteCount() {
    elements.favoriteCount.textContent = favorites.size;
}

function toggleFavorite(id) {
    if (!currentUser) {
        requestAccount("Entre ou crie uma conta para salvar seus favoritos.");
        return;
    }
    const key = String(id);
    favorites.has(key) ? favorites.delete(key) : favorites.add(key);
    try {
        localStorage.setItem(`${FAVORITES_KEY}:${currentUser.id}`, JSON.stringify([...favorites]));
    } catch (error) {
        console.error("Nao foi possivel salvar os favoritos.", error);
    }
    updateFavoriteCount();
    renderAnimes();
    renderRanking();
    updateHeroFavorite();
    renderProfileCollections();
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
                <button class="card-favorite ${isFavorite(anime.id) ? "active" : ""}" type="button" data-favorite="${escapeHtml(anime.id)}" aria-label="Adicionar aos favoritos">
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

function openAnimeModal(anime) {
    if (!anime) return;
    activeAnime = anime;
    const episodes = episodeList(anime);
    elements.modalContent.innerHTML = `
        <div class="modal-banner"></div>
        <div class="modal-info">
            <img src="${escapeHtml(anime.image)}" alt="${escapeHtml(anime.title)}">
            <div class="modal-text">
                <h2>${escapeHtml(anime.titleEnglish || anime.title)}</h2>
                <div class="modal-meta">★ ${Number(anime.score || 0).toFixed(1)} · ${anime.year || "Ano nao informado"} · ${escapeHtml(anime.format || "TV")} · ${escapeHtml(animeStatusLabel(anime.status))} · ${escapeHtml(anime.age_rating || "Classificação livre")} · ${episodes.length} episodios</div>
                <p>${escapeHtml(anime.synopsis || "Descricao indisponivel.")}</p>
                ${anime.genres?.length ? `<p class="anime-genres">${anime.genres.map(genre => `<span>${escapeHtml(genre)}</span>`).join("")}</p>` : ""}
                ${isAdmin ? '<button class="small-action" type="button" data-edit-anime>Editar informações do anime</button>' : ""}
                <div class="episode-heading">
                    <h3>Temporadas e episodios</h3>
                    ${isAdmin ? '<button class="small-action" type="button" data-add-episode>+ Adicionar episodio</button>' : ""}
                </div>
                ${episodes.length ? [...new Set(episodes.map(episode => Number(episode.season_number || 1)))].map(season => `
                    <section class="season-group">
                        <h4>Temporada ${season}</h4>
                        <ol class="episode-list">${episodes.map((episode, index) => ({ episode, index }))
                            .filter(item => Number(item.episode.season_number || 1) === season)
                            .map(({ episode, index }) => `
                            <li>
                                <button class="episode-play" type="button" data-play-episode="${index}">
                                    <span class="episode-number">${String(episode.episode_number).padStart(2, "0")}</span>
                                    <span>${escapeHtml(episode.title || `Episodio ${episode.episode_number}`)}</span>
                                    <span class="episode-play-icon">▶</span>
                                </button>
                                ${isAdmin ? `<button class="episode-edit" type="button" data-edit-episode="${escapeHtml(episode.id)}" aria-label="Editar episodio ${episode.episode_number}">Editar</button><button class="episode-delete" type="button" data-delete-episode="${escapeHtml(episode.id)}" aria-label="Remover episodio ${episode.episode_number}">×</button>` : ""}
                            </li>
                        `).join("")}</ol>
                    </section>
                `).join("") : '<p class="field-hint">Nenhum episodio cadastrado.</p>'}
                ${isAdmin ? '<button class="danger-button" type="button" data-delete-anime>Remover anime</button>' : ""}
            </div>
        </div>
    `;
    const banner = elements.modalContent.querySelector(".modal-banner");
    banner.style.backgroundImage = `linear-gradient(90deg, rgba(9,9,15,.15), rgba(9,9,15,.55)), url("${anime.banner || anime.image}")`;
    if (!elements.modal.open) elements.modal.showModal();
}

async function addEpisode(anime, episode = null) {
    const form = episodeDialog.querySelector("#addEpisodeForm");
    episodeDialog.querySelector(".form-message").textContent = "";
    form.reset();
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
        form.elements.provider.value = episode.provider || "direct";
        form.elements.video_url.value = episode.video_url || "";
        episodeDialog.querySelector("#episodeFormTitle").textContent = "Editar episodio";
    } else {
        delete form.dataset.episodeId;
        const seasons = episodeList(anime).map(item => Number(item.season_number || 1));
        form.elements.season_number.value = seasons.length ? Math.max(...seasons) : 1;
        episodeDialog.querySelector("#episodeFormTitle").textContent = "Adicionar episodio";
    }
    updateEpisodeLinkStatus(false);
    episodeDialog.showModal();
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

function detectEpisodeProvider(value) {
    const secureUrl = getSecureWebUrl(value);
    if (!secureUrl) return null;
    const url = new URL(secureUrl);
    if (url.hostname === "drive.google.com") return "google_drive";
    if (["youtu.be", "youtube.com", "www.youtube.com", "m.youtube.com", "www.youtube-nocookie.com", "vimeo.com", "www.vimeo.com", "player.vimeo.com"].includes(url.hostname)) {
        return "embed";
    }
    if (/\.(mp4|webm)$/i.test(url.pathname)) return "direct";
    return null;
}

function normalizedEpisodeVideoUrl(value, provider) {
    const secureUrl = getSecureWebUrl(value);
    if (!secureUrl) return null;
    if (provider === "google_drive") return googleDrivePreviewUrl(secureUrl) ? secureUrl : null;
    if (provider === "embed") return safeEmbedUrl(secureUrl);
    if (provider === "direct") return secureUrl;
    return null;
}

function updateEpisodeLinkStatus(allowDetection) {
    const input = episodeDialog.querySelector('input[name="video_url"]');
    const providerSelect = episodeDialog.querySelector('select[name="provider"]');
    const status = document.querySelector("#episodeLinkStatus");
    const value = input.value.trim();
    if (!value) {
        status.textContent = "Cole um link HTTPS para verificar o formato e sugerir a fonte.";
        status.dataset.kind = "";
        return;
    }
    const secureUrl = getSecureWebUrl(value);
    if (!secureUrl) {
        status.textContent = "Link inválido: use HTTPS e não inclua usuário ou senha na URL.";
        status.dataset.kind = "error";
        return;
    }
    const detectedProvider = detectEpisodeProvider(secureUrl);
    if (allowDetection && detectedProvider) providerSelect.value = detectedProvider;
    const provider = providerSelect.value;
    if (!normalizedEpisodeVideoUrl(secureUrl, provider)) {
        status.textContent = provider === "google_drive"
            ? "Esse link não parece ser um arquivo compartilhável válido do Google Drive."
            : provider === "embed"
                ? "Incorporação disponível apenas para vídeos válidos do YouTube ou Vimeo."
                : "A URL é HTTPS, mas a fonte direta deve servir vídeo MP4 ou WebM.";
        status.dataset.kind = "error";
        return;
    }
    status.dataset.kind = "success";
    if (provider === "google_drive") {
        status.textContent = "Google Drive reconhecido. Confirme que o arquivo permite acesso a quem tem o link.";
    } else if (provider === "embed") {
        status.textContent = "YouTube/Vimeo reconhecido e link de incorporação válido.";
    } else if (!/\.(mp4|webm)$/i.test(new URL(secureUrl).pathname)) {
        status.dataset.kind = "warning";
        status.textContent = "URL HTTPS válida. Confirme que o servidor entrega vídeo MP4/WebM e permite reprodução.";
    } else {
        status.textContent = "Link HTTPS de vídeo MP4/WebM reconhecido.";
    }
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
            embed: "embed",
            youtube: "embed",
            vimeo: "embed"
        };
        const provider = providerValue
            ? providerAliases[providerValue]
            : detectEpisodeProvider(rawUrl) || "direct";
        if (!provider) throw new Error(`${rowLabel}: fonte "${providerValue}" não reconhecida.`);
        const videoUrl = normalizedEpisodeVideoUrl(rawUrl, provider);
        if (!videoUrl) {
            throw new Error(`${rowLabel}: link inválido para a fonte ${provider}. Confira HTTPS, Drive, YouTube ou Vimeo.`);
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
        preparedBulkEpisodes = prepareBulkEpisodes(records, anime);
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
        const { error } = await supabaseClient.from("anime_episodes").insert(preparedBulkEpisodes);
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

episodeDialog.querySelector('input[name="video_url"]').addEventListener("input", () => updateEpisodeLinkStatus(true));
episodeDialog.querySelector('select[name="provider"]').addEventListener("change", () => updateEpisodeLinkStatus(false));

episodeDialog.querySelector("#addEpisodeForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const videoUrl = getSecureWebUrl(String(data.get("video_url")).trim());
    const provider = String(data.get("provider"));
    const message = episodeDialog.querySelector(".form-message");
    if (!videoUrl) {
        message.textContent = "Use uma URL HTTPS valida, sem usuario ou senha no endereco.";
        return;
    }
    if (!["direct", "google_drive", "embed"].includes(provider)) {
        message.textContent = "Escolha uma fonte de video valida.";
        return;
    }
    if (provider === "google_drive" && !googleDrivePreviewUrl(videoUrl)) {
        message.textContent = "Use um link compartilhável válido do Google Drive (drive.google.com).";
        return;
    }
    const embedUrl = provider === "embed" ? safeEmbedUrl(videoUrl) : null;
    if (provider === "embed" && !embedUrl) {
        message.textContent = "Incorporados aceitam links de videos do YouTube ou Vimeo.";
        return;
    }
    const episode = {
        anime_id: form.dataset.animeId,
        season_number: Number(data.get("season_number")),
        episode_number: Number(data.get("episode_number")),
        title: String(data.get("title")).trim(),
        video_url: embedUrl || videoUrl,
        provider
    };
    const query = form.dataset.episodeId
        ? supabaseClient.from("anime_episodes").update(episode).eq("id", form.dataset.episodeId)
        : supabaseClient.from("anime_episodes").insert(episode);
    const { error } = await query;
    if (error) {
        message.textContent = "Nao foi possivel salvar. Confira se esse episodio ja existe nesta temporada.";
        console.error("Falha ao salvar episodio.", error);
        return;
    }
    const animeId = form.dataset.animeId;
    episodeDialog.close();
    await loadCatalog();
    const anime = animes.find(item => item.id === animeId);
    if (anime) openAnimeModal(anime);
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

function savedProgressKey(episode) {
    return `${PROGRESS_KEY}:${currentUser?.id || "guest"}:${episode.id}`;
}

function syncPlayerNavigation() {
    const episodes = episodeList(activeAnime);
    document.querySelector("#previousEpisode").disabled = activeEpisodeIndex <= 0;
    document.querySelector("#nextEpisode").disabled = activeEpisodeIndex >= episodes.length - 1;
    document.querySelector("#playerEpisodeSelect").value = String(activeEpisodeIndex);
}

function playEpisode(index, autoplay) {
    const episodes = episodeList(activeAnime);
    if (index < 0 || index >= episodes.length) return;
    activeEpisodeIndex = index;
    const episode = episodes[index];
    recordEpisodeView(episode).catch(error => {
        console.error("Falha inesperada ao salvar o histórico.", error);
        if (profileDialog.open) {
            profileDialog.querySelector("#profileMessage").textContent =
                "Não foi possível salvar o histórico deste episódio.";
        }
    });
    const video = document.querySelector("#animeVideo");
    const embed = document.querySelector("#episodeEmbed");
    document.querySelector("#playerAnimeTitle").textContent = activeAnime.title;
    document.querySelector("#playerEpisodeTitle").textContent = `Temporada ${episode.season_number || 1} · ${episode.episode_number}. ${episode.title || `Episodio ${episode.episode_number}`}`;
    document.querySelector("#playerMessage").textContent = "";
    video.pause();
    video.onloadedmetadata = null;
    video.onerror = null;
    video.onended = null;
    embed.hidden = true;
    embed.removeAttribute("src");
    video.hidden = episode.provider && episode.provider !== "direct";
    document.querySelector("#playbackRateLabel").hidden = video.hidden;
    if (video.hidden) {
        const embedUrl = episode.provider === "google_drive"
            ? googleDrivePreviewUrl(episode.video_url)
            : safeEmbedUrl(episode.video_url);
        if (!embedUrl) {
            document.querySelector("#playerMessage").textContent = "O link incorporado deste episodio nao e valido.";
        } else {
            embed.title = `${activeAnime.title} - ${episode.title || `Episodio ${episode.episode_number}`}`;
            embed.src = embedUrl;
            embed.hidden = false;
            document.querySelector("#playerMessage").textContent = "A reprodução incorporada depende das permissões e da disponibilidade do link.";
        }
        video.removeAttribute("src");
        video.load();
    } else {
        video.src = episode.video_url;
        video.load();
        video.onloadedmetadata = () => {
            const progress = Number(readStorage(savedProgressKey(episode), 0));
            if (progress > 5 && (!video.duration || progress < video.duration - 5)) video.currentTime = progress;
        };
        video.onerror = () => {
            document.querySelector("#playerMessage").textContent = "Nao foi possivel carregar este video. Verifique o link, o formato MP4/WebM e as permissoes do servidor.";
        };
        video.onended = () => {
            if (activeEpisodeIndex < episodes.length - 1) playEpisode(activeEpisodeIndex + 1, true);
            else document.querySelector("#playerMessage").textContent = "Voce chegou ao ultimo episodio.";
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
    try {
        localStorage.setItem(savedProgressKey(episode), JSON.stringify(event.currentTarget.currentTime));
    } catch (error) {
        console.error("Nao foi possivel salvar o progresso do episodio.", error);
    }
});

document.querySelector("#animeVideo").addEventListener("error", () => {
    document.querySelector("#playerMessage").textContent = "Nao foi possivel carregar este video. Verifique o link, o formato MP4/WebM e as permissoes do servidor.";
});

document.querySelector("#playbackRate").addEventListener("change", event => {
    document.querySelector("#animeVideo").playbackRate = Number(event.target.value);
});
document.querySelector("#playerEpisodeSelect").addEventListener("change", event => playEpisode(Number(event.target.value), true));
document.querySelector("#previousEpisode").addEventListener("click", () => playEpisode(activeEpisodeIndex - 1, true));
document.querySelector("#nextEpisode").addEventListener("click", () => playEpisode(activeEpisodeIndex + 1, true));

playerDialog.addEventListener("close", () => {
    const video = document.querySelector("#animeVideo");
    const embed = document.querySelector("#episodeEmbed");
    video.pause();
    video.hidden = false;
    document.querySelector("#playbackRateLabel").hidden = false;
    video.removeAttribute("src");
    video.load();
    embed.removeAttribute("src");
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
    document.querySelectorAll(".genre").forEach(item => item.classList.toggle("active", item === button));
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
    if (event.key !== "Enter") return;
    const card = event.target.closest("[data-id]");
    if (card) openAnimeModal(animes.find(anime => String(anime.id) === card.dataset.id));
});

elements.ranking.addEventListener("click", event => {
    const card = event.target.closest("[data-id]");
    if (card) openAnimeModal(animes.find(anime => String(anime.id) === card.dataset.id));
});

document.querySelector("#modalClose").addEventListener("click", () => elements.modal.close());
elements.modal.addEventListener("click", async event => {
    const playButton = event.target.closest("[data-play-episode]");
    if (playButton) {
        activeAnime = animes.find(anime => anime.id === activeAnime.id);
        elements.modal.close();
        reopenAnimeAfterPlayer = true;
        const episodes = episodeList(activeAnime);
        const selector = document.querySelector("#playerEpisodeSelect");
        selector.innerHTML = episodes.map((episode, index) => `<option value="${index}">T${episode.season_number || 1} · ${episode.episode_number}. ${escapeHtml(episode.title || `Episodio ${episode.episode_number}`)}</option>`).join("");
        playerDialog.showModal();
        playEpisode(Number(playButton.dataset.playEpisode), true);
        return;
    }
    if (event.target.closest("[data-add-episode]")) {
        await addEpisode(activeAnime);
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
