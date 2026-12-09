(function (root, factory) {
  const library = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = library;
  if (root) root.MarketingTemplateLibrary = library;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const START_DATE = '2026-11-30';
  const CYCLE_DAYS = 90;
  const AREAS = ['HOF', 'Odontologia'];
  const FORMATS = ['Feed 1:1', 'Feed 4:5', 'Story 9:16', 'Carrossel'];
  const THEMES = [
    'Educativo', 'Autoridade', 'Dicas', 'Pós-procedimento',
    'Datas comemorativas', 'Depoimento', 'Bastidores', 'Reativação de pacientes',
  ];
  const VARIABLES = [
    '{{nome_clinica}}', '{{nome_profissional}}', '{{registro_profissional}}',
    '{{cidade}}', '{{whatsapp}}', '{{instagram}}',
  ];
  const PALETTES = [
    { background: '#F0F7FF', text: '#172554', accent: '#2563EB' },
    { background: '#F3F8F5', text: '#18352D', accent: '#43846C' },
    { background: '#FBF5F1', text: '#402D28', accent: '#BB765F' },
    { background: '#F5F2FB', text: '#30254D', accent: '#8064B5' },
    { background: '#F8F8F2', text: '#303427', accent: '#879455' },
    { background: '#F2F7F9', text: '#19333D', accent: '#43899B' },
  ];
  const ANGLES = [
    {
      label: 'Guia essencial',
      subtitle: 'Informação clara para cuidar com consciência',
      opening: 'Entender cada etapa ajuda a fazer escolhas com mais tranquilidade.',
      close: 'Anote suas dúvidas e converse com um profissional habilitado.',
    },
    {
      label: 'Dicas para sua consulta',
      subtitle: 'Uma conversa bem preparada faz diferença',
      opening: 'Cada pessoa tem uma história e objetivos próprios.',
      close: 'Leve seu histórico e suas perguntas para uma avaliação individual.',
    },
    {
      label: 'O que vale saber',
      subtitle: 'Conhecimento também faz parte do cuidado',
      opening: 'Informação responsável começa por fontes confiáveis e orientação profissional.',
      close: 'Salve este conteúdo e confirme o que se aplica ao seu caso com a equipe.',
    },
    {
      label: 'Conversa com especialista',
      subtitle: 'Cuidado individual, sem fórmulas prontas',
      opening: 'Uma avaliação considera contexto, necessidades e expectativas de cada pessoa.',
      close: 'Fale com {{nome_profissional}} para esclarecer suas dúvidas.',
    },
  ];
  const HOF_TOPICS = [
    ['Planejamento facial individual', 'Objetivos, histórico e avaliação ajudam a orientar uma conversa individual sobre planejamento facial.'],
    ['Naturalidade e expectativas', 'Expectativas realistas são construídas em diálogo, considerando características e necessidades individuais.'],
    ['Avaliação antes de qualquer procedimento', 'A avaliação profissional permite entender o histórico, esclarecer dúvidas e discutir possibilidades com responsabilidade.'],
    ['Anatomia e individualidade', 'Cada rosto tem características próprias; decisões de cuidado devem respeitar essa individualidade.'],
    ['Perguntas sobre toxina botulínica', 'Indicações, limitações e cuidados devem ser explicados pelo profissional após avaliação individual.'],
    ['Cuidados após procedimentos', 'As orientações variam conforme o procedimento realizado e devem ser fornecidas pela equipe responsável.'],
    ['Consulta de harmonização orofacial', 'Uma consulta é um espaço para conversar sobre objetivos, histórico de saúde e opções de cuidado.'],
    ['Segurança e informação', 'Informar-se sobre formação profissional, avaliação e acompanhamento contribui para decisões mais conscientes.'],
    ['Rotina de cuidados com a pele', 'Uma rotina adequada depende das características da pele e pode ser orientada por profissional habilitado.'],
    ['Bioestimuladores: perguntas para levar', 'Mecanismo, indicação, riscos e acompanhamento são temas para discutir em uma avaliação profissional.'],
    ['Preenchimento facial: informação responsável', 'A indicação e a técnica dependem de avaliação individual e devem ser explicadas pelo profissional responsável.'],
    ['Simetria e expressões naturais', 'A anatomia e a expressão de cada pessoa são únicas e devem ser consideradas em qualquer planejamento.'],
    ['Acompanhamento profissional', 'O acompanhamento permite esclarecer dúvidas e receber orientações adequadas ao cuidado realizado.'],
    ['Como escolher um profissional', 'Verifique habilitação, registro profissional, clareza nas orientações e disponibilidade para acompanhamento.'],
    ['Autocuidado sem pressão', 'Cuidar de si é uma escolha pessoal; informação e respeito às próprias expectativas vêm primeiro.'],
    ['Compartilhe uma experiência com responsabilidade', 'Depoimentos devem ser reais, autorizados e contextualizados. Preserve a privacidade, não prometa resultados e revise as regras vigentes do conselho profissional antes de publicar.', 'Depoimento'],
  ];
  const DENTAL_TOPICS = [
    ['Prevenção e saúde bucal', 'Hábitos diários e acompanhamento profissional fazem parte do cuidado contínuo com a saúde bucal.'],
    ['Higiene oral no dia a dia', 'Técnica, frequência e produtos devem ser orientados considerando a necessidade de cada pessoa.'],
    ['Primeira consulta odontológica', 'A consulta permite conversar sobre histórico, dúvidas e próximos passos de forma individualizada.'],
    ['Saúde da gengiva', 'Mudanças na gengiva merecem atenção; o cirurgião-dentista pode orientar avaliação e cuidados adequados.'],
    ['Sensibilidade dentária', 'A sensibilidade pode ter diferentes causas e precisa de avaliação para orientar o cuidado.'],
    ['Cuidados após atendimento odontológico', 'As recomendações dependem do atendimento realizado e devem seguir as instruções do dentista responsável.'],
    ['Saúde bucal infantil', 'O acompanhamento odontológico infantil ajuda a orientar hábitos adequados para cada fase do desenvolvimento.'],
    ['Alimentação e saúde bucal', 'Rotina alimentar e higiene influenciam a saúde bucal; orientações individuais podem ser conversadas na consulta.'],
    ['Clareamento dental: dúvidas comuns', 'Indicação, método e cuidados devem ser avaliados pelo cirurgião-dentista para cada pessoa.'],
    ['Aparelho ortodôntico e acompanhamento', 'O acompanhamento regular permite avaliar a evolução e ajustar orientações quando necessário.'],
    ['Próteses: adaptação e cuidado', 'Adaptação e higienização variam conforme o tipo de prótese; peça orientação à equipe responsável.'],
    ['Implantes: conversa informada', 'Condições de saúde e avaliação clínica ajudam o profissional a discutir opções e cuidados possíveis.'],
    ['Mau hálito: por onde começar', 'O mau hálito pode ter diferentes fatores; avaliação profissional ajuda a investigar e orientar.'],
    ['Bruxismo e proteção dental', 'Desconfortos e desgaste merecem conversa com o dentista para investigar causas e possibilidades.'],
    ['Retorno preventivo', 'A periodicidade das consultas é individual e pode ser combinada com o cirurgião-dentista.'],
    ['Depoimentos com informação e respeito', 'Se compartilhar uma experiência real, obtenha autorização específica, proteja dados pessoais e deixe claro que experiências individuais são pessoais e não representam promessa de resultados. Revise as regras vigentes do conselho antes de publicar.', 'Depoimento'],
  ];
  const SEASONAL_TOPICS = [
    ['Dezembro: cuidado também nas festas', 'Em períodos de celebração, manter hábitos de cuidado e procurar orientação quando necessário continua importante.'],
    ['Verão e rotina de autocuidado', 'Mudanças de rotina no verão são uma boa oportunidade para reforçar hábitos de cuidado e prevenção.'],
    ['Ano novo, novos hábitos de saúde', 'Pequenas rotinas consistentes podem apoiar o cuidado; escolha orientações adequadas ao seu contexto.'],
    ['Férias com cuidado e planejamento', 'Planejar consultas e manter orientações profissionais ajuda a cuidar da saúde também durante as férias.'],
    ['Volta à rotina com bem-estar', 'Retomar hábitos de cuidado pode começar com uma conversa e um plano adequado às suas necessidades.'],
  ];
  const THEME_BY_INDEX = [
    'Educativo', 'Dicas', 'Autoridade', 'Bastidores',
    'Pós-procedimento', 'Datas comemorativas', 'Reativação de pacientes',
  ];
  const FONTS = ['Manrope', 'Arial', 'Georgia', 'Trebuchet MS'];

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

  function addDays(dateString, days) {
    const date = new Date(`${dateString}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  function dayDifference(first, second) {
    return Math.floor((Date.parse(`${second}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86400000);
  }

  function slugify(value) {
    return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  function makeTemplate(area, topic, angle, index, topicIndex, today, calendarOffset) {
    const id = `${area === 'HOF' ? 'hof' : 'odonto'}-${slugify(topic[0])}-${slugify(angle.label)}`;
    const format = FORMATS[index % FORMATS.length];
    const theme = topic[2] || (topicIndex >= 15
      ? 'Datas comemorativas'
      : THEME_BY_INDEX[(index + topicIndex) % THEME_BY_INDEX.length]);
    const palette = PALETTES[(index + topicIndex) % PALETTES.length];
    const releaseOffset = calendarOffset ?? (
      area === 'HOF' ? index : index === 0 ? 0 : index + 30
    );
    const currentCycle = Math.max(0, Math.floor(dayDifference(START_DATE, today) / CYCLE_DAYS));
    const cycleStart = addDays(START_DATE, currentCycle * CYCLE_DAYS);
    const releaseDate = addDays(cycleStart, releaseOffset % CYCLE_DAYS);
    const title = `${topic[0]} — ${angle.label}`;
    const caption = `${angle.opening}\n\n${topic[1]}\n\n${angle.close}\n\nConteúdo informativo. A indicação e as orientações dependem de avaliação individual.\n\n{{nome_profissional}} · {{registro_profissional}} · {{nome_clinica}}`;
    const seasonal = topicIndex >= 15 && topic[2] !== 'Depoimento';
    return {
      catalog_id: id,
      area,
      especialidade: area,
      formato: format,
      tema: theme,
      titulo: title,
      subtitulo: angle.subtitle,
      conteudo: {
        subtitulo: angle.subtitle,
        legenda: caption,
        roteiro: format === 'Story 9:16' ? `${topic[0]}\n${topic[1]}\nConverse com um profissional habilitado.` : '',
        hashtags: area === 'HOF'
          ? '#HOF #SaúdeComResponsabilidade #InformaçãoEmSaúde'
          : '#Odontologia #SaúdeBucal #InformaçãoEmSaúde',
        cta: 'Converse com nossa equipe e tire suas dúvidas.',
        cor_fundo: palette.background,
        cor_texto: palette.text,
        cor_acento: palette.accent,
        fonte: FONTS[index % FONTS.length],
        tamanho_fonte: '36',
        logo_url: '',
        imagem_fundo_url: '',
        rodape: '{{nome_profissional}} · {{registro_profissional}}',
        imagem_fundo: '',
      },
      variaveis: VARIABLES,
      layout: { estilo: index % 3, posicao: index % 2 ? 'center' : 'left' },
      data_liberacao: releaseDate,
      novo_hoje: releaseDate === today,
      origem: 'seed',
      ativo: true,
      calendario: seasonal ? 'sazonal' : 'evergreen',
      preview: `${topic[1]} ${angle.close}`,
      _seasonal: seasonal,
    };
  }

  function buildArea(area, topics, today) {
    const templates = [];
    for (let topicIndex = 0; topicIndex < topics.length; topicIndex += 1) {
      const topic = topics[topicIndex];
      for (let angleIndex = 0; angleIndex < ANGLES.length; angleIndex += 1) {
        const index = topicIndex * ANGLES.length + angleIndex;
        templates.push(makeTemplate(area, topic, ANGLES[angleIndex], index, topicIndex, today));
      }
    }
    const seasonalOffsets = [25, 32, 21, 45, 65];
    SEASONAL_TOPICS.forEach((topic, index) => {
      const angle = ANGLES[index % ANGLES.length];
      templates.push(makeTemplate(
        area, topic, angle, 60 + index, 15 + index, today, seasonalOffsets[index]
      ));
    });
    return templates;
  }

  function getAllTemplates(today = localDateString()) {
    return [
      ...buildArea('HOF', HOF_TOPICS, today),
      ...buildArea('Odontologia', DENTAL_TOPICS, today),
    ];
  }

  function getAvailableTemplates(today = localDateString()) {
    if (today < START_DATE) return [];
    const dayInCycle = ((dayDifference(START_DATE, today) % CYCLE_DAYS) + CYCLE_DAYS) % CYCLE_DAYS;
    return getAllTemplates(today).filter(template => {
      const offset = dayDifference(addDays(START_DATE, Math.max(0, Math.floor(dayDifference(START_DATE, today) / CYCLE_DAYS) * CYCLE_DAYS)), template.data_liberacao);
      return offset <= dayInCycle;
    }).map(template => ({ ...template, novo_hoje: template.data_liberacao === today }));
  }

  function getReleaseCalendar(today = localDateString()) {
    return getAllTemplates(today)
      .map(({ catalog_id, area, titulo, data_liberacao }) => ({ catalog_id, area, titulo, data_liberacao }))
      .sort((a, b) => a.data_liberacao.localeCompare(b.data_liberacao));
  }

  function formatDate(dateString) {
    if (!dateString) return '—';
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric',
    }).format(new Date(`${dateString}T12:00:00Z`));
  }

  function normalizeTemplate(template) {
    const content = template.conteudo || {};
    return {
      ...template,
      area: template.area || template.especialidade,
      subtitulo: content.subtitulo || template.subtitulo || '',
      conteudo: {
        subtitulo: content.subtitulo || template.subtitulo || '',
        legenda: content.legenda || '',
        roteiro: content.roteiro || '',
        hashtags: content.hashtags || '',
        cta: content.cta || '',
        cor_fundo: content.cor_fundo || '#F0F7FF',
        cor_texto: content.cor_texto || '#172554',
        cor_acento: content.cor_acento || '#2563EB',
        fonte: content.fonte || 'Manrope',
        tamanho_fonte: content.tamanho_fonte || '36',
        logo_url: content.logo_url || '',
        imagem_fundo_url: content.imagem_fundo_url || '',
        imagem_fundo: content.imagem_fundo || '',
        rodape: content.rodape || '{{nome_profissional}} · {{registro_profissional}}',
      },
    };
  }

  return {
    AREAS,
    CYCLE_DAYS,
    FORMATS,
    START_DATE,
    THEMES,
    VARIABLES,
    formatDate,
    getAllTemplates,
    getAvailableTemplates,
    getReleaseCalendar,
    localDateString,
    normalizeTemplate,
  };
});
