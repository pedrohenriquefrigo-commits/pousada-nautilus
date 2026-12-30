# Pousada Nautilus: pedidos do restaurante

App instalável para pedir por voz ou pelo cardápio, com painel dos chalés, apartamentos, quartos extras e grupo.

## Publicar no GitHub Pages

1. Crie um repositório e envie todos os arquivos desta pasta, mantendo a pasta `icons`.
2. Em **Settings > Pages**, escolha **Deploy from a branch**, branch `main`, pasta `/ (root)`.
3. Abra o endereço que o GitHub mostrar. O microfone só funciona em endereço `https`.

## Instalar no tablet Android

1. Abra o endereço no Chrome.
2. No menu, toque em **Instalar app** ou **Adicionar à tela inicial**.
3. Abra o app, toque no seu usuário, escolha um quarto e permita o microfone. O navegador pergunta na primeira vez.

No iPhone e no iPad, o microfone pode falhar quando o app é aberto pelo ícone da tela inicial, por uma limitação do iOS. Nesses aparelhos, use pelo Safari ou escolha um tablet Android.

O reconhecimento de voz usa o serviço do navegador e precisa de internet. O cardápio e o painel abrem sem internet.

## Banco online (pedidos em todos os aparelhos)

1. No Supabase, crie um projeto, abra o **SQL Editor** e rode `banco.sql` inteiro.
2. No SQL Editor, crie a chave da equipe (24 a 64 letras e números, sorteados): `insert into public.staff_key values (true, encode(sha256(convert_to('SUA-CHAVE','utf8')),'hex')) on conflict (id) do update set hash = excluded.hash;`
3. O link da equipe é o endereço do app seguido de `#equipe-SUA-CHAVE`. Quem tem esse link entra no painel, então não publique em lugar nenhum. Para cancelar o link, rode o passo 2 com outra chave.
4. Copie a URL do projeto e a chave pública (publishable ou anon) para `config.js`. **Nunca** use a chave secreta (service_role): este arquivo é público.

O hóspede só consegue ver o cardápio e enviar pedidos. O painel, as boletas e o fechamento exigem o link da equipe. Os preços são conferidos no banco.

**Sem internet:** quem já abriu o app uma vez consegue abrir e pedir. O pedido fica guardado no aparelho e é enviado sozinho quando a conexão volta, com o horário original e sem duplicar. A página precisa estar aberta (ou ser reaberta) para enviar. Montar, excluir e fechar contas exigem conexão.

Com `config.js` vazio, os pedidos ficam só no próprio aparelho.

Em **Equipe > Fechamento**, filtre por data, acomodação, quarto ou grupo e veja o total por quarto e por item. **Fechar período** fecha só os pedidos que passam nos filtros. Os pedidos fechados continuam guardados e aparecem no filtro.

Para ver os pedidos em outro aparelho, é preciso ligar um banco na nuvem no objeto `db` de `plataforma.js`.

## Boletas de papel

Em **Equipe > Boletas**, lance as boletas à mão. A leitura automática por foto usa o Claude e só funciona na versão aberta no Claude.

## Boletas de papel

Em **Equipe > Boletas**, lance as boletas à mão. A leitura automática por foto usa o Claude e só funciona na versão aberta no Claude.

## Arquivos

- `index.html`: telas, cardápio e interpretação da fala
- `plataforma.js`: gravação dos pedidos e microfone
- `config.js`: endereço do banco online
- `banco.sql`: tabelas e regras de segurança
- `sw.js`, `manifest.webmanifest`, `icons/`: instalação e uso sem internet
