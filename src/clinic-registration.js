const crypto = require('crypto');
const bcrypt = require('bcryptjs');

class RegistrationError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function validateRegistration(input) {
  const { clinic_name: clinicName, name, email, password } = input || {};
  if (typeof clinicName !== 'string' || !clinicName.trim() || clinicName.trim().length > 160 ||
      typeof name !== 'string' || !name.trim() || name.trim().length > 160 ||
      typeof email !== 'string' || email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      typeof password !== 'string' || password.length < 10 || password.length > 72 ||
      Buffer.byteLength(password, 'utf8') > 72) {
    throw new RegistrationError(
      'Informe nome da clínica, responsável, e-mail válido e senha de 10 a 72 caracteres.'
    );
  }
  return {
    clinicName: clinicName.trim(),
    name: name.trim(),
    email: email.trim().toLowerCase(),
    password,
  };
}

async function registerClinic(db, input) {
  const registration = validateRegistration(input);
  const passwordHash = await bcrypt.hash(registration.password, 12);
  const baseSlug = registration.clinicName.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'clinica';
  const slug = `${baseSlug}-${crypto.randomBytes(5).toString('hex')}`;
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const clinicResult = await client.query(
      `INSERT INTO clinics (name, slug, subscription_plan)
       VALUES ($1, $2, 'basic')
       RETURNING id, name, subscription_plan`,
      [registration.clinicName, slug]
    );
    const userResult = await client.query(
      `INSERT INTO users (name, email, password_hash, role, active, clinic_id)
       VALUES ($1, $2, $3, 'admin', true, $4)
       RETURNING id, name, email, role, clinic_id`,
      [
        registration.name,
        registration.email,
        passwordHash,
        clinicResult.rows[0].id,
      ]
    );
    await client.query(
      `INSERT INTO clinic_settings (clinic_id, business_name)
       VALUES ($1, $2)`,
      [clinicResult.rows[0].id, registration.clinicName]
    );
    await client.query('COMMIT');
    return { clinic: clinicResult.rows[0], user: userResult.rows[0] };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Falha ao reverter o cadastro da clínica:', rollbackError.message);
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { RegistrationError, registerClinic, validateRegistration };
