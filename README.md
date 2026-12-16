# Reis Anime

Catalogo publico com contas de usuario, cadastro administrativo protegido por Supabase e player de episodios MP4/WebM, Google Drive, YouTube/Vimeo e posts publicos do Telegram.

## Configuracao do Supabase

1. Crie um projeto no Supabase e habilite o provedor de e-mail e o cadastro de usuarios em **Authentication > Providers**.
2. Em **Authentication > Users**, crie a conta que sera administradora. Usuarios comuns poderao criar suas proprias contas pelo botao **Entrar** do site.
3. Abra `supabase-setup.sql` e, **no final do arquivo**, substitua `SEU_EMAIL` pelo e-mail exato da conta administradora.
4. Antes de alterar o banco, crie um backup pelo painel do Supabase ou por `pg_dump`/Supabase CLI e guarde-o fora do repositorio. No **SQL Editor** do Supabase, execute o arquivo `supabase-setup.sql` completo. Se o e-mail nao corresponder a um usuario existente, o SQL exibira um erro.
5. Copie a **Project URL** e a chave **anon/public** das configuracoes da API do Supabase para `supabase-config.js`.
6. Publique os arquivos como um site estatico. Cadastre a URL publicada e a URL local de desenvolvimento em **Authentication > URL Configuration** no Supabase.

Visitantes podem navegar pelo catalogo sem conta. Usuarios podem se cadastrar e entrar; somente a conta registrada em `site_admins` pode adicionar, editar e remover animes e episodios. Essa permissao e aplicada pelas politicas RLS do banco e nao pode ser obtida pelo formulario de cadastro. Nunca coloque a chave `service_role` no navegador.

Se o banco ja estava configurado, execute novamente o arquivo `supabase-setup.sql` no SQL Editor para adicionar os campos de formato, status, classificacao indicativa, temporadas, provedores de video, perfis, favoritos sincronizados, progresso de reproducao, publicacao por rascunho e registro de alteracoes. A migracao preserva animes e episodios existentes como publicados, atribuindo os episodios antigos a temporada 1; novos animes e episodios comecam como rascunho. O script e manual e nao e executado pelo deploy.

## Cadastro e reproducao

Pelo botao **Entrar**, qualquer pessoa pode criar uma conta ou acessar uma existente. A conta autorizada no SQL recebe as opcoes de administrador; as demais contas podem usar os recursos normais do site.

Se esquecer a senha, use **Esqueci minha senha** no formulario de login. O link de recuperacao enviado por e-mail retorna ao site para definir uma nova senha. Mantenha a URL publicada na lista de redirecionamentos permitidos em **Authentication > URL Configuration**.

No painel do anime, o administrador pode atualizar poster, imagem de destaque, titulo, sinopse, nota, ano, generos, formato, status e classificacao sem remover o anime. Novos animes e episodios sao salvos como rascunho e ficam visiveis apenas para administradores; e possivel pre-visualizar o conteudo, publicar cada item individualmente e escolher a visibilidade dos episodios importados em lote. O botao **Historico** mostra as 100 alteracoes mais recentes, incluindo criacoes e remocoes, com os dados anteriores e posteriores; o detalhe do anime tambem mostra seu historico. Cada anime pode reunir varias temporadas; o numero da temporada e do episodio pode ser editado e o numero do episodio precisa ser unico dentro daquela temporada.

Episodios aceitam video direto MP4/WebM, links compartilhaveis do Google Drive, videos do YouTube/Vimeo e publicacoes de video em canais publicos do Telegram. No Telegram, use o link de uma publicacao publica no formato `https://t.me/canal/123`; links privados nao podem ser incorporados para visitantes. Os links precisam usar HTTPS; incorporacoes sao limitadas aos dominios permitidos pela politica de seguranca. Para o Drive, permita o acesso ao video para quem tiver o link. O servidor de videos diretos precisa permitir leitura e requisicoes de faixa (HTTP Range) para busca e retomada funcionarem. O player oferece controles nativos, selecao de velocidade, progresso salvo localmente e sincronizado na conta, selecao de episodio, retomada entre dispositivos e avancao automatica para o proximo nos videos diretos.

## Automacoes do catalogo

- **Dados do anime:** no formulario administrativo, busque pelo titulo e escolha uma das correspondencias do Jikan. Poster e metadados sao preenchidos para revisao; nada e salvo ate voce confirmar. A consulta depende de internet, pode sofrer limite de requisicoes do provedor e nao precisa de chave de API.
- **Episodios em lote:** no formulario de episodio, abra **Importar varios episodios por arquivo**, baixe o modelo e selecione CSV ou JSON. O CSV aceita as colunas `season_number,episode_number,title,video_url,provider` (tambem reconhece cabecalhos em portugues); `provider` pode ser `direct`, `google_drive`, `embed` ou `telegram`. Para Telegram, informe o link de um post de video em canal publico. JSON deve ser uma lista desses objetos ou um objeto com a propriedade `episodes`. Cada lote aceita ate 500 episodios; todo o lote e validado antes de uma unica gravacao, e duplicatas/URLs invalidas impedem a importacao completa.
- **Links de episodio:** ao colar um link, o formulario tenta reconhecer Drive, YouTube/Vimeo ou MP4/WebM e verifica HTTPS e o formato do provedor. A verificacao nao consegue confirmar a disponibilidade real do video nem as permissoes do host; teste a reproducao depois de salvar.

