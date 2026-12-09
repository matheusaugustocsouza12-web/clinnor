# Templates de Marketing

## Experiência

A galeria de **Marketing > Templates** é abastecida pelo arquivo local `src/marketing-library.js`. Ele inclui 69 templates para HOF e 69 para Odontologia, com temas, formatos, texto, layout e datas editoriais. Não há integração com IA, API de terceiros, chave de serviço, job, cron ou configuração adicional para o usuário.

O editor usa o token da sessão normal do Clinnor para salvar cópias e favoritos na clínica autenticada. Não solicita URL, e-mail ou senha dentro de Marketing. Cada edição é uma cópia; o conteúdo base não é alterado. O backend já existente valida a clínica da sessão.

## Calendário editorial

`src/marketing-library.js` contém o calendário e os textos. A data inicial é `START_DATE`; os offsets liberam templates diariamente no fuso `America/Sao_Paulo`. A janela de 90 dias inclui conteúdos editoriais de verão, festas de fim de ano, Natal, Ano Novo e retorno à rotina. Encerrada a janela, o calendário entra em novo ciclo e recicla a biblioteca sem serviço agendado.

Para adicionar conteúdo, inclua um tópico em `HOF_TOPICS`, `DENTAL_TOPICS` ou `SEASONAL_TOPICS`. Tópicos de HOF e Odontologia geram quatro abordagens; tópicos sazonais geram uma arte na data definida. Depoimentos são modelos de orientação sobre relatos reais autorizados, nunca relatos inventados. Para campanhas com dia específico, defina o offset correspondente ao número de dias desde `START_DATE` em `seasonalOffsets`. Mantenha linguagem informativa, sem promessas ou preços.

## Banco e atualização da migração

Faça backup do PostgreSQL e execute `npm run migrate`. A migração `004_marketing_template_calendar.sql` amplia formatos e temas, preserva cópias já existentes e prepara os campos de calendário/layout; o seed cadastra os templates com IDs estáveis e sem duplicar registros. Não são necessárias variáveis de ambiente novas.

## Teste local do calendário

Os helpers `getAllTemplates(today)`, `getAvailableTemplates(today)` e `getReleaseCalendar(today)` aceitam uma data `YYYY-MM-DD` para simular o relógio:

```js
const library = require('./src/marketing-library');
library.getAvailableTemplates('2026-11-30');
library.getAvailableTemplates('2026-12-25');
library.getReleaseCalendar('2026-11-30');
```

Na aplicação, abrir ou atualizar a aba calcula a data atual em `America/Sao_Paulo`; os itens liberados no dia recebem o selo **Novo hoje**. Os testes ficam em `test/marketing-templates.test.js` e podem ser executados com `npm test -- test/marketing-templates.test.js`.

## Conformidade

As regras configuráveis ficam em `src/marketing-rules.json`. Todo template exibe **Revise antes de publicar**. A checagem automática rejeita promessas, garantias, preço/promoção agressiva e chamadas de antes e depois; ela não substitui a revisão profissional nem a conferência das regras atuais do conselho competente. Depoimentos reais exigem autorização e revisão. Não são geradas imagens de pacientes.

## Escopo atual

Os PNGs são renderizados no próprio navegador usando canvas e os arquivos que a clínica enviar. A aba não publica nem agenda conteúdo em redes sociais. A galeria e a edição não exigem novos serviços ou credenciais.

## Estúdio do catálogo

A migração `007_marketing_studio.sql` cria o catálogo global, famílias/variações, adesivos SVG originais, lotes editoriais, brand kit por clínica, uploads e designs isolados por clínica. O seed cria 40 famílias por área, quatro variações por família, 15 lotes em cadência de dois dias (06:00, `America/Sao_Paulo`) e 150 adesivos por área. O seed e as cópias são idempotentes: uma nova execução não substitui edições do administrador nem designs das clínicas.

O job interno do servidor publica lotes agendados após validar novamente o conteúdo. Ele é executado ao iniciar o backend e diariamente às 06:00 de São Paulo; não usa cron externo, API de terceiros ou variáveis de ambiente novas. O job é transacional e registra êxitos/falhas em `cat_job_logs`, mantendo o catálogo existente em caso de falha.

### Migração, teste e administração

1. Faça backup do PostgreSQL e execute `npm run migrate` em ambiente de teste antes da produção. Isso aplica 007 e popula o catálogo.
2. Execute `npm test -- test/marketing-templates.test.js test/marketing-studio.test.js`.
3. Crie ou selecione uma conta de administração da plataforma por processo operacional autorizado e atribua a role `platform_admin`. A migração amplia a constraint de roles; contas `admin` de uma clínica não recebem acesso ao catálogo global.
4. Entre com essa conta, acesse **Marketing > Templates > Estúdio do catálogo**, revise texto, licença e conformidade, marque a confirmação e publique modelos/lotes. **Executar job agora** publica apenas o que já está vencido; publicar lote agora permite publicação manual após revisão.
5. Acompanhe lotes, última execução e estado do catálogo pelo painel. A API fica em `/api/marketing/studio/admin/*`; todas as rotas administrativas exigem a role global.

O calendário de lotes é semeado relativamente ao dia em que a migração roda. Para testar uma data sem esperar pelo relógio, os testes passam datas explícitas ao gerador `createCatalogSeed`; o job de produção usa o relógio do servidor convertido para `America/Sao_Paulo`.

O brand kit, uploads, favoritos, cópias e designs são filtrados por `clinic_id` autenticado. Imagens são armazenadas no PostgreSQL em limite reduzido e metadados EXIF são removidos de PNG/JPEG/WebP antes de persistir. Exportações PNG geradas no navegador são registradas por design.

## Limites que ainda exigem evolução

- O estúdio oferece revisão/publicação de itens sem editor de autoria, importação JSON/ZIP, calendário arrastável ou geração automática de variações além das quatro combinações seed.
- O editor atual mantém campos e prévia Canvas; não implementa toda a interação livre do Canva (camadas, grupos, guias, recorte avançado, autosave e histórico visual).
- Os adesivos são vetores originais e podem ser copiados como PNG transparente quando o navegador suporta a API de clipboard; alternativa é baixar o PNG.
- O PDF/ZIP de carrossel e o fluxo de antes/depois ainda não estão habilitados. O módulo de consentimentos existente é demonstrativo e não fornece um consentimento persistido e verificável para uso de imagem; por segurança, não se deve publicar antes/depois.
- As regras automáticas são uma checagem técnica, não uma decisão jurídica. Um responsável deve revisar a versão vigente das normas antes de aprovar conteúdo.
