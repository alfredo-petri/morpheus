# Índice de contexto

## Catálogo

| Quando consultar | Documento | Conteúdo |
| --- | --- | --- |
| **Geral** | [Constituição](../constitution.md) | Princípios e precedência |
| **Geral** | [Desenvolvimento](desenvolvimento.md) | Processo, qualidade e release |
| Projetar, rodar ou alterar testes, shards e CI | [Testes e CI](testes.md) | Projetos, shards, comandos locais, matriz, caches e gate `ci` |
| Projetar tokens, patterns, publicação ou adapters | [Arquitetura](arquitetura.md) | Domínios e decisões (inclui D-040: renomear para Morpheus) |
| Alterar a fundação ou o leitor | [Spec 001](../specs/001-foundation.md) | Aceite e sequência |
| Alterar o núcleo de design | [Spec 002](../specs/002-design-core.md) | Aprovada (D-002) e implementada: resolução, tokens, padrões e adapter CSS |
| Projetar publicação, presets ou migração | [Spec 003](../specs/003-design-publication.md) | Aprovada; M2a na 0.3.0, M2b na 0.4.0: Parte 0 da 0.2.0, portas de publicação, concorrência e isolamento |
| Alterar comparação, `effective`, `restoredFrom` ou páginas da porta | [Spec 004](../specs/004-design-follow-ups.md) | Vigente: emenda à 003 com as decisões da issue #4 (D-024) e os seguimentos da #6; aprovada e publicada na 0.5.0 (`fb805f5`) |
| Projetar editor, prévia, adapters React, Astro e Tailwind ou MCP de design | [Spec 005](../specs/005-editor-adapters.md) | M3a (0.7.0), M3b (0.8.0) e M3c (0.9.0) implementadas, com correções compatíveis na 0.8.1; a prévia (servidor, protocolo e PreviewHost) e a UI do editor entregue na 0.9.0 |
| Orientar consumidores | [Manual](../docs/INDEX.md) | Uso, contrato público e migração para a 0.6.0 |
| Conferir compatibilidade | [Histórico](../CHANGELOG.md) | Versões entregues |
| Entender o produto | [README](../README.md) | Escopo atual e início rápido |

Precedência: constituição, instruções gerais, guias e specs aprovadas, README. Diferencie vigente, implementado e planejado. Se houver divergência, preserve o requisito e sinalize a diferença.

## Onde salvar

| Informação | Destino |
| --- | --- |
| Uso, configuração, API, exemplos e migração | `../docs/`, cadastrar no índice público |
| Contratos internos e histórico de decisões | `arquitetura.md`; separar `decisoes/<numero>-<tema>.md` quando necessário |
| Regras, termos e fluxos | `modulos/<tema>.md` ou `dominio/glossario.md` |
| Padrões, testes, dependências e ferramentas | `desenvolvimento.md`, depois guia específico se necessário |
| Serviços, acesso, ambientes, operação e checklists | `integracoes/`, `seguranca/`, `ambientes/`, `operacao/`, `checklists/` por tema |
| Critérios de uma entrega | `../specs/<numero>-<tema>.md` |

## Como documentar

Procure sinônimos e o guia existente antes de criar. Uma fonte por regra, links relativos para evidências estáveis, arquivos em minúsculas sem acentos separados por hífen. Português interno, inglês público. Registre apenas conhecimento confirmado e exemplos fictícios. Atualize índices, âncoras e referências no mesmo diff. Caminhos futuros não são entradas do catálogo.

## Modelo de guia

```md
# Assunto
Consulte quando ...
## Orientação
Condições, limites e exceções.
## Como verificar
Ação e resultado esperado.
## Referências
Links para contratos e testes.
```

## Exemplos

Primeiro guia de um adapter: crie `integracoes/<nome>.md` e cadastre situação, link e escopo. Se o formato de tokens mudar, registre o motivo na decisão e a migração no manual, sem copiar o contrato. Se a implementação voltar a cumprir a regra, acrescente o teste de regressão e explique por que o guia segue válido.
