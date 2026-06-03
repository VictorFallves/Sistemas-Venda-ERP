const express = require('express');
const router = express.Router();
const { getDatabase, logAudit, logSystemError } = require('../database');
const { authenticateToken, authorizeRoles } = require('./auth');

router.use(authenticateToken);

// GET all stock history logs (optionally filter by product or lot)
router.get('/historico', async (req, res) => {
  const { produto_id, lote_id, tipo } = req.query;
  try {
    const db = await getDatabase();
    let query = `
      SELECT 
        h.*, 
        p.nome AS produto_nome, 
        p.codigo AS produto_codigo,
        l.numero_lote,
        u.username AS usuario_nome
      FROM estoque_historico h
      JOIN produtos p ON h.produto_id = p.id
      LEFT JOIN produto_lotes l ON h.lote_id = l.id
      JOIN usuarios u ON h.usuario_id = u.id
    `;
    const params = [];
    const conditions = [];

    if (produto_id) {
      conditions.push('h.produto_id = ?');
      params.push(produto_id);
    }
    if (lote_id) {
      conditions.push('h.lote_id = ?');
      params.push(lote_id);
    }
    if (tipo) {
      conditions.push('h.tipo_movimentacao = ?');
      params.push(tipo);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }

    query += ' ORDER BY h.id DESC';

    const history = await db.all(query, params);
    res.json(history);
  } catch (error) {
    await logSystemError(null, 'MOVIMENTACOES_HIST', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// POST create stock adjustment (Admin or Estoque only)
router.post('/ajuste', authorizeRoles('Administrador', 'Estoque'), async (req, res) => {
  const { lote_id, tipo_movimentacao, quantidade, observacao } = req.body;

  if (!lote_id || !tipo_movimentacao || quantidade === undefined) {
    return res.status(400).json({ message: 'Lote, Tipo Movimentação e Quantidade são obrigatórios.' });
  }

  if (!['Entrada', 'Saída', 'Ajuste', 'Perda', 'Produto Vencido'].includes(tipo_movimentacao)) {
    return res.status(400).json({ message: 'Tipo de movimentação inválido para ajuste manual.' });
  }

  if (quantidade <= 0) {
    return res.status(400).json({ message: 'A quantidade de ajuste deve ser maior que zero.' });
  }

  try {
    const db = await getDatabase();
    
    // Perform this in transaction to avoid inconsistencies
    await db.run('BEGIN TRANSACTION');
    try {
      const lot = await db.get('SELECT * FROM produto_lotes WHERE id = ?', [lote_id]);
      if (!lot) {
        throw new Error('Lote não encontrado.');
      }

      // Check current reservations
      const reserved = await db.get(`
        SELECT COALESCE(SUM(pi.quantidade), 0) AS count
        FROM pedido_itens pi
        JOIN pedidos ped ON pi.pedido_id = ped.id
        WHERE pi.lote_id = ? AND ped.status IN ('Reservado', 'Aguardando Pagamento')
      `, [lote_id]);

      const available = lot.quantidade - reserved.count;

      let newQuantity = lot.quantidade;
      let qtyDelta = quantidade;

      if (['Saída', 'Perda', 'Produto Vencido'].includes(tipo_movimentacao)) {
        // Enforce no negative stock check
        if (quantidade > available) {
          throw new Error(`Estoque insuficiente. Disponível no lote: ${available}. Tentou retirar: ${quantidade}.`);
        }
        newQuantity = lot.quantidade - quantidade;
        qtyDelta = -quantidade; // negative delta for history
      } else if (tipo_movimentacao === 'Entrada') {
        newQuantity = lot.quantidade + quantidade;
        qtyDelta = quantidade;
      } else if (tipo_movimentacao === 'Ajuste') {
        // If it is adjustment, we must specify if it adds or subtracts.
        // Let's assume quantity is absolute or relative. Here we treat quantity as relative addition.
        // To subtract, pass a type Saída. To add, pass Entrada.
        // If they specify Ajuste, let's treat quantity as positive addition.
        newQuantity = lot.quantidade + quantidade;
        qtyDelta = quantidade;
      }

      let status = lot.status;
      if (newQuantity === 0) {
        status = 'Esgotado';
      } else if (status === 'Esgotado' && newQuantity > 0) {
        status = 'Ativo';
      }

      if (tipo_movimentacao === 'Produto Vencido') {
        status = 'Bloqueado'; // Blocked due to expiration
      }

      // Update lot
      await db.run(`
        UPDATE produto_lotes
        SET quantidade = ?, status = ?
        WHERE id = ?
      `, [newQuantity, status, lote_id]);

      // Record history
      await db.run(`
        INSERT INTO estoque_historico (produto_id, lote_id, tipo_movimentacao, quantidade, data_hora, usuario_id, observacao)
        VALUES (?, ?, ?, ?, datetime('now', 'localtime'), ?, ?)
      `, [lot.produto_id, lote_id, tipo_movimentacao, qtyDelta, req.user.id, observacao || 'Ajuste manual de estoque']);

      // Audit trail log
      const updatedLot = { ...lot, quantidade: newQuantity, status };
      await logAudit(db, 'produto_lotes', 'UPDATE', lote_id, req.user.id, lot, updatedLot);

      await db.run('COMMIT');
      res.json({ message: 'Estoque ajustado com sucesso!', lot: updatedLot });

    } catch (err) {
      await db.run('ROLLBACK');
      // Save system log
      await logSystemError(db, 'MOVIMENTACOES_AJUSTE_TX', err, req.user.id);
      return res.status(400).json({ 
        message: 'Não foi possível concluir a operação. Tente novamente.', 
        error: err.message 
      });
    }

  } catch (error) {
    await logSystemError(null, 'MOVIMENTACOES_AJUSTE_FAIL', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

module.exports = router;
