export function createErrorHandler() {
  return (error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Arquivo ou gravacao maior que o permitido.' });
    }
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Requisicao invalida.' });
    }
    const status = Number(error?.status) || 500;
    if (status >= 500) {
      console.error('[server]', req.method, req.path, error?.message || error);
    }
    res.status(status).json({ error: status >= 500 ? 'Erro interno do servidor.' : error.message });
  };
}
