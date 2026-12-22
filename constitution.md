# Constituição do Morpheus · 1.0.0

1. **Propósito.** Motor de design MIT, reutilizável entre organizações e frameworks. A interface do editor e o MCP são consumidores do mesmo contrato. O núcleo não depende de React, Astro, banco ou autenticação.
2. **DDD.** Identidade, composição e publicação têm vocabulário e invariantes próprios. Organização e superfície isolam revisões. Configuração é dado declarativo versionado, nunca código arbitrário. Integrações usam portas e adapters; o host controla autorização e persistência.
3. **SDD e TDD.** Especificação e plano aprovados precedem a implementação. Explicite contratos, tarefas e critérios observáveis. Teste primeiro o comportamento ausente ou a regressão, implemente e refatore.
4. **Qualidade.** TypeScript estrito, pnpm exclusivo. Justifique dependências. Interface multilíngue, teclado, contraste WCAG 2.2 AA, movimento reduzido e custo de renderização são requisitos. A troca de padrão deve ser reversível.
5. **Segurança.** Validar a configuração resolvida na fronteira confiável. Sem segredos, dados pessoais ou conteúdo privado em logs. Mudanças irreversíveis exigem confirmação. Instrumentar resultados e erros sem acoplar o núcleo ao coletor.
6. **Entrega.** SemVer, notas e testes de compatibilidade por versão. Documentar APIs, exemplos e migrações; 100% do manual de uso deve ser legível pelo MCP da mesma versão. CI antes de promover uma tag. Publicações de tema não alteram a versão da biblioteca.
7. **Governança.** Esta constituição prevalece. Emendas exigem motivação, impacto e decisão explícita do mantenedor. Nunca mudar comportamento público silenciosamente.
