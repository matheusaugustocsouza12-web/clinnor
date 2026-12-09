
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const db = require('./db');

if (
  typeof process.env.JWT_SECRET !== 'string' ||
  Buffer.byteLength(process.env.JWT_SECRET) < 32 ||
  /^(replace|change|your)/i.test(process.env.JWT_SECRET)
) {
  throw new Error('JWT_SECRET deve ser uma chave aleatória configurada com pelo menos 32 bytes.');
}

function sign(user) {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
      name: user.name,
      clinic_id: user.clinic_id
    },
    process.env.JWT_SECRET,
    { expiresIn: '12h' }
  );
}

async function authenticate(email, password) {
  if (typeof email !== 'string' || typeof password !== 'string') {
    return null;
  }

  const result = await db.query(
    `SELECT
       u.id,
       u.name,
       u.email,
       u.password_hash,
       u.role,
       u.active,
       u.clinic_id,
       c.status AS clinic_status,
       c.name AS clinic_name,
       c.subscription_plan
     FROM users u
     JOIN clinics c ON c.id = u.clinic_id
     WHERE u.email = $1`,
    [email.trim().toLowerCase()]
  );

  const user = result.rows[0];

  if (
    !user ||
    !user.active ||
    user.clinic_status !== 'active' ||
    !(await bcrypt.compare(password, user.password_hash))
  ) {
    return null;
  }

  return user;
}

async function requireAuth(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');

  if (!token) {
    return res.status(401).json({ error: 'Autenticação necessária.' });
  }

  let payload;

  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
  }

  try {
    const result = await db.query(
      `SELECT
         u.id,
         u.name,
         u.email,
         u.role,
         u.active,
         u.clinic_id,
         c.status AS clinic_status
       FROM users u
       JOIN clinics c ON c.id = u.clinic_id
       WHERE u.id = $1`,
      [payload.sub]
    );

    const user = result.rows[0];

    if (!user || !user.active || user.clinic_status !== 'active') {
      return res.status(401).json({ error: 'Usuário ou clínica inativa.' });
    }

    req.user = {
      sub: user.id,
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      clinic_id: user.clinic_id
    };

    return next();
  } catch (error) {
    return next(error);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Permissão insuficiente.' });
    }

    next();
  };
}

module.exports = { sign, authenticate, requireAuth, requireRole };
