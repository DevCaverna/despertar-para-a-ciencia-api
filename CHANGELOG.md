# Changelog

Todas as mudanças notáveis deste projeto serão documentadas neste arquivo.

O formato segue [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) e o projeto utiliza [Semantic Versioning](https://semver.org/lang/pt-BR/).

## [Unreleased]

### Added

- Adicionado endpoint autenticado `POST /academic-works/:id/summary` para gerar um resumo auxiliar com IA (resumo explicativo e pontos-chave) a partir de um `ExternalWork` com resumo, exclusivamente para apoio à leitura sem criar ou preencher um `Post`.
- Adicionada integração com o provider Google Gemini atrás da porta de geração de resumos auxiliares (`AiSummaryGeneratorPort`), com validação de configuração, timeout e checagem de resposta estruturada.
- Adicionado vínculo opcional entre posts derivados e trabalhos acadêmicos, com metadados da fonte no detalhe público.
- Adicionada consulta autenticada e paginada de trabalhos acadêmicos importados, com detalhe e metadados da fonte para curadoria.
- A revisão editorial exibe os metadados, o resumo e os links do trabalho acadêmico associado ao post.
- Adicionado `PATCH /posts/review-queue/:id/decision` para administradores com perfil ativo publicarem ou rejeitarem posts pendentes, com registro da data de publicação.
- Adicionada a submissão de rascunhos para revisão e a consulta paginada da fila editorial por administradores.
- Adicionado `GET /posts/:id` público para leitura do conteúdo completo de um post publicado com data de publicação, incluindo título, autor e data.
- Adicionado `GET /posts` público com paginação e ordenação por data de publicação, retornando apenas posts publicados com data definida e identificação pública do autor, sem conteúdo completo ou campos internos.
- Adicionados endpoints autenticados para criar, consultar e editar os próprios rascunhos de posts, com listagem paginada.
- Adicionada sincronização manual de trabalhos acadêmicos para administradores, com deduplicação por DOI, paginação e contagem de itens encontrados, importados e ignorados.
- Adicionados modelos de fonte acadêmica e trabalho externo, com vínculo entre eles e unicidade de ISSN e DOI no banco de dados.
- Adicionado adaptador de consulta ao Crossref para buscar trabalhos acadêmicos por ISSN, com filtros de publicação, paginação e normalização dos metadados.
- Adicionado onboarding de usuários com códigos de verificação temporários armazenados com hash no Redis, limite de tentativas e suporte à criação de perfis autenticados pelo Firebase.
- Adicionado suporte obrigatório ao Redis na configuração, readiness, CI e deploy da API.
- Adicionado suporte opcional a mTLS OTLP/gRPC pelas variáveis padrão de certificado e chave cliente do OpenTelemetry.
- Adicionada injeção de credenciais TLS OTLP como secrets de runtime no deploy Podman.
- Adicionado workflow de release com Semantic Versioning.
- Adicionado acompanhamento de releases com Keep a Changelog.
- Adicionado check estrutural para a documentação canônica.
- Adicionado relatório informativo de tamanho ao build da imagem OCI.
- Adicionadas traduções em inglês e espanhol das mensagens da API, escolhidas por `x-custom-lang`, `?lang` ou `Accept-Language`; variantes regionais como `en-US` e `pt-PT` usam o idioma suportado correspondente.
- Adicionado teste que falha quando um idioma não tem os mesmos arquivos, chaves e placeholders do pt-BR.

### Changed

- **Quebra de compatibilidade:** a consulta autenticada de rascunho próprio passou de `GET /posts/:id` para `GET /posts/drafts/:id`. O caminho anterior agora serve exclusivamente à leitura pública de publicações. `PATCH /posts/:id` não mudou.
- Códigos de verificação deixaram de ser persistidos no PostgreSQL e passaram a usar Redis diretamente com `ioredis`.
- Melhorada a telemetria da API com access logs estruturados, correlação entre logs e traces, métricas operacionais e redaction de dados sensíveis.
- Reestruturada a documentação canônica do template.
- Separada a criação imutável de releases do deploy em GitHub Environments.
- Otimizado o contexto de build OCI e a separação de suas etapas.
- Adicionada limpeza segura de imagens dangling da aplicação após deploy bem-sucedido.
- O deploy passou a usar uma única imagem OCI para runtime e migrations.
- `main` passou a ser a única branch de integração.
- Runtime e código-fonte passaram a usar ECMAScript Modules nativo.
- A configuração TypeScript foi simplificada para NodeNext.
- As suítes de teste foram migradas de Jest para Vitest.
- Atualizados Node.js para 24.21.0 e pnpm para 12.3.4.
- `scripts/create-admin.ts` passou a aceitar telefone opcional no formato internacional E.164, em vez de assumir o código do Brasil.

### Removed

- Removida a imagem OCI separada para migrations.
- Removido o deploy automático a partir de uma branch de integração.

### Fixed

- O deploy passou a resolver o nome da imagem no GHCR em minúsculas, como o build, evitando falha no pull em repositórios com letras maiúsculas no nome.
