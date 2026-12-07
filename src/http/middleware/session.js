const COOKIE_NAME = 'so_session';

export function readCookie(req, name = COOKIE_NAME) {
  const header = String(req.headers.cookie || '');
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return '';
}

export function setSessionCookie(res, token) {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/`,
  );
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
}

/** Exige sessao de PIN ativa; renova o relogio de inatividade a cada requisicao. */
export function requireSession(auth) {
  return (req, res, next) => {
    const token = readCookie(req);
    if (!auth.check(token)) {
      return res.status(401).json({ error: 'Painel bloqueado. Informe o PIN.' });
    }
    req.authToken = token;
    next();
  };
}

export { COOKIE_NAME };
