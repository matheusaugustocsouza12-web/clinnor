# Importação de histórico do paciente

## Importação disponível

Em Pacientes, administradores podem importar até 100 registros por lote a partir de CSV, TSV, JSON ou XML. O arquivo é lido localmente pelo navegador; nenhum arquivo é guardado pelo Clinnor. Após a revisão, somente os registros confirmados são enviados ao backend e armazenados como eventos de histórico vinculados ao paciente. Os eventos permanecem no PostgreSQL e o acesso passa pela autenticação, escopo da clínica e auditoria existentes; não foi criada criptografia adicional na aplicação.

Planilhas `.xls`/`.xlsx` devem ser exportadas como CSV UTF-8. PDF não é interpretado como dado estruturado nesta versão. PDFs e documentos escaneados precisam de fluxo próprio e revisão humana; OCR não é executado.

O fluxo pede sistema de origem e categoria, oferece mapeamento manual de CPF, identificador do registro, data, título e descrição, e mostra uma prévia. Apenas CPF exato pode sugerir uma correspondência automática. Sem CPF correspondente, o operador seleciona o paciente manualmente. Nome e telefone não são usados para associação automática. O backend valida novamente clínica, paciente, limites e conteúdo.

O histórico integrado reúne eventos importados, atendimentos, mensagens associadas a contatos vinculados, cobranças e versões do odontograma. Os conteúdos de anamnese/evolução de demonstração e dados de outros fornecedores ainda não são automaticamente incorporados aos módulos nativos. Cada arquivo deve ser importado na categoria adequada; uma fonte ou layout diferente pode exigir adaptação.

## Limites e próximos passos

- 2 MB por arquivo e até 100 registros por lote.
- CSV/TSV, JSON e XML estruturado; planilhas Excel podem ser exportadas como CSV.
- PDF textual/escaneado, imagens, DICOM e formatos proprietários exigem uma etapa específica.
- Deduplicação usa o ID fornecido pelo sistema de origem; sem ID, usa hash estável do conteúdo normalizado.
- A migração `010_patient_history_import.sql` foi aplicada ao banco conectado em 01/12/2026 após confirmação explícita de backup e autorização.
- Para criar um adaptador validado para Clínica Expert ou Clinicorp, enviar um exemplo de exportação sanitizado. Remova nomes, documentos, telefones, endereços, imagens e dados clínicos identificáveis.

## Rotas

- `GET /api/patients/:id/history` — timeline para admin/profissional.
- `POST /api/patient-history/import` — importação de lote, restrita a admin.

Não enviar credenciais nem arquivos reais de pacientes a terceiros. A importação não sobrescreve pacientes, prontuários ou registros financeiros existentes.
