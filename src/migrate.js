require('dotenv').config();
const fs = require('fs');
const path = require('path');
const db = require('./db');

const MIGRATIONS = [
  { version: '003', file: '003_marketing_templates.sql' },
  { version: '004', file: '004_marketing_template_calendar.sql' },
  { version: '005', file: '005_clinic_data.sql' },
  { version: '006', file: '006_clinic_integrations_payments.sql' },
  { version: '007', file: '007_marketing_studio.sql' },
  { version: '008', file: '008_odontology_core.sql' },
  { version: '009', file: '009_odontology_exams.sql' },
  { version: '010', file: '010_patient_history_import.sql' },
  { version: '011', file: '011_ana_clinic_instructions.sql' },
  { version: '012', file: '012_ana_whatsapp_workflows.sql' },
  { version: '013', file: '013_clinic_subscription_plans.sql' },
  { version: '014', file: '014_clinic_quotes.sql' },
  { version: '015', file: '015_marketing_ai_assistant.sql' },
  { version: '016', file: '016_patient_areas.sql' },
];

async function hasColumn(client, table, column) {
  const result = await client.query(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2
     ) AS present`,
    [table, column]
  );
  return result.rows[0].present;
}

async function tableExists(client, table) {
  const result = await client.query('SELECT to_regclass($1) IS NOT NULL AS present', [table]);
  return result.rows[0].present;
}

async function constraintExists(client, table, constraint) {
  const result = await client.query(
    `SELECT EXISTS (
       SELECT 1 FROM pg_constraint
       WHERE conname = $1 AND conrelid = to_regclass($2)
     ) AS present`,
    [constraint, table]
  );
  return result.rows[0].present;
}

async function constraintDefinitionContains(client, table, constraint, text) {
  const result = await client.query(
    `SELECT COALESCE(pg_get_constraintdef(oid), '') ILIKE $3 AS present
     FROM pg_constraint
     WHERE conname = $1 AND conrelid = to_regclass($2)`,
    [constraint, table, `%${text}%`]
  );
  return result.rows[0]?.present === true;
}

async function migrationStructureExists(client, version) {
  if (version === '003') {
    return (await tableExists(client, 'marketing_templates')) &&
      (await tableExists(client, 'marketing_templates_usuario')) &&
      (await hasColumn(client, 'clinic_settings', 'professional_name'));
  }
  if (version === '004') {
    return (await hasColumn(client, 'marketing_templates', 'catalog_id')) &&
      (await hasColumn(client, 'marketing_templates', 'layout')) &&
      (await hasColumn(client, 'marketing_templates', 'data_liberacao')) &&
      (await constraintExists(client, 'marketing_templates', 'marketing_templates_formato_check'));
  }
  if (version === '005') {
    return (await tableExists(client, 'patients')) &&
      (await tableExists(client, 'inventory_products')) &&
      (await tableExists(client, 'inventory_movements')) &&
      (await tableExists(client, 'expenses')) &&
      (await constraintExists(client, 'inventory_movements', 'inventory_movements_product_clinic_fkey'));
  }
  if (version === '006') {
    return (await tableExists(client, 'clinic_integrations')) &&
      (await tableExists(client, 'charge_payments')) &&
      (await tableExists(client, 'clinic_audit_log')) &&
      (await hasColumn(client, 'charges', 'patient_id')) &&
      (await constraintExists(client, 'charge_payments', 'charge_payments_charge_clinic_fkey'));
  }
  if (version === '007') {
    return (await tableExists(client, 'cat_lotes')) &&
      (await tableExists(client, 'cat_familias')) &&
      (await tableExists(client, 'cat_modelos')) &&
      (await tableExists(client, 'cat_variacoes')) &&
      (await tableExists(client, 'cat_adesivos')) &&
      (await tableExists(client, 'cat_auditoria')) &&
      (await tableExists(client, 'sm_designs')) &&
      (await tableExists(client, 'sm_design_versoes')) &&
      (await tableExists(client, 'sm_brandkit')) &&
      (await tableExists(client, 'sm_favoritos')) &&
      (await tableExists(client, 'sm_uploads')) &&
      (await tableExists(client, 'sm_exportacoes')) &&
      (await tableExists(client, 'cat_job_logs')) &&
      (await hasColumn(client, 'cat_modelos', 'reviewed')) &&
      (await hasColumn(client, 'cat_lotes', 'publish_at')) &&
      (await constraintDefinitionContains(client, 'users', 'users_role_check', 'platform_admin'));
  }
  if (version === '008') {
    return (await hasColumn(client, 'patients', 'cpf')) &&
      (await tableExists(client, 'odonto_odontogramas')) &&
      (await tableExists(client, 'odonto_odontograma_versions')) &&
      (await tableExists(client, 'auditoria_odonto')) &&
      (await constraintExists(client, 'odonto_odontogramas', 'odonto_odontogramas_patient_clinic_fkey'));
  }
  if (version === '009') {
    return (await tableExists(client, 'odonto_exames')) &&
      (await tableExists(client, 'odonto_exames_auditoria')) &&
      (await constraintExists(client, 'odonto_exames', 'odonto_exames_patient_clinic_fkey'));
  }
  if (version === '010') {
    return (await tableExists(client, 'patient_history_import_batches')) &&
      (await tableExists(client, 'patient_history_records')) &&
      (await constraintExists(client, 'patient_history_records', 'patient_history_records_patient_clinic_fkey'));
  }
  if (version === '011') {
    return await hasColumn(client, 'clinic_settings', 'ana_clinic_instructions');
  }
  if (version === '012') {
    return (await hasColumn(client, 'clinic_settings', 'ana_knowledge')) &&
      (await tableExists(client, 'ana_media')) &&
      (await hasColumn(client, 'ana_media', 'before_after'));
  }
  if (version === '013') {
    return (await hasColumn(client, 'clinics', 'subscription_plan')) &&
      (await constraintExists(client, 'clinics', 'clinics_subscription_plan_check')) &&
      (await tableExists(client, 'clinic_plan_changes'));
  }
  if (version === '014') {
    return (await tableExists(client, 'clinic_quotes')) &&
      (await constraintExists(client, 'clinic_quotes', 'clinic_quotes_user_clinic_fkey')) &&
      (await constraintExists(client, 'clinic_quotes', 'clinic_quotes_clinic_number_key'));
  }
  if (version === '015') {
    return (await tableExists(client, 'marketing_ai_conversations')) &&
      (await tableExists(client, 'marketing_ai_messages')) &&
      (await constraintExists(client, 'marketing_ai_conversations', 'marketing_ai_conversations_user_clinic_fkey')) &&
      (await constraintExists(client, 'marketing_ai_messages', 'marketing_ai_messages_conversation_clinic_fkey'));
  }
  if (version === '016') {
    const index = await client.query(
      "SELECT to_regclass('patients_clinic_areas_idx') IS NOT NULL AS present"
    );
    return (await hasColumn(client, 'patients', 'areas')) &&
      (await constraintExists(client, 'patients', 'patients_areas_check')) &&
      index.rows[0].present;
  }
  return false;
}

async function baselineExistingClinicMigrations(client) {
  const base = await client.query(
    `SELECT
       to_regclass('clinics') IS NOT NULL AS clinics_exists,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'users' AND column_name = 'clinic_id' AND is_nullable = 'NO'
       ) AS users_tenant_ready,
       EXISTS (
         SELECT 1 FROM pg_constraint
         WHERE conname = 'clinic_settings_clinic_id_key'
           AND conrelid = to_regclass('clinic_settings')
       ) AS isolation_migration_applied`
  );
  const state = base.rows[0];
  if (!state.clinics_exists || !state.users_tenant_ready || !state.isolation_migration_applied) {
    throw new Error(
      'A estrutura de clínicas das migrações 001/002 não foi confirmada. ' +
      'O runner não executa essas migrações automaticamente; faça uma revisão manual.'
    );
  }
  await client.query(
    `INSERT INTO schema_migrations (version, file)
     VALUES ('001', '001_create_clinics.sql'), ('002', '002_add_clinic_isolation.sql')
     ON CONFLICT (version) DO NOTHING`
  );
}

async function applyMigration(client, migration, sqlDirectory) {
  const filePath = path.join(sqlDirectory, 'migrations', migration.file);
  const sql = fs.readFileSync(filePath, 'utf8')
    .replace(/^\s*BEGIN\s*;/i, '')
    .replace(/COMMIT\s*;\s*$/i, '');
  await client.query('BEGIN');
  try {
    await client.query(sql);
    if (!await migrationStructureExists(client, migration.version)) {
      throw new Error(`A estrutura esperada não foi criada pela migração ${migration.file}.`);
    }
    await client.query(
      'INSERT INTO schema_migrations (version, file) VALUES ($1, $2)',
      [migration.version, migration.file]
    );
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  }
}

async function migrate() {
  const sqlDirectory = path.join(__dirname, '..', 'sql');
  const client = await db.pool.connect();
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version TEXT PRIMARY KEY,
         file TEXT NOT NULL,
         applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`
    );
    await baselineExistingClinicMigrations(client);
    for (const migration of MIGRATIONS) {
      const recorded = await client.query(
        'SELECT 1 FROM schema_migrations WHERE version = $1',
        [migration.version]
      );
      if (recorded.rows[0]) continue;

      if (await migrationStructureExists(client, migration.version)) {
        await client.query(
          'INSERT INTO schema_migrations (version, file) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING',
          [migration.version, migration.file]
        );
        console.log(`Migração ${migration.version} já aplicada; versão registrada.`);
        continue;
      }

      await applyMigration(client, migration, sqlDirectory);
      console.log(`Migração ${migration.version} aplicada.`);
    }

    if (process.argv.includes('--migrations-only')) {
      console.log('Migrações concluídas sem executar seeds.');
      return;
    }

    const { seedMarketingTemplates } = require('./marketing-templates');
    const { createSeedTemplates } = require('./marketing-seed');
    const seeded = await seedMarketingTemplates(db, createSeedTemplates());
    console.log(`Templates iniciais adicionados: ${seeded}.`);
    const { seedMarketingCatalog } = require('./marketing-catalog-seed');
    const catalogSeed = await seedMarketingCatalog(db);
    console.log(
      `Catálogo inicial: ${catalogSeed.families} famílias, ` +
      `${catalogSeed.variations} variações, ${catalogSeed.lots} lotes e ` +
      `${catalogSeed.stickers} adesivos.`
    );
  } finally {
    client.release();
    await db.pool.end();
  }
}

migrate().catch(error => {
  console.error('Falha ao migrar o banco:', error.message);
  process.exitCode = 1;
});
