# Módulo Odontologia

## Funcionalidades disponíveis nesta etapa

Odontologia é uma página independente no menu principal; a estrutura da página Pacientes permanece separada. A primeira etapa inclui:

- Painel com os atendimentos do dia na agenda da clínica. A agenda existente ainda não classifica procedimentos por especialidade, então o painel não os apresenta como exclusivamente odontológicos.
- Busca no cadastro único de Pacientes por nome, telefone e CPF, com criação de paciente no mesmo cadastro e escopo da clínica autenticada.
- Prontuário odontológico com odontograma FDI permanente, decíduo e misto; marcação de condição por face; situação atual e planejada; material da restauração; versões, histórico e impressão.
- A tabela `patients` permanece a fonte única de pacientes. O CPF opcional é armazenado nela, sem criar um segundo cadastro.
- Busca e painel aceitam os perfis atuais da clínica; o prontuário e o histórico clínico são limitados a `admin` e `professional`. Busca e acesso/atualização do odontograma geram eventos em `auditoria_odonto`. A exclusão do paciente fica bloqueada enquanto houver prontuário odontológico associado.
- Aba de exames com upload manual JPEG, PNG, PDF e DICOM (até 20 MB), metadados, dentes FDI opcionais, deduplicação SHA-256 e armazenamento privado PostgreSQL (`BYTEA`). Acesso aos arquivos é restrito a profissionais/admins e registrado; arquivos de outro tipo são baixados, imagens raster podem ser visualizadas no navegador.
- A fila de triagem e o vínculo manual de exames estão disponíveis na API. O upload iniciado pela ficha do paciente já fica associado; não há identificação automática por metadados DICOM nem tela de triagem para arquivos sem paciente.

As guias de plano de tratamento, endodontia, implantes, ortodontia, evolução e anamnese seguem desabilitadas. O suporte atual a DICOM limita-se ao armazenamento e download; não há visualizador DICOM, anotação clínica, OCR, ingestão de sensores ou agente local.

## Banco e inicialização

Faça backup restaurável antes de executar `npm run migrate`. O runner aplica migrações pendentes em ordem e popula outros catálogos já configurados no projeto. As migrações `008_odontology_core.sql` e `009_odontology_exams.sql` foram aplicadas e verificadas no banco conectado em 01/12/2026, após confirmação de backup e autorização. A migração `010_patient_history_import.sql` também foi aplicada para habilitar a linha do tempo e a importação genérica.

Não são necessárias novas variáveis de ambiente ou serviços externos. As rotas usam sessão e `clinic_id` autenticados:

- `GET /api/odontologia/dashboard`
- `GET /api/odontologia/pacientes?q=...`
- `POST /api/odontologia/pacientes`
- `GET /api/odontologia/pacientes/:id/odontograma`
- `PUT /api/odontologia/pacientes/:id/odontograma`
- `GET /api/odontologia/pacientes/:id/odontograma/historico`
- `POST /api/odontologia/pacientes/:id/odontograma/imprimir`
- `GET /api/odontologia/pacientes/:id/exames`
- `POST /api/odontologia/pacientes/:id/exames` (corpo binário; cabeçalhos `X-File-Name`, `X-Exam-Date`, `X-Exam-Type`, `X-Specialty` e `X-Teeth`)
- `GET /api/odontologia/exames?status=triagem|vinculado`
- `GET /api/odontologia/exames/:id/arquivo`
- `POST /api/odontologia/exames` (upload sem paciente, direciona à triagem)
- `PATCH /api/odontologia/exames/:id/vinculo`
- `POST /api/odontologia/exames/:id/descartar` (admin)

## Testes

Execute `npm test -- test/odontology.test.js test/clinic-data.test.js test/patient-history.test.js` para testar validação FDI, normalização de CPF, formato e assinatura de arquivos, cadastro no registro único, busca e isolamento por clínica. As rotas autenticadas/upload precisam ser testadas com credenciais e dados sintéticos autorizados. Não use dados reais de pacientes em ambiente de teste.

## Próximas etapas previstas

1. Plano de tratamento e orçamento reutilizado entre seções.
2. Operar e validar o fluxo de upload de exames com dados sintéticos.
3. Tela de triagem, vínculo por metadados confiáveis e visualizador DICOM; exigir o fabricante/modelo de sensores e software de aquisição para avaliar ingestão local.
4. Anotações clínicas, endodontia, implantes, ortodontia, evolução, anamnese, consentimentos e auditoria ampliada.

O módulo apoia o registro e não substitui julgamento clínico nem revisão jurídica/regulatória. Definir prazo de retenção e política de capacidade para arquivos são decisões operacionais pendentes.
