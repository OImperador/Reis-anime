# Reis Anime

Catalogo publico com contas de usuario, cadastro administrativo protegido por Supabase e player de episodios MP4/WebM, Google Drive e links incorporados.

## Configuracao do Supabase

1. Crie um projeto no Supabase e habilite o provedor de e-mail e o cadastro de usuarios em **Authentication > Providers**.
2. Em **Authentication > Users**, crie a conta que sera administradora. Usuarios comuns poderao criar suas proprias contas pelo botao **Entrar** do site.
3. Abra `supabase-setup.sql` e, **no final do arquivo**, troque `SEU_EMAIL` pelo e-mail exato da conta administradora.
4. No **SQL Editor** do Supabase, execute o arquivo `supabase-setup.sql` completo. Se o e-mail nao corresponder a um usuario existente, o SQL exibira um erro.
5. Copie a **Project URL** e a chave **anon/public** das configuracoes da API do Supabase para `supabase-config.js`.
6. Publique os arquivos como um site estatico. Cadastre a URL publicada e a URL local de desenvolvimento em **Authentication > URL Configuration** no Supabase.

Visitantes podem navegar pelo catalogo sem conta. Usuarios podem se cadastrar e entrar; somente a conta registrada em `site_admins` pode adicionar, editar e remover animes e episodios. Essa permissao e aplicada pelas politicas RLS do banco e nao pode ser obtida pelo formulario de cadastro. Nunca coloque a chave `service_role` no navegador.

Se o banco ja estava configurado, execute novamente o arquivo `supabase-setup.sql` no SQL Editor para adicionar os campos de formato, status, classificacao indicativa, temporadas, provedores de video, perfis, historico e o bucket privado de fotos. A migracao preserva os animes e episodios existentes, atribuindo os episodios antigos a temporada 1.

## Cadastro e reproducao

Pelo botao **Entrar**, qualquer pessoa pode criar uma conta ou acessar uma existente. A conta autorizada no SQL recebe as opcoes de administrador; as demais contas podem usar os recursos normais do site.

Se esquecer a senha, use **Esqueci minha senha** no formulario de login. O link de recuperacao enviado por e-mail retorna ao site para definir uma nova senha. Mantenha a URL publicada na lista de redirecionamentos permitidos em **Authentication > URL Configuration**.

No painel do anime, o administrador pode atualizar poster, imagem de destaque, titulo, sinopse, nota, ano, generos, formato, status e classificacao sem remover o anime. Cada anime pode reunir varias temporadas; o numero da temporada e do episodio pode ser editado e o numero do episodio precisa ser unico dentro daquela temporada.

Episodios aceitam video direto MP4/WebM, links compartilhaveis do Google Drive e videos do YouTube ou Vimeo. Os links precisam usar HTTPS; links incorporados sao normalizados para os dominios permitidos pela politica de seguranca e carregados em um iframe isolado. Para o Drive, permita o acesso ao video para quem tiver o link. O servidor de videos diretos precisa permitir leitura e requisicoes de faixa (HTTP Range) para busca e retomada funcionarem. O player oferece controles nativos, selecao de velocidade, progresso salvo no navegador, selecao de episodio e avancao automatica para o proximo nos videos diretos.

## Perfil, favoritos e progresso

Usuarios conectados podem abrir **Meu perfil** pelo botao do cabecalho para alterar o nome, enviar uma foto e consultar favoritos e historico. Fotos aceitas: JPG, PNG ou WebP de ate 3 MB; elas ficam em um bucket privado e sao exibidas por URLs temporarias. O historico e registrado quando um episodio e iniciado e mostra os 100 episodios vistos mais recentemente.

O titulo avanca pelo numero de animes distintos em que o usuario iniciou pelo menos um episodio: Membro (inicio), Amador (3), Semipro (20), Profissa (40), Lenda (60), Quase Otaku (80), Otakeiro (100) e Imperador animeiro (500). As promocoes sao apenas cosmeticas. Favoritos aparecem na aba do perfil e continuam salvos localmente por conta neste navegador; nao sao sincronizados entre dispositivos.

## Seguranca

- O navegador usa somente a chave publica/publishable do Supabase. Ela nao e um segredo: a protecao dos dados depende de RLS. Nunca coloque uma chave `service_role` no site.
- O SQL habilita RLS nas tabelas e limita gravacoes a usuarios presentes em `site_admins`. Preserve essas politicas e nao conceda essa funcao por meio de cadastro ou dados controlados pelo navegador.
- Perfis e historico sao isolados por usuario via RLS. O bucket `reis-anime-avatars` e privado, aceita apenas JPG/PNG/WebP ate 3 MB, e as politicas de Storage limitam cada usuario ao proprio arquivo. Execute o SQL atualizado antes de usar esses recursos.
- A pagina aplica uma Content Security Policy e uma politica de referrer. A CSP inclui o dominio atual do Supabase; se trocar de projeto, atualize tambem `connect-src` no `index.html`. Os embeds ficam restritos ao Google Drive, YouTube e Vimeo.
- Em **Supabase Authentication**, configure o minimo de senha como 6 caracteres para corresponder ao formulario, ative confirmacao de e-mail, MFA para a conta administradora e protecao contra senhas comprometidas; configure limites de tentativa e CAPTCHA para reduzir abuso de login/cadastro. Senhas menores sao mais faceis de adivinhar, entao use MFA especialmente na conta administradora. Para tornar MFA obrigatoria nas gravacoes, o fluxo do app precisa concluir o desafio MFA e as politicas RLS precisam exigir `auth.jwt()->>'aal' = 'aal2'`; isso ainda nao esta habilitado neste projeto.
- O GitHub Pages nao permite configurar todos os cabecalhos HTTP de seguranca pela pagina HTML. Para protecoes adicionais como HSTS, `frame-ancestors`, `X-Content-Type-Options` e `Permissions-Policy`, configure um proxy/CDN que permita definir esses cabecalhos.