## Publicacao e verificacao do Supabase

O workflow `.github/workflows/deploy.yml` verifica a sintaxe JavaScript, confere a URL/chave publica do Supabase, a CSP e os recursos de seguranca do schema, e publica os arquivos estaticos no GitHub Pages quando ha push em `main`. Para ativar a publicacao automatica, configure uma vez **Settings > Pages > Build and deployment > Source > GitHub Actions**. Pull requests executam a validacao, mas nao publicam. O workflow publica `supabase-config.js`, que deve conter somente URL e chave publica `anon`; nunca adicione uma chave `service_role`. Para validar localmente, rode `node --check script.js` e `node scripts/validate-site.mjs`. A validacao automatizada confere sintaxe, configuracao publica e presenca das politicas/recursos exigidos; ela nao substitui o teste de login, permissao RLS e reproducao com uma conta no projeto Supabase.

Depois de executar `supabase-setup.sql`, rode `supabase-check.sql` no SQL Editor. Essa verificacao e somente leitura e confirma as tabelas, politicas, funcoes, triggers de auditoria e bucket necessarios sem exibir dados da conta administradora. Antes de cada migracao, confira **Database > Backups** no painel (disponibilidade depende do plano) ou gere um dump local com Supabase CLI/`pg_dump`, usando a connection string apenas no ambiente local. Guarde o backup fora do repositorio e teste a restauracao em um projeto separado. A criacao/alteracao do banco permanece manual para evitar que um deploy de codigo aplique mudancas privilegiadas ou inesperadas.

## Perfil, favoritos e progresso

Usuarios conectados podem abrir **Meu perfil** pelo botao do cabecalho para alterar o nome, enviar uma foto e consultar favoritos e historico. Favoritos e historico sincronizam na conta para uso entre dispositivos; favoritos que existiam localmente sao migrados ao entrar, desde que os animes ainda estejam disponiveis. Fotos aceitas: JPG, PNG ou WebP de ate 3 MB; elas ficam em um bucket privado e sao exibidas por URLs temporarias. O historico e registrado quando um episodio e iniciado e mostra os 100 episodios vistos mais recentemente. Para videos diretos, o progresso e sincronizado periodicamente e ao fechar o player; o botao **Continue assistindo** retoma o episodio inacabado mais recente. Uma copia local permite continuar no mesmo navegador se a sincronizacao estiver indisponivel.

O titulo avanca pelo numero de animes distintos em que o usuario iniciou pelo menos um episodio: Membro (inicio), Amador (3), Semipro (20), Profissa (40), Lenda (60), Quase Otaku (80), Otakeiro (100) e Imperador animeiro (500). As promocoes sao apenas cosmeticas. Favoritos aparecem na aba do perfil e sincronizam entre dispositivos pela conta Supabase.

## Seguranca

- O navegador usa somente a chave publica/publishable do Supabase. Ela nao e um segredo: a protecao dos dados depende de RLS. Nunca coloque uma chave `service_role` no site.
- O SQL habilita RLS nas tabelas e limita gravacoes a usuarios presentes em `site_admins`. Preserve essas politicas e nao conceda essa funcao por meio de cadastro ou dados controlados pelo navegador.
- Perfis, favoritos e historico sao isolados por usuario via RLS. Rascunhos sao legiveis apenas por administradores; o historico de alteracoes do catalogo tambem e exclusivo para administradores e nao aceita escrita direta pelo navegador. O bucket `reis-anime-avatars` e privado, aceita apenas JPG/PNG/WebP ate 3 MB, e as politicas de Storage limitam cada usuario ao proprio arquivo. Execute o SQL atualizado antes de usar esses recursos.
- A pagina aplica uma Content Security Policy e uma politica de referrer. A CSP inclui o dominio atual do Supabase; se trocar de projeto, atualize tambem `connect-src` no `index.html`. Os embeds ficam restritos ao Google Drive, YouTube e Vimeo.
- Em **Supabase Authentication**, configure o minimo de senha como 6 caracteres para corresponder ao formulario, ative confirmacao de e-mail, MFA para a conta administradora e protecao contra senhas comprometidas; configure limites de tentativa e CAPTCHA para reduzir abuso de login/cadastro. Senhas menores sao mais faceis de adivinhar, entao use MFA especialmente na conta administradora. Para tornar MFA obrigatoria nas gravacoes, o fluxo do app precisa concluir o desafio MFA e as politicas RLS precisam exigir `auth.jwt()->>'aal' = 'aal2'`; isso ainda nao esta habilitado neste projeto.
- O GitHub Pages nao permite configurar todos os cabecalhos HTTP de seguranca pela pagina HTML. Para protecoes adicionais como HSTS, `frame-ancestors`, `X-Content-Type-Options` e `Permissions-Policy`, configure um proxy/CDN que permita definir esses cabecalhos.
