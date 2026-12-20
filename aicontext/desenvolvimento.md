# Desenvolvimento

Leia o contexto, verifique `git status` e preserve alterações locais. Use Node 26 LTS e pnpm exclusivamente. Versões: [manifesto](../package.json) e [lockfile](../pnpm-lock.yaml). TypeScript estrito, nomes de código e Conventional Commits em inglês, sem `any` ou coerções não justificadas.

## Fluxo

1. Delimite o domínio e defina o vocabulário. Spec numerada → contratos → plano → tarefas → aprovação. Registre dúvidas antes de alterar uma interface.
2. TDD: falha pelo motivo certo → menor implementação → refatoração. Vitest para invariantes e contratos; para UI futura, Testing Library com Happy DOM e fluxos reais com Playwright. Não testar CSS trivial ou cópias de texto.
3. `pnpm install --frozen-lockfile`, `pnpm type-check` e `pnpm test`. O leitor usa o SDK oficial MCP v2 para stdio e Skills, Zod para os limites de entrada, e o cliente oficial nos testes de integração. `marked` diferencia títulos de blocos de código e `github-slugger` verifica âncoras como no GitHub. TypeScript e tipos Node verificam os scripts executados nativamente, sem bundler.
4. Documentar uso, exemplo, configuração e impacto na mesma entrega. Registrar componentes e capacidades conforme forem criados. Testar paridade UI/serviços/MCP e ler cada arquivo público pela interface real.
5. Toda implementação exige incremento SemVer e nota em inglês. O bootstrap inicia em `0.1.0`; a automação futura usa Changesets. Em mudanças incompatíveis, incluir migração. Distribuir pelo GitHub em tag `vX.Y.Z` após CI; nunca mover tags publicadas. Não publicar no registro público de pacotes.
