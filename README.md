# Reis Anime

Catalogo publico com cadastro administrativo protegido por Supabase e player de episodios MP4/WebM.

## Configuracao do Supabase

1. Crie um projeto no Supabase e, em **Authentication > Users**, crie a conta que sera a unica administradora. Desative o cadastro publico de usuarios.
2. No **SQL Editor**, execute o arquivo `supabase-setup.sql`.
3. Adicione somente a conta administradora a lista permitida, substituindo o e-mail:

   ```sql
   insert into public.site_admins (user_id)
   select id from auth.users where email = 'SEU_EMAIL';
   ```

4. Copie a **Project URL** e a chave **anon/public** das configuracoes da API do Supabase para `supabase-config.js`.
5. Publique os arquivos como um site estatico. Cadastre a URL publicada e a URL local de desenvolvimento em **Authentication > URL Configuration** no Supabase.

Nunca coloque a chave `service_role` no navegador. A seguranca de adicionar/remover animes e episodios e aplicada pelas politicas RLS do banco, nao apenas pela interface.

## Cadastro e reproducao

Entre pelo botao **Entrar** com a conta autorizada. O administrador pode adicionar/remover animes e cadastrar/remover episodios com links diretos para videos que tem autorizacao para disponibilizar.

O player aceita links HTTP/HTTPS diretos para MP4 ou WebM. O servidor dos videos precisa permitir leitura e requisicoes de faixa (HTTP Range) para busca e retomada funcionarem. O player oferece controles nativos, selecao de velocidade, progresso salvo no navegador, selecao de episodio e avancao automatica para o proximo.
