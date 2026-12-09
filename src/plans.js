const PLAN_CATALOG = Object.freeze({
  basic: Object.freeze({
    slug: 'basic',
    name: 'Básico',
    price: 197,
    description: 'Os recursos essenciais para organizar a rotina da clínica.',
    features: Object.freeze({
      dashboard: true,
      appointments: true,
      patients: true,
      finance: true,
      inventory: true,
      whatsapp: false,
      marketing: false,
      history_import: false,
      odontology: false,
    }),
    included: Object.freeze([
      'Dashboard e visão da clínica',
      'Cadastro e gestão de pacientes',
      'Agenda, profissionais e serviços',
      'Financeiro, cobranças e despesas',
      'Controle de estoque',
    ]),
  }),
  intermediate: Object.freeze({
    slug: 'intermediate',
    name: 'Intermediário',
    price: 297,
    description: 'Mais automação, comunicação e ferramentas para crescer.',
    features: Object.freeze({
      dashboard: true,
      appointments: true,
      patients: true,
      finance: true,
      inventory: true,
      whatsapp: true,
      marketing: true,
      history_import: true,
      odontology: true,
    }),
    included: Object.freeze([
      'Tudo do plano Básico',
      'Secretaria e conversas pelo WhatsApp',
      'Templates e Estúdio de Marketing',
      'Importação e consulta de históricos de pacientes',
    ]),
  }),
  master: Object.freeze({
    slug: 'master',
    name: 'Master',
    price: 397,
    description: 'Acesso completo aos módulos disponíveis no Clinnor.',
    features: Object.freeze({
      dashboard: true,
      appointments: true,
      patients: true,
      finance: true,
      inventory: true,
      whatsapp: true,
      marketing: true,
      history_import: true,
      odontology: true,
    }),
    included: Object.freeze([
      'Tudo do plano Intermediário',
      'Módulo de Odontologia',
      'Odontograma, exames e histórico odontológico',
      'Acesso a todos os recursos disponíveis no Clinnor',
    ]),
    unlimited: true,
    unlimitedNote: 'Sem cotas internas de usuários, registros ou funcionalidades.',
  }),
});

const FEATURE_MINIMUM_PLAN = Object.freeze({
  whatsapp: 'intermediate',
  marketing: 'intermediate',
  history_import: 'intermediate',
  odontology: 'intermediate',
})

function getPlan(planId) {
  const plan = PLAN_CATALOG[planId];
  if (!plan) throw new Error(`Plano de clínica desconhecido: ${planId}.`);
  return plan;
}

function listPlans() {
  return Object.values(PLAN_CATALOG);
}

async function getClinicPlan(db, clinicId) {
  const result = await db.query(
    'SELECT subscription_plan FROM clinics WHERE id = $1 AND status = $2',
    [clinicId, 'active']
  );
  if (!result.rows[0]) throw new Error('Clínica ativa não encontrada para consultar o plano.');
  return getPlan(result.rows[0].subscription_plan);
}

function createPlanFeatureGate({ db, requireAuth }) {
  return feature => (req, res, next) => {
    const authorize = async () => {
      try {
        const plan = await getClinicPlan(db, req.user.clinic_id);
        if (plan.features[feature] !== true) {
          const minimumPlan = FEATURE_MINIMUM_PLAN[feature];
          return res.status(403).json({
            error: `Este recurso está disponível a partir do plano ${getPlan(minimumPlan).name}.`,
            code: 'PLAN_FEATURE_REQUIRED',
            current_plan: plan.slug,
            required_plan: minimumPlan,
          });
        }
        req.clinicPlan = plan;
        return next();
      } catch (error) {
        return next(error);
      }
    };

    if (req.user) return authorize();
    return requireAuth(req, res, error => {
      if (error) return next(error);
      return authorize();
    });
  };
}

module.exports = {
  FEATURE_MINIMUM_PLAN,
  PLAN_CATALOG,
  createPlanFeatureGate,
  getClinicPlan,
  getPlan,
  listPlans,
};
