# CLINNOR

SaaS de gestão clínica com interface estática em `index.html`, API Express e PostgreSQL.

## Configuração local

1. Instale Node.js e PostgreSQL; crie o banco usado pela aplicação.
2. Copie `.env.example` para `.env` e configure `DATABASE_URL`, `JWT_SECRET` (mínimo 32 caracteres) e `CORS_ORIGINS`.
3. Configure `INTEGRATION_ENCRYPTION_KEY` com uma chave aleatória de 32 bytes codificada em Base64:
   ```sh
   openssl rand -base64 32
   ```
4. Revise as migrações e confirme o estado do banco com backup antes de executar qualquer comando de migração. As migrações `001` e `002` não são executadas pelo runner.
5. Inicie a API (`npm start`) e sirva a raiz do projeto, por exemplo `python3 -m http.server 4173`.

O front-end usa `http://localhost:3000` como API padrão. Para outra URL, defina `data-api-url` no `body` ou `brainmed-api-url` no armazenamento local do navegador.

## Isolamento e integrações

As APIs autenticadas derivam `clinic_id` da sessão, não do corpo da requisição. Tokens Meta são cadastrados por clínica na API e armazenados criptografados. Configure `META_APP_SECRET` para validar a assinatura dos webhooks e `META_VERIFY_TOKEN` para a verificação inicial da Meta; sem esses valores, o webhook não aceita tráfego não validado.

`CORS_ORIGINS` é uma lista separada por vírgulas dos domínios autorizados, sem barra final. Em produção, configure os domínios reais do front-end e não use curingas.

### Secretaria virtual no WhatsApp

Depois de revisar e aplicar as migrações `011` e `012`, a Secretaria pode consultar a agenda real (horários comerciais das 9h às 17h), pedir confirmação explícita antes de gravar, cancelar e remarcar agendamentos vinculados ao contato/conversa. Uma remarcação só cancela o horário antigo se a gravação do novo horário for concluída na mesma transação. Registros ficam como `pending` até a confirmação da clínica.

Administradores cadastram respostas confirmadas em **Configurações > Secretaria virtual > Perguntas frequentes**, uma por linha no formato `Pergunta | resposta`. Quando a resposta não tem correspondência cadastrada, a conversa é encaminhada para a fila humana; a Secretaria não deve improvisar informações da clínica.

Mídias autorizadas podem ser cadastradas na mesma tela. O administrador precisa confirmar autorização de compartilhamento; imagens de antes/depois são recusadas pela configuração e não são enviadas automaticamente. Áudios recebidos são transcritos e respostas em áudio são geradas somente quando apropriado, mantendo texto para dados de agenda. Esses dois fluxos usam `OPENAI_API_KEY` já usado pela integração da Secretaria; sem a chave, a conversa continua por texto. Transcrições e respostas processadas podem conter dados pessoais: configure e use o provedor conforme as políticas de privacidade da clínica.

Teste os fluxos locais com `node --test test/ana-agent.test.js test/ana-workflow.test.js`. A integração de ponta a ponta requer credenciais Meta válidas, chave OpenAI para voz, banco migrado, pelo menos um serviço/profissional ativo e agendamentos vinculados à conversa para remarcação/cancelamento.

Pagamentos são registrados manualmente por usuário autenticado e ficam auditados; emitir uma cobrança não significa que ela foi paga. O sistema não afirma confirmação automática de um provedor.

### Planos e acesso por clínica

Os planos disponíveis são:

| Plano | Valor mensal | Recursos |
|---|---:|---|
| **Básico** | R$ 197 | Dashboard, pacientes, agenda, financeiro e estoque. |
| **Intermediário** | R$ 297 | Tudo do Básico, Secretaria, WhatsApp, Marketing, importação de históricos e Odontologia. |
| **Master** | R$ 397 | Tudo do Intermediário e acesso completo aos recursos disponíveis. |

A Odontologia está disponível nos planos **Intermediário e Master**.

O acesso é verificado no backend. A migração `013_clinic_subscription_plans.sql` atribui **Master às clínicas existentes** para preservar seus acessos; clínicas criadas pelo auto cadastro começam no **Básico**. Clínicas criadas por outras ferramentas recebem Master por padrão até que um administrador da plataforma atribua outro plano.

O plano atual pode ser consultado em `GET /api/plan`; `GET /api/plans` lista os níveis. Um usuário `platform_admin` pode mudar o plano de uma clínica com `PATCH /api/admin/clinics/:id/plan` e JSON `{"plan":"basic"}`, `{"plan":"intermediate"}` ou `{"plan":"master"}`. Não existe cobrança nem contratação automática integrada nesta versão; os valores mensais estão definidos no catálogo do produto. Não há cotas numéricas configuradas para Básico/Intermediário. No Master, não há cotas internas de usuários, registros ou funcionalidades; tarifas e limites impostos por provedores externos, como Meta/WhatsApp, continuam valendo.

### Orçamentos

Orçamentos são persistidos na tabela `clinic_quotes`, com listagem e atualização limitadas à clínica da sessão. A migração `014_clinic_quotes.sql` precisa estar aplicada para usar a aba **Estoque > Orçamentos**. WhatsApp e e-mail abrem o aplicativo do usuário com a mensagem preenchida; o envio só ocorre após confirmação manual. A aplicação não gera link público. Aprovar um orçamento atualiza seu status, mas não registra consumo no estoque; saídas devem ser lançadas em **Movimentações**.

### Cadastro e acesso

Na tela inicial, **Criar conta da clínica** cria atomicamente uma clínica, o primeiro usuário administrador e as configurações iniciais. A senha deve ter ao menos 10 caracteres; após o cadastro, a pessoa entra automaticamente na conta. Login e cadastro usam e-mail único no sistema. O token de sessão fica no navegador e a rota `GET /api/me` resolve clínica e usuário a partir do token, sem aceitar `clinic_id` fornecido pelo cliente. As rotas de dados mantêm filtros de clínica no servidor. A versão atual não implementa verificação de e-mail, recuperação de senha, MFA nem cobrança online; cadastre apenas em um ambiente com HTTPS e as migrações aplicadas.

## Validação

Execute os testes automatizados com `npm test`. Eles não conectam a banco real; valide migrações e integrações em ambiente controlado antes de produção. `GET /health` verifica apenas que o processo HTTP está ativo, não a conectividade com o banco.

## Rotas principais

- `POST /api/auth/login` e `GET /api/me`
- `GET /api/dashboard`
- `GET /api/clinic/patients` e rotas de pacientes, estoque e despesas sob `/api/clinic`
- `GET/POST /api/clinic/quotes` e `PATCH /api/clinic/quotes/:id/status`
- `GET/POST /api/charges` e endpoints de registro/reversão manual de pagamento
- Rotas de integração Meta e Marketing > Templates
- `GET /api/availability`, `POST /api/appointments` e `PATCH /api/appointments/:id`
- `GET /api/plans`, `GET /api/plan` e atualização administrativa de plano por clínica
