const express = require('express');
const router = express.Router();
const { getDatabase, logSystemError } = require('../database');
const { authenticateToken, authorizeRoles } = require('./auth');

// Audit and Logs are restricted to Administrators only
router.use(authenticateToken);
router.use(authorizeRoles('Administrador'));

// GET auditoria records
router.get('/', async (req, res) => {
  const { tabela, operacao } = req.query;
  try {
    const db = await getDatabase();
    let query = `
      SELECT a.*, u.username AS usuario_nome
      FROM auditoria a
      LEFT JOIN usuarios u ON a.usuario_id = u.id
    `;
    const params = [];
    const conditions = [];

    if (tabela) {
      conditions.push('a.tabela = ?');
      params.push(tabela);
    }
    if (operacao) {
      conditions.push('a.operacao = ?');
      params.push(operacao);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }

    query += ' ORDER BY a.id DESC LIMIT 200';

    const logs = await db.all(query, params);
    res.json(logs);
  } catch (error) {
    await logSystemError(null, 'AUDIT_LOG_FETCH', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// GET system error logs
router.get('/erros', async (req, res) => {
  try {
    const db = await getDatabase();
    const errorLogs = await db.all(`
      SELECT l.*, u.username AS usuario_nome
      FROM logs_sistema l
      LEFT JOIN usuarios u ON l.usuario_id = u.id
      ORDER BY l.id DESC LIMIT 100
    `);
    res.json(errorLogs);
  } catch (error) {
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

module.exports = router;
