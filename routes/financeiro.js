const express = require('express');
const router = express.Router();
const { getDatabase, logAudit, logSystemError } = require('../database');
const { authenticateToken, authorizeRoles } = require('./auth');

router.use(authenticateToken);

// GET accounts receivable (with optional filters)
router.get('/receber', async (req, res) => {
  const { status, cliente_id } = req.query;
  try {
    const db = await getDatabase();
    
    // Auto-update delinquency first so reports and lists are fresh
    await updateDelinquency(db);

    let query = `
      SELECT 
        cr.*, 
        c.nome AS cliente_nome, 
        c.cpf_cnpj AS cliente_cpf_cnpj,
        p.numero_pedido
      FROM contas_receber cr
      JOIN clientes c ON cr.cliente_id = c.id
      JOIN pedidos p ON cr.venda_id = p.id
    `;
    const params = [];
    const conditions = [];

    if (status) {
      conditions.push('cr.status = ?');
      params.push(status);
    }
    if (cliente_id) {
      conditions.push('cr.cliente_id = ?');
      params.push(cliente_id);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }

    query += ' ORDER BY cr.vencimento ASC';

    const receivables = await db.all(query, params);
    res.json(receivables);
  } catch (error) {
    await logSystemError(null, 'FINANCEIRO_LIST', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// POST mark installment as paid/partial (Financeiro or Admin)
router.post('/receber/:id/baixar', authorizeRoles('Administrador', 'Financeiro'), async (req, res) => {
  const { id } = req.params;
  const { valor_receber, forma_pagamento } = req.body; // forma_pagamento needed to record in venda_pagamentos

  if (!valor_receber || valor_receber <= 0 || !forma_pagamento) {
    return res.status(400).json({ message: 'Valor a receber (positivo) e Forma de Pagamento são obrigatórios.' });
  }

  try {
    const db = await getDatabase();

    await db.run('BEGIN TRANSACTION');
    try {
      const receivable = await db.get('SELECT * FROM contas_receber WHERE id = ?', [id]);
      if (!receivable) {
        throw new Error('Parcela a receber não encontrada.');
      }

      if (['Pago', 'Cancelado'].includes(receivable.status)) {
        throw new Error(`Esta parcela já se encontra com status '${receivable.status}'.`);
      }

      const restante = receivable.valor - receivable.valor_recebido;
      if (valor_receber > restante + 0.01) {
        throw new Error(`Valor informado (R$ ${valor_receber.toFixed(2)}) é maior que o saldo restante da parcela (R$ ${restante.toFixed(2)}).`);
      }

      const novoRecebido = receivable.valor_recebido + valor_receber;
      let novoStatus = 'Parcial';

      if (Math.abs(novoRecebido - receivable.valor) < 0.01) {
        novoStatus = 'Pago';
      }

      // Update receivable
      await db.run(`
        UPDATE contas_receber
        SET valor_recebido = ?, status = ?
        WHERE id = ?
      `, [novoRecebido, novoStatus, id]);

      // Record this payment under venda_pagamentos
      await db.run(`
        INSERT INTO venda_pagamentos (venda_id, forma_pagamento, valor)
        VALUES (?, ?, ?)
      `, [receivable.venda_id, forma_pagamento, valor_receber]);

      // Log audit
      const updatedReceivable = { ...receivable, valor_recebido: novoRecebido, status: novoStatus };
      await logAudit(db, 'contas_receber', 'RECEBIMENTO', id, req.user.id, receivable, updatedReceivable);

      // Check if all receivables for this sale are fully paid
      const allReceivables = await db.all('SELECT status FROM contas_receber WHERE venda_id = ?', [receivable.venda_id]);
      const allPaid = allReceivables.every(r => r.status === 'Pago');

      if (allPaid) {
        // Update order status to Pago
        await db.run("UPDATE pedidos SET status = 'Pago' WHERE id = ?", [receivable.venda_id]);
      } else {
        // If there is any Vencido installment, order is Inadimplente, else Aguardando Pagamento
        const hasVencido = allReceivables.some(r => r.status === 'Vencido');
        const orderStatus = hasVencido ? 'Inadimplente' : 'Aguardando Pagamento';
        await db.run("UPDATE pedidos SET status = ? WHERE id = ?", [orderStatus, receivable.venda_id]);
      }

      await db.run('COMMIT');
      res.json({ message: 'Baixa efetuada com sucesso!', receivable: updatedReceivable });

    } catch (err) {
      await db.run('ROLLBACK');
      await logSystemError(db, 'FINANCEIRO_BAIXAR_TX', err, req.user.id);
      return res.status(400).json({ 
        message: 'Não foi possível concluir a operação. Tente novamente.', 
        error: err.message 
      });
    }

  } catch (error) {
    await logSystemError(null, 'FINANCEIRO_BAIXAR_FAIL', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// POST manually trigger delinquency check (Admin or Financeiro)
router.post('/verificar-inadimplencia', authorizeRoles('Administrador', 'Financeiro'), async (req, res) => {
  try {
    const db = await getDatabase();
    const result = await updateDelinquency(db);
    res.json({
      message: 'Verificação de inadimplência concluída.',
      parcelasVencidas: result.overdueCount,
      pedidosInadimplentes: result.orderCount
    });
  } catch (error) {
    await logSystemError(null, 'FINANCEIRO_CHECK_INADIMPLENCIA', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// Helper function to update delinquency in database
async function updateDelinquency(db) {
  // Mark receivables as Vencido
  const run1 = await db.run(`
    UPDATE contas_receber
    SET status = 'Vencido'
    WHERE status IN ('Aberto', 'Parcial')
      AND vencimento < date('now', 'localtime')
  `);

  // Update order status to Inadimplente for sales that have at least one Vencido installment
  // and are currently in Faturado, Reservado, or Aguardando Pagamento state.
  const run2 = await db.run(`
    UPDATE pedidos
    SET status = 'Inadimplente'
    WHERE status IN ('Faturado', 'Reservado', 'Aguardando Pagamento')
      AND id IN (
        SELECT DISTINCT venda_id 
        FROM contas_receber 
        WHERE status = 'Vencido'
      )
  `);

  return {
    overdueCount: run1.changes,
    orderCount: run2.changes
  };
}

module.exports = router;
