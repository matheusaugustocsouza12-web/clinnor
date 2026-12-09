(function () {
  const api = window.BrainMedAPI?.api;
  const state = {
    patient: null,
    dentition: 'permanente',
    mode: 'dados_atual',
    current: {},
    planned: {},
    version: 0,
    updatedAt: null,
    selected: null,
    history: [],
    examObjectUrls: [],
    preview: null,
    searchTimer: null,
    patientRequestId: 0,
    searchRequestId: 0,
  };
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CONDITIONS = {
    higido: { label: 'Hígido', color: '#ffffff' },
    carie: { label: 'Cárie', color: '#fecaca' },
    restauracao: { label: 'Restauração', color: '#bfdbfe' },
    endodontia: { label: 'Endodontia', color: '#ddd6fe' },
    coroa: { label: 'Coroa', color: '#fde68a' },
    implante: { label: 'Implante', color: '#fcd34d' },
    ausente: { label: 'Ausente', color: '#e2e8f0' },
    extracao_indicada: { label: 'Extração indicada', color: '#fed7aa' },
    fratura: { label: 'Fratura', color: '#fda4af' },
    selante: { label: 'Selante', color: '#a7f3d0' },
    lesao_periapical: { label: 'Lesão periapical', color: '#f9a8d4' },
    mobilidade: { label: 'Mobilidade', color: '#cbd5e1' },
    recessao: { label: 'Recessão', color: '#fdba74' },
  };
  const FACE_GEOMETRY = [
    { slot: 'outer', points: '3,3 27,3 21,10 9,10' },
    { slot: 'inner', points: '9,20 21,20 27,27 3,27' },
    { slot: 'left', points: '3,3 9,10 9,20 3,27' },
    { slot: 'right', points: '27,3 21,10 21,20 27,27' },
    { slot: 'center', points: '9,10 21,10 21,20 9,20' },
  ];
  const PERMANENT_ROWS = [
    { teeth: [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28], upper: true },
    { teeth: [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38], upper: false },
  ];
  const DECIDUOUS_ROWS = [
    { teeth: [55, 54, 53, 52, 51, 61, 62, 63, 64, 65], upper: true },
    { teeth: [85, 84, 83, 82, 81, 71, 72, 73, 74, 75], upper: false },
  ];

  function byId(id) {
    return document.getElementById(id);
  }

  function showMessage(message, type = 'error') {
    const target = byId('odonto-status');
    if (!target) return;
    target.hidden = !message;
    target.className = `odonto-message ${type}`;
    target.textContent = message;
  }

  function formatDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('pt-BR');
  }

  function localToday() {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const date = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${date.year}-${date.month}-${date.day}`;
  }

  function clearExamObjectUrls() {
    for (const url of state.examObjectUrls) URL.revokeObjectURL(url);
    state.examObjectUrls = [];
  }

  function getCurrentData() {
    return state.preview?.snapshot?.[state.mode] || state[state.mode];
  }

  function getVisibleRows() {
    if (state.dentition === 'permanente') return PERMANENT_ROWS;
    if (state.dentition === 'decidua') return DECIDUOUS_ROWS;
    return [
      PERMANENT_ROWS[0], DECIDUOUS_ROWS[0],
      DECIDUOUS_ROWS[1], PERMANENT_ROWS[1],
    ];
  }

  function faceName(slot, upper, quadrant) {
    if (slot === 'center') return 'oclusal_incisal';
    if (slot === 'outer') return 'vestibular';
    if (slot === 'inner') return 'lingual_palatina';
    const mesialIsRight = quadrant === '1' || quadrant === '4';
    const isRight = slot === 'right';
    return isRight === mesialIsRight ? 'mesial' : 'distal';
  }

  function addSvgElement(parent, name, attributes = {}) {
    const element = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    parent.append(element);
    return element;
  }


function renderChart() {
  const chart = byId('odonto-chart');
  if (!chart) return;

  chart.replaceChildren();

  const rows = getVisibleRows();
  const chartHeight = rows.length === 2 ? 132 : 260;

  chart.setAttribute('viewBox', `0 0 570 ${chartHeight}`);

  const defs = addSvgElement(chart, 'defs');

  const toothShapes = {
    incisor: 'M7 1 C3 2 2 6 3 12 C3 19 6 25 14 27 C22 25 25 19 25 12 C26 6 25 2 21 1 C17 0 11 0 7 1 Z',
    canine: 'M14 1 C8 1 4 5 4 12 C4 19 8 25 14 27 C20 25 24 19 24 12 C24 5 20 1 14 1 Z',
    premolar: 'M8 1 C3 3 2 8 3 14 C3 21 7 26 14 27 C21 26 25 21 25 14 C26 8 24 3 20 1 C16 0 12 0 8 1 Z',
    molar: 'M7 1 C2 2 1 7 2 13 C1 20 5 26 10 27 C13 28 15 27 18 27 C24 27 27 21 26 14 C27 7 24 2 20 1 C15 0 11 0 7 1 Z'
  };

  const faceShapes = [
    { slot: 'outer', d: 'M3 2 L25 2 L20 9 L8 9 Z' },
    { slot: 'inner', d: 'M8 19 L20 19 L25 26 L3 26 Z' },
    { slot: 'left', d: 'M3 2 L8 9 L8 19 L3 26 Z' },
    { slot: 'right', d: 'M25 2 L20 9 L20 19 L25 26 Z' },
    { slot: 'center', d: 'M8 9 L20 9 L20 19 L8 19 Z' }
  ];

  rows.forEach((row, rowIndex) => {
    const gap = row.teeth.length === 16 ? 12 : 0;
    const rowWidth = row.teeth.length * 34 + gap;
    const startX = Math.max(2, (570 - rowWidth) / 2);
    const y = rows.length === 2 ? 12 + rowIndex * 64 : 8 + rowIndex * 62;

    row.teeth.forEach((tooth, index) => {
      const toothId = String(tooth);
      const quadrant = toothId[0];
      const lastDigit = toothId.slice(-1);

      let toothType;

      if (['1', '2'].includes(lastDigit)) {
        toothType = 'incisor';
      } else if (lastDigit === '3') {
        toothType = 'canine';
      } else if (['4', '5'].includes(lastDigit)) {
        toothType = 'premolar';
      } else {
        toothType = 'molar';
      }

      const x = startX + index * 34 +
        (row.teeth.length === 16 && index >= 8 ? gap : 0);

      const group = addSvgElement(chart, 'g');
      const clipId = `tooth-clip-${toothId}`;

      const clip = addSvgElement(defs, 'clipPath', {
        id: clipId,
        clipPathUnits: 'userSpaceOnUse'
      });

      addSvgElement(clip, 'path', {
        d: toothShapes[toothType],
        transform: `translate(${x + 3} ${y + 13})`
      });

      const labelY = row.upper ? y + 9 : y + 43;

      const label = addSvgElement(group, 'text', {
        x: x + 17,
        y: labelY,
        class: 'tooth-label'
      });

      label.textContent = toothId;

      addSvgElement(group, 'path', {
        d: toothShapes[toothType],
        transform: `translate(${x + 3} ${y + 13})`,
        fill: '#ffffff',
        stroke: '#64748b',
        'stroke-width': '1.2'
      });

      faceShapes.forEach(face => {
        const faceId = faceName(face.slot, row.upper, quadrant);
        const details = getCurrentData()?.[toothId]?.[faceId];
        const condition = details?.condicao || 'higido';

        addSvgElement(group, 'path', {
          d: face.d,
          transform: `translate(${x + 3} ${y + 13})`,
          'clip-path': `url(#${clipId})`,
          class: `tooth-face${
            state.selected?.tooth === toothId &&
            state.selected.face === faceId ? ' selected' : ''
          }`,
          fill: CONDITIONS[condition]?.color || '#ffffff',
          'data-tooth': toothId,
          'data-face': faceId,
          tabindex: '0',
          role: 'button',
          'aria-label': `Dente ${toothId}, face ${
            faceId.replace('_', '/')
          }, ${CONDITIONS[condition]?.label || condition}`
        });
      });

      addSvgElement(group, 'path', {
        d: toothShapes[toothType],
        transform: `translate(${x + 3} ${y + 13})`,
        fill: 'none',
        stroke: '#64748b',
        'stroke-width': '1.2',
        'pointer-events': 'none'
      });
    });
  });

  chart.setAttribute(
    'aria-label',
    `Odontograma ${
      state.dentition === 'decidua' ? 'decíduo' :
      state.dentition === 'mista' ? 'misto' : 'permanente'
    }`
  );
}

  function refreshSelectionLabel() {
    const label = byId('odonto-selected-face');
    if (!label) return;
    if (!state.selected) {
      label.textContent = 'Selecione uma face no odontograma.';
      return;
    }
    const details = getCurrentData()?.[state.selected.tooth]?.[state.selected.face];
    const condition = details?.condicao ? CONDITIONS[details.condicao]?.label : null;
    label.textContent = `Dente ${state.selected.tooth} · face ${state.selected.face.replace('_', '/')} · ${condition || 'sem registro'}`;
  }

  async function loadHistory() {
    if (!state.patient) return;
    const patientId = state.patient.id;
    const list = byId('odonto-history');
    list.replaceChildren();
    try {
      const history = await api(`/api/odontologia/pacientes/${encodeURIComponent(patientId)}/odontograma/historico`);
      if (state.patient?.id !== patientId) return;
      state.history = history;
      if (!state.history.length) {
        const empty = document.createElement('span');
        empty.className = 'ss';
        empty.textContent = 'Ainda não há versões salvas.';
        list.append(empty);
        return;
      }
      for (const version of state.history) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'bo';
        const who = version.professional_name ? ` · ${version.professional_name}` : '';
        button.textContent = `Versão ${version.version} · ${formatDate(version.created_at)}${who}`;
        button.addEventListener('click', () => {
          if (Number(version.version) === Number(state.version)) {
            state.preview = null;
            byId('odonto-save').disabled = false;
          } else {
            state.preview = version;
            byId('odonto-save').disabled = true;
          }
          renderChart();
          refreshSelectionLabel();
          updateModeButtons();
          showMessage(
            state.preview ? 'Visualizando uma versão anterior; volte à versão atual para editar.' : '',
            'success'
          );
        });
        list.append(button);
      }
    } catch (error) {
      list.textContent = `Não foi possível carregar o histórico: ${error.message}`;
    }
  }

  function updateModeButtons() {
    byId('odonto-mode-current').className = state.mode === 'dados_atual' ? 'bp' : 'bo';
    byId('odonto-mode-planned').className = state.mode === 'dados_planejados' ? 'bp' : 'bo';
    byId('odonto-mode-current').setAttribute('aria-pressed', String(state.mode === 'dados_atual'));
    byId('odonto-mode-planned').setAttribute('aria-pressed', String(state.mode === 'dados_planejados'));
    byId('odonto-dentition').value = state.dentition;
  }

  async function openPatient(patient) {
    const requestId = ++state.patientRequestId;
    state.patient = patient;
    state.selected = null;
    state.preview = null;
    byId('odonto-exam-form').reset();
    byId('odonto-exam-status').textContent = '';
    byId('odonto-exam-date').value = localToday();
    state.current = {};
    state.planned = {};
    state.version = 0;
    state.updatedAt = null;
    byId('odonto-patient-workspace').hidden = false;
    byId('odonto-selected-patient').textContent =
      [patient.name, patient.cpf ? `CPF ${patient.cpf}` : '', patient.phone].filter(Boolean).join(' · ');
    byId('odonto-save').disabled = false;
    renderChart();
    refreshSelectionLabel();
    byId('odonto-history').replaceChildren();
    try {
      const result = await api(`/api/odontologia/pacientes/${encodeURIComponent(patient.id)}/odontograma`);
      if (requestId !== state.patientRequestId) return;
      state.patient = result.patient;
      state.dentition = result.odontogram.tipo_denticao || 'permanente';
      state.current = result.odontogram.dados_atual || {};
      state.planned = result.odontogram.dados_planejados || {};
      state.version = Number(result.odontogram.version || 0);
      state.updatedAt = result.odontogram.updated_at;
      updateModeButtons();
      renderChart();
      refreshSelectionLabel();
      byId('odonto-save-state').textContent = state.updatedAt
        ? `Versão ${state.version} · salva em ${formatDate(state.updatedAt)}`
        : 'Odontograma ainda não salvo';
      await loadHistory();
      await loadExams();
      byId('odonto-patient-workspace').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (error) {
      if (requestId !== state.patientRequestId) return;
      renderChart();
      refreshSelectionLabel();
      byId('odonto-save-state').textContent = '';
      showMessage(`Não foi possível abrir o prontuário: ${error.message}`);
    }
  }

  function renderSearchResults(patients, query) {
    const results = byId('odonto-search-results');
    results.replaceChildren();
    if (!query || query.length < 2) {
      results.textContent = 'Digite pelo menos 2 caracteres para buscar no cadastro da clínica.';
      return;
    }
    if (!patients.length) {
      results.textContent = 'Nenhum paciente encontrado. Você pode cadastrá-lo sem sair deste módulo.';
      return;
    }
    for (const patient of patients) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'odonto-patient-result';
      const identity = document.createElement('span');
      const name = document.createElement('strong');
      name.textContent = patient.name;
      const details = document.createElement('small');
      details.className = 'ss';
      details.textContent = [patient.cpf ? `CPF ${patient.cpf}` : '', patient.phone, patient.email]
        .filter(Boolean).join(' · ') || 'Sem dados de contato';
      identity.append(name, document.createElement('br'), details);
      const action = document.createElement('span');
      action.textContent = 'Abrir prontuário →';
      button.append(identity, action);
      button.addEventListener('click', () => openPatient(patient));
      results.append(button);
    }
  }

  async function searchPatients(query) {
    const requestId = ++state.searchRequestId;
    const cleaned = query.trim();
    if (cleaned.length < 2) {
      renderSearchResults([], cleaned);
      return;
    }
    const results = byId('odonto-search-results');
    results.textContent = 'Buscando pacientes…';
    try {
      const patients = await api(`/api/odontologia/pacientes?q=${encodeURIComponent(cleaned)}`);
      if (requestId !== state.searchRequestId ||
          byId('odonto-patient-search').value.trim() !== cleaned) return;
      renderSearchResults(patients, cleaned);
    } catch (error) {
      if (requestId !== state.searchRequestId) return;
      results.textContent = `Não foi possível buscar pacientes: ${error.message}`;
    }
  }

  async function loadDashboard() {
    if (!api || !byId('odonto-today-count')) return;
    const list = byId('odonto-today-list');
    list.textContent = 'Carregando agenda da clínica…';
    try {
      const dashboard = await api('/api/odontologia/dashboard');
      const appointments = dashboard.appointments_today || [];
      byId('odonto-today-count').textContent = String(appointments.length);
      byId('odonto-exams-today').textContent = String(dashboard.exams_received_today || 0);
      byId('odonto-exams-triage').textContent = String(dashboard.exams_triage || 0);
      byId('odonto-today-note').textContent = `${new Date(`${dashboard.date}T12:00:00`).toLocaleDateString('pt-BR')} · agenda da clínica`;
      list.replaceChildren();
      if (!appointments.length) {
        list.textContent = 'Nenhum atendimento agendado para hoje.';
        return;
      }
      for (const appointment of appointments) {
        const row = document.createElement('div');
        row.className = 'odonto-patient-result';
        const info = document.createElement('span');
        const name = document.createElement('strong');
        name.textContent = appointment.patient_name;
        const detail = document.createElement('small');
        detail.className = 'ss';
        detail.textContent = [appointment.procedure_name, appointment.status].filter(Boolean).join(' · ');
        info.append(name, document.createElement('br'), detail);
        const time = document.createElement('span');
        time.textContent = new Date(appointment.starts_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        row.append(info, time);
        if (appointment.patient_id) {
          row.tabIndex = 0;
          row.setAttribute('role', 'button');
          row.addEventListener('click', async () => {
            const matches = await api(`/api/odontologia/pacientes?q=${encodeURIComponent(appointment.patient_name)}`);
            const patient = matches.find(item => item.id === appointment.patient_id);
            if (patient) await openPatient(patient);
          });
        }
        list.append(row);
      }
      showMessage('');
    } catch (error) {
      byId('odonto-today-count').textContent = '—';
      byId('odonto-exams-today').textContent = '—';
      byId('odonto-exams-triage').textContent = '—';
      list.textContent = `Não foi possível carregar os atendimentos: ${error.message}`;
      showMessage(`Falha ao carregar o painel odontológico: ${error.message}`);
    }
  }

  async function loadExams() {
    if (!state.patient) return;
    const patientId = state.patient.id;
    const list = byId('odonto-exam-list');
    clearExamObjectUrls();
    list.textContent = 'Carregando exames…';
    try {
      const exams = await api(`/api/odontologia/pacientes/${encodeURIComponent(patientId)}/exames`);
      if (state.patient?.id !== patientId) return;
      list.replaceChildren();
      if (!exams.length) {
        list.textContent = 'Nenhum exame vinculado a este paciente.';
        return;
      }
      for (const exam of exams) {
        const row = document.createElement('article');
        row.className = 'card';
        const title = document.createElement('strong');
        title.textContent = exam.file_name;
        const detail = document.createElement('div');
        detail.className = 'ss';
        detail.textContent = [
          exam.exam_type.replaceAll('_', ' '),
          exam.specialty,
          new Date(`${exam.exam_date}T12:00:00`).toLocaleDateString('pt-BR'),
          `${(exam.file_size / (1024 * 1024)).toFixed(2)} MB`,
          exam.teeth?.length ? `Dentes: ${exam.teeth.join(', ')}` : '',
        ].filter(Boolean).join(' · ');
        const actions = document.createElement('div');
        actions.className = 'fl3 g8 mt12';
        const fileButton = document.createElement('button');
        fileButton.type = 'button';
        fileButton.className = 'bo';
        fileButton.textContent = exam.mime_type.startsWith('image/') ? 'Visualizar imagem' : 'Baixar arquivo';
        fileButton.addEventListener('click', async () => {
          fileButton.disabled = true;
          try {
            const blob = await api(
              `/api/odontologia/exames/${encodeURIComponent(exam.id)}/arquivo`,
              { responseType: 'blob' }
            );
            const url = URL.createObjectURL(blob);
            state.examObjectUrls.push(url);
            if (exam.mime_type.startsWith('image/')) {
              const image = document.createElement('img');
              image.src = url;
              image.alt = `Exame ${exam.file_name}`;
              image.style.cssText = 'display:block;max-width:100%;max-height:560px;object-fit:contain;margin-top:12px;border-radius:8px';
              const previous = row.querySelector('img');
              if (previous?.src) URL.revokeObjectURL(previous.src);
              previous?.remove();
              row.append(image);
              fileButton.textContent = 'Atualizar visualização';
            } else {
              const anchor = document.createElement('a');
              anchor.href = url;
              anchor.download = exam.file_name;
              anchor.click();
              window.setTimeout(() => URL.revokeObjectURL(url), 60000);
            }
          } catch (error) {
            showMessage(`Não foi possível abrir o arquivo: ${error.message}`);
          } finally {
            fileButton.disabled = false;
          }
        });
        actions.append(fileButton);
        row.append(title, detail, actions);
        list.append(row);
      }
    } catch (error) {
      if (state.patient?.id !== patientId) return;
      list.textContent = `Não foi possível carregar os exames: ${error.message}`;
    }
  }

  async function uploadExam(event) {
    event.preventDefault();
    if (!state.patient) return;
    const file = byId('odonto-exam-file').files?.[0];
    const status = byId('odonto-exam-status');
    const button = byId('odonto-exam-upload');
    if (!file) return;
    if (file.size === 0 || file.size > 20 * 1024 * 1024) {
      status.textContent = 'O arquivo deve ter entre 1 byte e 20 MB.';
      return;
    }
    const fileName = file.name.toLowerCase();
    const mimeType = /\.(dcm|dicom)$/.test(fileName) ? 'application/dicom' : file.type;
    if (!['image/jpeg', 'image/png', 'application/pdf', 'application/dicom'].includes(mimeType)) {
      status.textContent = 'Formato não aceito. Selecione JPEG, PNG, PDF ou DICOM.';
      return;
    }
    const teeth = byId('odonto-exam-teeth').value
      .split(',')
      .map(value => value.trim())
      .filter(Boolean);
    if (teeth.some(tooth => !/^\d{2}$/.test(tooth)) || new Set(teeth).size !== teeth.length) {
      status.textContent = 'Informe dentes no formato FDI, separados por vírgula.';
      return;
    }
    button.disabled = true;
    status.textContent = 'Enviando e armazenando com segurança…';
    try {
      await api(`/api/odontologia/pacientes/${encodeURIComponent(state.patient.id)}/exames`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
          'X-Exam-Date': byId('odonto-exam-date').value,
          'X-Exam-Type': byId('odonto-exam-type').value,
          'X-Specialty': byId('odonto-exam-specialty').value,
          'X-Teeth': JSON.stringify(teeth),
        },
        body: file,
      });
      byId('odonto-exam-form').reset();
      byId('odonto-exam-date').value = localToday();
      status.textContent = 'Exame enviado.';
      await loadExams();
      await loadDashboard();
    } catch (error) {
      status.textContent = `Não foi possível enviar: ${error.message}`;
    } finally {
      button.disabled = false;
    }
  }

  function selectOdontoPanel(panel) {
    const showExams = panel === 'exams';
    byId('odonto-panel-odontogram').hidden = showExams;
    byId('odonto-history-panel').hidden = showExams;
    byId('odonto-panel-exams').hidden = !showExams;
    document.querySelectorAll('[data-odonto-panel]').forEach(button => {
      const selected = button.dataset.odontoPanel === panel;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    if (showExams) loadExams();
  }

  function applyCondition() {
    if (!state.selected || state.preview) return;
    const dataset = state[state.mode];
    const tooth = state.selected.tooth;
    const face = state.selected.face;
    if (!dataset[tooth]) dataset[tooth] = {};
    const condition = byId('odonto-condition').value;
    dataset[tooth][face] = {
      condicao: condition,
      material: condition === 'restauracao' ? byId('odonto-material').value.trim() : '',
      observacao: '',
    };
    renderChart();
    refreshSelectionLabel();
  }

  function clearFace() {
    if (!state.selected || state.preview) return;
    delete state[state.mode][state.selected.tooth]?.[state.selected.face];
    if (!Object.keys(state[state.mode][state.selected.tooth] || {}).length) {
      delete state[state.mode][state.selected.tooth];
    }
    renderChart();
    refreshSelectionLabel();
  }

  async function saveOdontogram() {
    if (!state.patient || state.preview) return;
    const patientId = state.patient.id;
    const saveButton = byId('odonto-save');
    const status = byId('odonto-save-state');
    saveButton.disabled = true;
    status.textContent = 'Salvando…';
    try {
      const saved = await api(`/api/odontologia/pacientes/${encodeURIComponent(patientId)}/odontograma`, {
        method: 'PUT',
        body: JSON.stringify({
          tipo_denticao: state.dentition,
          dados_atual: state.current,
          dados_planejados: state.planned,
        }),
      });
      if (state.patient?.id !== patientId) return;
      state.version = Number(saved.version);
      state.updatedAt = saved.updated_at;
      status.textContent = `Versão ${state.version} · salva em ${formatDate(state.updatedAt)}`;
      showMessage('Odontograma salvo com sucesso.', 'success');
      await loadHistory();
    } catch (error) {
      if (state.patient?.id !== patientId) return;
      status.textContent = `Falha ao salvar: ${error.message}`;
      showMessage(`Não foi possível salvar o odontograma: ${error.message}`);
    } finally {
      if (state.patient?.id === patientId) saveButton.disabled = Boolean(state.preview);
    }
  }

  async function createPatient(event) {
    event.preventDefault();
    const button = byId('odonto-new-patient-form').querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const patient = await api('/api/odontologia/pacientes', {
        method: 'POST',
        body: JSON.stringify({
          name: byId('odonto-new-name').value.trim(),
          cpf: byId('odonto-new-cpf').value.trim(),
          phone: byId('odonto-new-phone').value.trim(),
          email: byId('odonto-new-email').value.trim(),
        }),
      });
      byId('odonto-new-patient-form').reset();
      byId('odonto-new-patient-form').hidden = true;
      byId('odonto-patient-search').value = patient.name;
      renderSearchResults([patient], patient.name);
      await openPatient(patient);
      await loadDashboard();
    } catch (error) {
      showMessage(`Não foi possível cadastrar o paciente: ${error.message}`);
    } finally {
      button.disabled = false;
    }
  }

  async function printChart() {
    const chart = byId('odonto-chart');
    if (!state.patient || !chart) {
      showMessage('Abra um prontuário antes de imprimir.');
      return;
    }
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      showMessage('Permita a abertura de janelas para imprimir o odontograma.');
      return;
    }
    try {
      await api(`/api/odontologia/pacientes/${encodeURIComponent(state.patient.id)}/odontograma/imprimir`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
    } catch (error) {
      printWindow.close();
      showMessage(`Não foi possível registrar a impressão: ${error.message}`);
      return;
    }
    const doc = printWindow.document;
    doc.open();
    doc.write('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Odontograma</title><style>body{font:14px Arial,sans-serif;color:#172554;margin:32px}h1{font-size:22px}p{color:#475569}svg{width:100%;height:auto;margin-top:24px}.tooth-label{font:600 10px Arial,sans-serif;fill:#475569;text-anchor:middle}.tooth-face{stroke:#64748b;stroke-width:1}@page{margin:18mm}</style></head><body></body></html>');
    doc.close();
    const heading = doc.createElement('h1');
    heading.textContent = 'Odontograma';
    const patient = doc.createElement('p');
    patient.textContent = `${state.patient.name} · Dentição ${state.dentition} · Versão ${state.version || 'não salva'}`;
    doc.body.append(heading, patient, chart.cloneNode(true));
    printWindow.focus();
    printWindow.print();
  }

  function init() {
    if (!byId('odonto-patient-search')) return;
    byId('odonto-patient-search').addEventListener('input', event => {
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(() => searchPatients(event.target.value), 250);
    });
    byId('odonto-new-patient-open').addEventListener('click', () => {
      byId('odonto-new-patient-form').hidden = false;
      byId('odonto-new-name').focus();
    });
    byId('odonto-new-patient-cancel').addEventListener('click', () => {
      byId('odonto-new-patient-form').reset();
      byId('odonto-new-patient-form').hidden = true;
    });
    byId('odonto-new-patient-form').addEventListener('submit', createPatient);
    byId('odonto-close-chart').addEventListener('click', () => {
      state.patientRequestId += 1;
      state.patient = null;
      state.preview = null;
      state.current = {};
      state.planned = {};
      state.selected = null;
      state.version = 0;
      state.updatedAt = null;
      state.history = [];
      clearExamObjectUrls();
      renderChart();
      refreshSelectionLabel();
      byId('odonto-patient-workspace').hidden = true;
      byId('odonto-patient-search').focus();
    });
    byId('odonto-dentition').addEventListener('change', event => {
      state.dentition = event.target.value;
      renderChart();
    });
    byId('odonto-mode-current').addEventListener('click', () => {
      state.mode = 'dados_atual';
      updateModeButtons();
      renderChart();
      refreshSelectionLabel();
    });
    byId('odonto-mode-planned').addEventListener('click', () => {
      state.mode = 'dados_planejados';
      updateModeButtons();
      renderChart();
      refreshSelectionLabel();
    });
    byId('odonto-chart').addEventListener('click', event => {
      const face = event.target.closest('[data-tooth][data-face]');
      if (!face) return;
      state.selected = { tooth: face.dataset.tooth, face: face.dataset.face };
      renderChart();
      refreshSelectionLabel();
    });
    byId('odonto-chart').addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const face = event.target.closest('[data-tooth][data-face]');
      if (!face) return;
      event.preventDefault();
      state.selected = { tooth: face.dataset.tooth, face: face.dataset.face };
      renderChart();
      refreshSelectionLabel();
    });
    byId('odonto-apply-condition').addEventListener('click', applyCondition);
    byId('odonto-clear-face').addEventListener('click', clearFace);
    byId('odonto-save').addEventListener('click', saveOdontogram);
    byId('odonto-print').addEventListener('click', printChart);
    byId('odonto-exam-form').addEventListener('submit', uploadExam);
    byId('odonto-exams-refresh').addEventListener('click', loadExams);
    document.querySelectorAll('[data-odonto-panel]').forEach(button => {
      button.addEventListener('click', () => selectOdontoPanel(button.dataset.odontoPanel));
    });
    byId('odonto-exam-date').value = localToday();
    renderSearchResults([], '');
  }

  window.loadOdontologyDashboard = loadDashboard;
  window.openOdontologyPatient = openPatient;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
