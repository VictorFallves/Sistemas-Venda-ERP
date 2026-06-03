const express = require('express');
const router = express.Router();
const { getDatabase, logAudit, logSystemError } = require('../database');
const { authenticateToken, authorizeRoles } = require('./auth');

router.use(authenticateToken);

// GET all returns
router.get('/', async (req, res) => {
  try {
    const db = await getDatabase();
    const list = await db.all(`
      SELECT 
        d.*, 
        p.numero_pedido, 
        c.nome AS cliente_nome,
        u.username AS analista_nome
      FROM devolucoes d
      JOIN pedidos p ON d.venda_id = p.id
      JOIN clientes c ON p.cliente_id = c.id
      LEFT JOIN usuarios u ON d.analisado_por = u.id
      ORDER BY d.id DESC
    `);
    res.json(list);
  } catch (error) {
    await logSystemError(null, 'DEVOLUCOES_LIST', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// GET single return details
router.get('/:id', async (req, res) => {
  try {
    const db = await getDatabase();
    const dev = await db.get(`
      SELECT 
        d.*, 
        p.numero_pedido,
        p.valor_total AS pedido_valor_total,
        c.nome AS cliente_nome
      FROM devolucoes d
      JOIN pedidos p ON d.venda_id = p.id
      JOIN clientes c ON p.cliente_id = c.id
      WHERE d.id = ?
    `, [req.params.id]);

    if (!dev) {
      return res.status(404).json({ message: 'Devolução não encontrada.' });
    }

    const items = await db.all(`
      SELECT 
        di.*, 
        p.nome AS produto_nome, 
        p.codigo AS produto_codigo,
        l.numero_lote
      FROM devolucao_itens di
      JOIN produtos p ON di.produto_id = p.id
      JOIN produto_lotes l ON di.lote_id = l.id
      WHERE di.devolucao_id = ?
    `, [req.params.id]);

    res.json({ dev, items });
  } catch (error) {
    await logSystemError(null, 'DEVOLUCOES_GET', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// POST solicit return (Admin or Vendas)
router.post('/', authorizeRoles('Administrador', 'Vendas'), async (req, res) => {
  const { venda_id, motivo, items } = req.body;

  if (!venda_id || !motivo || !items || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ message: 'Pedido (venda_id), motivo e itens a devolver são obrigatórios.' });
  }

  if (!['Produto vencido', 'Produto danificado', 'Erro de separação', 'Troca comercial', 'Defeito', 'Divergência de pedido'].includes(motivo)) {
    return res.status(400).json({ message: 'Motivo de devolução inválido.' });
  }

  try {
    const db = await getDatabase();

    // Verify order is concluded (Pago, Faturado, Entregue)
    const order = await db.get('SELECT id, status FROM pedidos WHERE id = ?', [venda_id]);
    if (!order) {
      return res.status(400).json({ message: 'Pedido de venda não encontrado.' });
    }
    if (!['Pago', 'Faturado', 'Entregue'].includes(order.status)) {
      return res.status(400).json({ message: 'Somente pedidos concluídos (Faturados ou Pagos) podem ter devoluções.' });
    }

    await db.run('BEGIN TRANSACTION');
    try {
      // 1. Create Return Request
      const resultDev = await db.run(`
        INSERT INTO devolucoes (venda_id, status, motivo, data_solicitacao)
        VALUES (?, 'Solicitado', ?, datetime('now', 'localtime'))
      `, [venda_id, motivo]);

      const devolucaoId = resultDev.lastID;

      // 2. Insert items
      for (const item of items) {
        const { produto_id, lote_id, quantidade } = item;

        if (!produto_id || !lote_id || !quantidade || quantidade <= 0) {
          throw new Error('Informações de item de devolução inválidas.');
        }

        // Verify the item was indeed part of the original sale
        const origItem = await db.get(`
          SELECT quantidade 
          FROM pedido_itens 
          WHERE pedido_id = ? AND produto_id = ? AND lote_id = ?
        `, [venda_id, produto_id, lote_id]);

        if (!origItem) {
          throw new Error(`O produto/lote informado não faz parte do pedido original.`);
        }

        if (quantidade > origItem.quantidade) {
          throw new Error(`Quantidade a devolver (${quantidade}) excede a quantidade vendida no pedido (${origItem.quantidade}).`);
        }

        await db.run(`
          INSERT INTO devolucao_itens (devolucao_id, produto_id, lote_id, quantidade)
          VALUES (?, ?, ?, ?)
        `, [devolucaoId, produto_id, lote_id, quantidade]);
      }

      await db.run('COMMIT');
      res.status(201).json({ message: 'Solicitação de devolução criada com sucesso. Aguardando análise.', devolucaoId });

    } catch (err) {
      await db.run('ROLLBACK');
      await logSystemError(db, 'DEVOLUCOES_SOLICITAR_TX', err, req.user.id);
      return res.status(400).json({ 
        message: 'Não foi possível concluir a operação. Tente novamente.', 
        error: err.message 
      });
    }

  } catch (error) {
    await logSystemError(null, 'DEVOLUCOES_SOLICITAR_FAIL', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// POST analyze and approve/reject return (Admin or Estoque for inventory inspection, or Financeiro)
// In this case, we authorize 'Administrador' and 'Estoque' for inventory approval.
router.post('/:id/analisar', authorizeRoles('Administrador', 'Estoque'), async (req, res) => {
  const { id } = req.params;
  const { status, observacao } = req.body; // status: 'Aprovado' ou 'Cancelado' (Recusado)

  if (!['Aprovado', 'Cancelado'].includes(status)) {
    return res.status(400).json({ message: 'Status de análise deve ser Aprovado ou Cancelado.' });
  }

  try {
    const db = await getDatabase();
    
    await db.run('BEGIN TRANSACTION');
    try {
      const dev = await db.get('SELECT * FROM devolucoes WHERE id = ?', [id]);
      if (!dev) {
        throw new Error('Devolução não encontrada.');
      }

      if (dev.status !== 'Solicitado') {
        throw new Error(`Esta devolução já se encontra sob o status '${dev.status}'.`);
      }

      const items = await db.all('SELECT * FROM devolucao_itens WHERE devolucao_id = ?', [id]);

      if (status === 'Aprovado') {
        // Process approved return: Return stock to inventory or block it if expired
        for (const item of items) {
          const lot = await db.get('SELECT * FROM produto_lotes WHERE id = ?', [item.lote_id]);
          if (!lot) {
            throw new Error(`Lote ${item.lote_id} não encontrado para o produto.`);
          }

          let newQty = lot.quantidade;
          let lotStatus = lot.status;
          let tipoMov = 'Devolução';
          let obsMov = `Retorno ao estoque por devolução #${id}`;

          if (dev.motivo === 'Produto vencido') {
            // Expired product returns
            // Registrar lote, registrar quantidade, retirar do estoque disponível
            // Status do lote: Bloqueado
            lotStatus = 'Bloqueado';
            tipoMov = 'Produto Vencido';
            newQty = lot.quantidade + item.quantidade; // Physical stock increases, but status Bloqueado makes it unavailable
            obsMov = `Devolução de produto vencido #${id}. Lote bloqueado.`;
          } else if (dev.motivo === 'Produto danificado' || dev.motivo === 'Defeito') {
            // Damaged/defective product - do not return to active sale. Place in Bloqueado lot
            lotStatus = 'Bloqueado';
            tipoMov = 'Perda';
            newQty = lot.quantidade + item.quantidade;
            obsMov = `Devolução de produto danificado #${id}. Lote bloqueado.`;
          } else {
            // Commercial return, separation error, etc. Return to saleable stock
            newQty = lot.quantidade + item.quantidade;
            if (lotStatus === 'Esgotado') {
              lotStatus = 'Ativo';
            }
          }

          // Update Lot quantity and status
          await db.run(`
            UPDATE produto_lotes 
            SET quantidade = ?, status = ? 
            WHERE id = ?
          `, [newQty, lotStatus, item.lote_id]);

          // Record stock movement
          await db.run(`
            INSERT INTO estoque_historico (produto_id, lote_id, tipo_movimentacao, quantidade, data_hora, usuario_id, observacao)
            VALUES (?, ?, ?, ?, datetime('now', 'localtime'), ?, ?)
          `, [item.produto_id, item.lote_id, tipoMov, item.quantidade, req.user.id, obsMov]);
        }

        // Update financial accounts receivable for this sale?
        // In case of approval, the finance department will handle credits manually.
        // The spec does not request auto-refunding/cancelling the accounts receivable,
        // but says: "Não cancelar vendas concluídas. Devoluções devem possuir processo próprio."
        
        await db.run(`
          UPDATE devolucoes 
          SET status = 'Finalizado', data_analise = datetime('now', 'localtime'), analisado_por = ?
          WHERE id = ?
        `, [req.user.id, id]);

      } else {
        // Refused return
        await db.run(`
          UPDATE devolucoes 
          SET status = 'Cancelado', data_analise = datetime('now', 'localtime'), analisado_por = ?
          WHERE id = ?
        `, [req.user.id, id]);
      }

      // Log Audit
      const updatedDev = await db.get('SELECT * FROM devolucoes WHERE id = ?', [id]);
      await logAudit(db, 'devolucoes', 'DEVOLUÇÃO', id, req.user.id, dev, updatedDev);

      await db.run('COMMIT');
      res.json({ message: `Devolução finalizada com status: ${status === 'Aprovado' ? 'Finalizada (Aprovada)' : 'Cancelada (Recusada)'}.` });

    } catch (err) {
      await db.run('ROLLBACK');
      await logSystemError(db, 'DEVOLUCOES_ANALISAR_TX', err, req.user.id);
      return res.status(400).json({ 
        message: 'Não foi possível concluir a operação. Tente novamente.', 
        error: err.message 
      });
    }

  } catch (error) {
    await logSystemError(null, 'DEVOLUCOES_ANALISAR_FAIL', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

module.exports = router;
