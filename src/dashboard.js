function validDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function localDateString(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function registerDashboardRoutes(app, { db, requireAuth }) {
  app.get('/api/dashboard', requireAuth, async (req, res, next) => {
    try {
      const date = req.query.date === undefined ? localDateString() : req.query.date;
      if (!validDateOnly(date)) return res.status(400).json({ error: 'Data do dashboard inválida.' });
      const monthStart = `${date.slice(0, 7)}-01`;
      const monthAfter = (() => {
        const [year, month] = date.slice(0, 7).split('-').map(Number);
        return `${month === 12 ? year + 1 : year}-${String(month === 12 ? 1 : month + 1).padStart(2, '0')}-01`;
      })();
      const yearStart = `${date.slice(0, 4)}-01-01`;
      const yearAfter = `${Number(date.slice(0, 4)) + 1}-01-01`;
      const clinicId = req.user.clinic_id;
      const [
        appointmentToday,
        appointmentMonth,
        finance,
        expenseMonth,
        patients,
        stock,
      ] = await Promise.all([
        db.query(
          `SELECT COUNT(*)::integer AS total,
                  COUNT(*) FILTER (WHERE status = 'completed')::integer AS completed,
                  COUNT(*) FILTER (WHERE status = 'cancelled')::integer AS cancelled,
                  COUNT(*) FILTER (WHERE status IN ('pending', 'confirmed'))::integer AS scheduled
           FROM appointments
           WHERE clinic_id = $1
             AND (starts_at AT TIME ZONE 'America/Sao_Paulo')::date = $2::date`,
          [clinicId, date]
        ),
        db.query(
          `SELECT COUNT(*)::integer AS total,
                  COUNT(*) FILTER (WHERE status = 'completed')::integer AS completed,
                  COUNT(*) FILTER (WHERE status = 'cancelled')::integer AS cancelled
           FROM appointments
           WHERE clinic_id = $1
             AND (starts_at AT TIME ZONE 'America/Sao_Paulo')::date >= $2::date
             AND (starts_at AT TIME ZONE 'America/Sao_Paulo')::date < $3::date`,
          [clinicId, monthStart, monthAfter]
        ),
        db.query(
          `SELECT
             COALESCE(SUM(p.amount) FILTER (
               WHERE p.status = 'confirmed'
                 AND (p.received_at AT TIME ZONE 'America/Sao_Paulo')::date >= $2::date
                 AND (p.received_at AT TIME ZONE 'America/Sao_Paulo')::date < $3::date
             ), 0)::numeric(14,2) AS received_month,
             COALESCE(SUM(p.amount) FILTER (
               WHERE p.status = 'confirmed'
                 AND (p.received_at AT TIME ZONE 'America/Sao_Paulo')::date >= $4::date
                 AND (p.received_at AT TIME ZONE 'America/Sao_Paulo')::date < $5::date
             ), 0)::numeric(14,2) AS received_year
           FROM charge_payments p
           WHERE p.clinic_id = $1`,
          [clinicId, monthStart, monthAfter, yearStart, yearAfter]
        ),
        db.query(
          `SELECT COALESCE(SUM(amount), 0)::numeric(14,2) AS total
           FROM expenses
           WHERE clinic_id = $1 AND occurred_on >= $2::date AND occurred_on < $3::date`,
          [clinicId, monthStart, monthAfter]
        ),
        db.query(
          `SELECT COUNT(*)::integer AS total,
                  COUNT(*) FILTER (WHERE (created_at AT TIME ZONE 'America/Sao_Paulo')::date >= $2::date
                    AND (created_at AT TIME ZONE 'America/Sao_Paulo')::date < $3::date)::integer AS created_month
           FROM patients WHERE clinic_id = $1`,
          [clinicId, monthStart, monthAfter]
        ),
        db.query(
          `SELECT COUNT(*)::integer AS products,
                  COUNT(*) FILTER (WHERE quantity <= minimum_quantity)::integer AS low_stock
           FROM inventory_products WHERE clinic_id = $1 AND active = true`,
          [clinicId]
        ),
      ]);
      const [currentAppointments] = appointmentToday.rows;
      const [monthlyAppointments] = appointmentMonth.rows;
      const [money] = finance.rows;
      const receivedMonth = Number(money.received_month);
      const expenses = Number(expenseMonth.rows[0].total);
      const pending = await db.query(
        `SELECT
           COALESCE(SUM(GREATEST(c.amount - COALESCE(p.received_amount, 0), 0))
             FILTER (WHERE c.status IN ('pending', 'partially_paid')), 0)::numeric(14,2) AS pending,
           COALESCE(SUM(GREATEST(c.amount - COALESCE(p.received_amount, 0), 0))
             FILTER (WHERE c.status = 'overdue' OR
               (c.status IN ('pending', 'partially_paid') AND c.due_at < $2::date)), 0)::numeric(14,2) AS overdue
         FROM charges c
         LEFT JOIN LATERAL (
           SELECT SUM(amount) AS received_amount
           FROM charge_payments
           WHERE clinic_id = c.clinic_id AND charge_id = c.id AND status = 'confirmed'
         ) p ON true
         WHERE c.clinic_id = $1 AND c.status <> 'refunded'`,
        [clinicId, date]
      );
      return res.json({
        date,
        period: { month_start: monthStart, month_end_exclusive: monthAfter },
        appointments: {
          today: currentAppointments,
          month: monthlyAppointments,
        },
        finance: {
          received_month: receivedMonth,
          received_year: Number(money.received_year),
          expenses_month: expenses,
          net_month: receivedMonth - expenses,
          pending: Number(pending.rows[0].pending),
          overdue: Number(pending.rows[0].overdue),
          received_rule: 'Pagamentos registrados e não estornados; cobranças emitidas não são recebimento.',
        },
        patients: patients.rows[0],
        inventory: stock.rows[0],
      });
    } catch (error) {
      return next(error);
    }
  });
}

module.exports = { localDateString, registerDashboardRoutes, validDateOnly };
