# Guia de design do catálogo CLINNOR

## Princípios

- Criar peças originais para HOF e Odontologia; não reutilizar marca, layout ou ilustração de terceiros.
- Preferir formas, tipografia e vetores originais. Imagens reais exigem licença documentada; imagens de pacientes exigem consentimento específico para divulgação.
- Não criar imagens sintéticas de resultados clínicos nem sugerir antes e depois como padrão.
- Linguagem informativa, sem promessas, garantias, sorteios ou apelos sensacionalistas. A revisão profissional continua obrigatória.

## Grade e tipografia

- Usar canvas de referência de 1080 px, margens de pelo menos 80 px e alinhamento consistente.
- Limitar a duas famílias tipográficas locais por peça. O rodapé deve reservar nome profissional e CRO/CRM.
- Manter texto principal em pelo menos 28 px no canvas de 1080 px; evitar excesso de texto e CTA concorrente com o título.
- Posts e carrosséis mantêm margem mínima de 80 px. Stories reservam ao menos 260 px no topo e 320 px no rodapé, excedendo o mínimo técnico para cobrir sobreposições da interface.
- Verificar contraste mínimo de 4,5:1 para texto normal e 3:1 para texto grande.

## Paletas seed

As seis combinações originais ficam versionadas em `src/marketing-catalog-seed.js`. Usar fundo claro, texto escuro e apenas um acento. A personalização pelo brand kit da clínica altera a prévia e a cópia, nunca o modelo global.

## Validação e publicação

`lintCatalogTemplate` valida conteúdo, rodapé, contraste, tamanho e zonas seguras. A publicação também exige uma confirmação explícita de revisão por `platform_admin`, além da validação de fonte/autoria/licença quando houver imagem. O lint é uma barreira automatizada, não uma certificação jurídica.

Revise as regras publicitárias atuais do conselho profissional antes de aprovar conteúdo. Este projeto não substitui parecer jurídico nem valida consentimento legalmente.
