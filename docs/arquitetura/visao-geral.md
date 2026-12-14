# Visão geral da arquitetura

A API do Despertar para a Ciência separa entrada HTTP, aplicação, integrações externas e persistência. Os módulos de domínio não dependem diretamente de implementações de Firebase, Brevo, R2, Crossref ou provedores de IA; essas integrações ficam atrás de portas e adaptadores.

## Modelo

```mermaid
flowchart LR
    HTTP[HTTP] --> Auth[Autenticação]
    Auth --> App[Aplicação]
    App --> Ports[Portas]
    App --> Prisma[Prisma runtime]
    Ports --> External[Providers externos]
    Prisma --> PostgreSQL[PostgreSQL]
```

A autenticação valida o token Firebase e autoriza as roles conforme [Autenticação e usuários](autenticacao-e-usuarios.md). Endpoints públicos não exigem token, mas continuam sujeitos às regras específicas de cada rota.

## Fluxo editorial e limites do MVP

O ciclo de vida de `Post` (`DRAFT`, `PENDING_REVIEW`, `PUBLISHED`, `REJECTED`), as permissões por papel e as decisões e ressalvas de escopo do MVP estão consolidados em [Fluxo editorial e limites do MVP](fluxo-editorial.md).

## Integração acadêmica

`POST /academic-works/sync` permite a um administrador com perfil local ativo importar trabalhos de um periódico identificado por ISSN. A aplicação consulta a fonte pela porta acadêmica, persiste `AcademicSource` e `ExternalWork` e usa a unicidade do DOI para ignorar registros já importados. A resposta informa quantos candidatos normalizados foram encontrados, importados e ignorados. Cada chamada percorre no máximo dez páginas de cem itens; quando houver mais resultados, `nextCursor` deve ser enviado como `cursor` em uma nova chamada com os mesmos filtros. Rascunhos derivados podem informar `externalWorkId` para preservar a proveniência. O detalhe público de um post inclui `academicSource` com título, periódico, DOI e URL da obra vinculada; posts sem vínculo retornam `academicSource: null`.

`GET /academic-works` e `GET /academic-works/:id` permitem a colaboradores e administradores com perfil local ativo consultar apenas os trabalhos persistidos. A lista é paginada, ordenada por importação mais recente e ID, e retorna `items`, `page`, `perPage` e `hasNextPage`. O parâmetro opcional `search` faz uma busca simples, sem diferenciar maiúsculas de minúsculas, em título, DOI, autores e periódico, para localizar uma fonte no editor de rascunhos. Cada trabalho inclui DOI, título, autores, resumo e data de publicação quando presentes, periódico, URL e identificação da fonte acadêmica. A data pode conter somente ano ou ano e mês. A ausência de resumo não qualifica o trabalho para geração de resumo auxiliar por IA, conforme a [ADR 0001](../decisoes/0001-crossref-como-fonte-academica-do-mvp.md).

A escolha da Crossref para o MVP, a evidência da POC e suas limitações estão na [ADR 0001](../decisoes/0001-crossref-como-fonte-academica-do-mvp.md).

## Resumo auxiliar por IA

A integração de IA fica atrás da porta `AiSummaryGeneratorPort` no `AiModule`, com suporte aos drivers `noop` (padrão) e `gemini`. O prompt delimita os metadados e o resumo do trabalho para restringir a geração às informações da fonte, exige resposta estruturada em JSON (`summary` e `keyPoints`) e mapeia falhas em erros tipados (`configuration`, `invalid-input`, `invalid-response`, `timeout`, `unavailable`) sem persistir estado.

`POST /academic-works/:id/summary` permite a colaboradores e administradores com perfil local ativo gerar um resumo explicativo com pontos-chave exclusivamente para auxiliar a leitura e compreensão de um `ExternalWork` que possua resumo. Esse recurso não cria nem preenche um `Post`; o rascunho de postagem é sempre escrito pelo autor humano via `POST /posts`.

## Operação

A aplicação valida sua configuração na inicialização, expõe health checks e pode exportar telemetria OpenTelemetry. A cadeia de entrega constrói e promove uma imagem OCI única; detalhes estão em [CI/CD](../entrega/ci-cd.md) e [Deploy e recuperação](../operacao/deploy-e-recuperacao.md).
