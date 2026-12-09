(function () {
  const API_URL = document.body.dataset.apiUrl || localStorage.getItem('brainmed-api-url') || 'http://localhost:3000';

  async function api(path, options = {}) {
    const { responseType, ...fetchOptions } = options;
    const token = localStorage.getItem('brainmed-token');
    const response = await fetch(`${API_URL}${path}`, {
      ...fetchOptions,
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    if (!response.ok) {
      const errorText = await response.text();
      let body;
      try {
        body = JSON.parse(errorText);
      } catch {
        body = { error: errorText || `Erro HTTP ${response.status}` };
      }
      const error = new Error(body.error || `Erro HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    if (response.status === 204) return null;
    if (responseType === 'blob') return response.blob();
    return response.json();
  }

  window.BrainMedAPI = { api, url: API_URL };

  async function bootstrap() {
    const token = localStorage.getItem('brainmed-token');
    if (!token) return;
    try {
      const me = await api('/api/me');
      document.getElementById('brainmed-login')?.remove();
      document.dispatchEvent(new CustomEvent('brainmed:authenticated', { detail: me }));
    } catch (error) {
      if (error.status === 401) {
        localStorage.removeItem('brainmed-token');
        document.querySelector('.brainmed-login-error').textContent =
          'Sua sessão expirou. Entre novamente para continuar.';
      } else {
        document.querySelector('.brainmed-login-error').textContent =
          `Não foi possível validar sua sessão: ${error.message}`;
      }
    }
  }

  let registeringClinic = false;
  document.getElementById('brainmed-auth-toggle').addEventListener('click', event => {
    registeringClinic = !registeringClinic;
    const form = document.getElementById('brainmed-login-form');
    const registerFields = document.getElementById('register-fields');
    const password = form.elements.password;
    registerFields.hidden = !registeringClinic;
    registerFields.querySelectorAll('input').forEach(input => {
      input.required = registeringClinic;
    });
    password.autocomplete = registeringClinic ? 'new-password' : 'current-password';
    password.minLength = registeringClinic ? 10 : 1;
    document.querySelector('.clinnor-login-subtitle').textContent = registeringClinic
      ? 'Crie um acesso privado para sua clínica.'
      : 'Entre com seus dados para acessar sua clínica.';
    form.querySelector('[type="submit"]').textContent = registeringClinic
      ? 'Criar conta e acessar'
      : 'Entrar na plataforma';
    event.currentTarget.textContent = registeringClinic
      ? 'Já tenho uma conta'
      : 'Criar conta da clínica';
    form.querySelector('.brainmed-login-error').textContent = '';
  });

  document.addEventListener('submit', async event => {
    if (!event.target.matches('#brainmed-login-form')) return;
    event.preventDefault();
    const form = new FormData(event.target);
    const submit = event.target.querySelector('[type="submit"]');
    const errorBox = event.target.querySelector('.brainmed-login-error');
    const email = String(form.get('email') || '').trim();
    const password = String(form.get('password') || '');
    if (registeringClinic &&
        (!String(form.get('clinic_name') || '').trim() ||
         !String(form.get('name') || '').trim() ||
         password.length < 10 || new TextEncoder().encode(password).length > 72)) {
      errorBox.textContent = 'Preencha clínica, responsável e e-mail; a senha deve ter de 10 a 72 bytes.';
      return;
    }
    submit.disabled = true;
    errorBox.textContent = '';
    try {
      const result = await api(registeringClinic ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(registeringClinic
          ? {
            clinic_name: String(form.get('clinic_name')),
            name: String(form.get('name')),
            email,
            password,
          }
          : { email, password }),
      });
      localStorage.setItem('brainmed-token', result.token);
      document.getElementById('brainmed-login').remove();
      document.dispatchEvent(new CustomEvent('brainmed:authenticated', { detail: result.user }));
    } catch (error) {
      errorBox.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  bootstrap();
})();
