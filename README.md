# Reis Anime

Catalogo publico com contas de usuario, cadastro administrativo protegido por Supabase e player de episodios MP4/WebM.

## Configuracao do Supabase

1. Crie um projeto no Supabase e habilite o provedor de e-mail e o cadastro de usuarios em **Authentication > Providers**.
2. Em **Authentication > Users**, crie a conta que sera administradora. Usuarios comuns poderao criar suas proprias contas pelo botao **Entrar** do site.
3. Abra `supabase-setup.sql` e, **no final do arquivo**, troque `SEU_EMAIL` pelo e-mail exato da conta administradora.
4. No **SQL Editor** do Supabase, execute o arquivo `supabase-setup.sql` completo. Se o e-mail nao corresponder a um usuario existente, o SQL exibira um erro.
5. Copie a **Project URL** e a chave **anon/public** das configuracoes da API do Supabase para `supabase-config.js`.
6. Publique os arquivos como um site estatico. Cadastre a URL publicada e a URL local de desenvolvimento em **Authentication > URL Configuration** no Supabase.

Visitantes podem navegar pelo catalogo sem conta. Usuarios podem se cadastrar e entrar; somente a conta registrada em `site_admins` pode adicionar/remover animes e episodios. Essa permissao e aplicada pelas politicas RLS do banco e nao pode ser obtida pelo formulario de cadastro. Nunca coloque a chave `service_role` no navegador.

## Cadastro e reproducao

Pelo botao **Entrar**, qualquer pessoa pode criar uma conta ou acessar uma existente. A conta autorizada no SQL recebe as opcoes de administrador; as demais contas podem usar os recursos normais do site.

Se esquecer a senha, use **Esqueci minha senha** no formulario de login. O link de recuperacao enviado por e-mail retorna ao site para definir uma nova senha. Mantenha a URL publicada na lista de redirecionamentos permitidos em **Authentication > URL Configuration**.

O player aceita links HTTP/HTTPS diretos para MP4 ou WebM. O servidor dos videos precisa permitir leitura e requisicoes de faixa (HTTP Range) para busca e retomada funcionarem. O player oferece controles nativos, selecao de velocidade, progresso salvo no navegador, selecao de episodio e avancao automatica para o proximo.
