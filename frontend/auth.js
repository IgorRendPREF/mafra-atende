const Auth = (() => {
  const TOKEN_KEY = 'mafra_jwt';

  function saveToken(token) {
    sessionStorage.setItem(TOKEN_KEY, token);
  }

  function getToken() {
    return sessionStorage.getItem(TOKEN_KEY);
  }

  function clearToken() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem('mafra_user');
    localStorage.removeItem('user');
  }

  async function requireSession(requiredRole) {
    const token = getToken();
    if (!token) {
      window.location.href = 'index.html';
      return null;
    }

    const res = await fetch('/api/me', {
      headers: { 'Authorization': `Bearer ${token}` }
    }).catch(() => null);

    if (!res || !res.ok) {
      clearToken();
      window.location.href = 'index.html';
      return null;
    }

    const user = await res.json();

    if (requiredRole && user.funcao !== requiredRole) {
      window.location.href = 'dashboard.html';
      return null;
    }

    return user;
  }

  function apiFetch(url, options = {}) {
    const token = getToken();
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return fetch(url, Object.assign({}, options, { headers }));
  }

  function logout() {
    clearToken();
    window.location.href = 'index.html';
  }

  return { saveToken, getToken, clearToken, requireSession, apiFetch, logout };
})();
