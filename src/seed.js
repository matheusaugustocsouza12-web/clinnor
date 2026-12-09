require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('./db');
const { seedMarketingTemplates } = require('./marketing-templates');
const { createSeedTemplates } = require('./marketing-seed');

async function seed() {
  const email = (process.env.ADMIN_EMAIL || 'admin@brainmed.local').toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
  const clinic = await db.query("SELECT id FROM clinics WHERE slug = 'minha-clinica'");
  if (!clinic.rows[0]) throw new Error('Clínica inicial não encontrada. Execute as migrações primeiro.');
  const passwordHash = await bcrypt.hash(password, 12);
  await db.query(
    `INSERT INTO users (name, email, password_hash, role, active, clinic_id)
     VALUES ('Administrador CLINNOR', $1, $2, 'admin', true, $3)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash,
       role = 'admin', active = true`,
    [email, passwordHash, clinic.rows[0].id]
  );
  await db.query(
    `INSERT INTO clinic_settings (clinic_id, business_name)
     VALUES ($1, 'Minha Clínica')
     ON CONFLICT (clinic_id) DO NOTHING`,
    [clinic.rows[0].id]
  );
  await seedMarketingTemplates(db, createSeedTemplates());
  console.log(`Administrador criado ou atualizado: ${email}`);
  await db.pool.end();
}

seed().catch(async error => {
  console.error(error);
  await db.pool.end();
  process.exit(1);
});
