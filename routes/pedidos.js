const express = require('express');
const router = express.Router();
const { getDatabase, logAudit, logSystemError } = require('../database');
const { authenticateToken, authorizeRoles } = require('./auth');

router.use(authenticateToken);

// GET all orders
router.get('/', async (req, res) => {
  try {
    const db = await getDatabase();
    const orders = await db.all(`
      SELECT 
        p.*, 
        c.nome AS cliente_nome, 
        u.username AS vendedor_nome 
      FROM pedidos p
      JOIN clientes c ON p.cliente_id = c.id
      JOIN usuarios u ON p.vendedor_id = u.id
      ORDER BY p.id DESC
    `);
    res.json(orders);
  } catch (error) {
    await logSystemError(null, 'PEDIDOS_LIST', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// GET single order details (with items and payments)
router.get('/:id', async (req, res) => {
  try {
    const db = await getDatabase();
    const order = await db.get(`
      SELECT 
        p.*, 
        c.nome AS cliente_nome, 
        c.cpf_cnpj AS cliente_cpf_cnpj,
        u.username AS vendedor_nome 
      FROM pedidos p
      JOIN clientes c ON p.cliente_id = c.id
      JOIN usuarios u ON p.vendedor_id = u.id
      WHERE p.id = ?
    `, [req.params.id]);

    if (!order) {
      return res.status(404).json({ message: 'Pedido não encontrado.' });
    }

    const items = await db.all(`
      SELECT 
        i.*, 
        p.nome AS produto_nome, 
        p.codigo AS produto_codigo,
        l.numero_lote
      FROM pedido_itens i
      JOIN produtos p ON i.produto_id = p.id
      JOIN produto_lotes l ON i.lote_id = l.id
      WHERE i.pedido_id = ?
    `, [req.params.id]);

    const payments = await db.all('SELECT * FROM venda_pagamentos WHERE venda_id = ?', [req.params.id]);
    const receivables = await db.all('SELECT * FROM contas_receber WHERE venda_id = ?', [req.params.id]);

    res.json({ order, items, payments, receivables });
  } catch (error) {
    await logSystemError(null, 'PEDIDOS_GET', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// POST create sales order & reserve stock (Admin or Vendas)
router.post('/', authorizeRoles('Administrador', 'Vendas'), async (req, res) => {
  const { cliente_id, items, parcelas, pagamentos } = req.body;

  if (!cliente_id || !items || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ message: 'Cliente e itens do pedido são obrigatórios.' });
  }

  try {
    const db = await getDatabase();
    
    // Generate unique order number (e.g., PED-YYYYMMDDHHMMSS)
    const numero_pedido = 'PED-' + new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);

    // Verify client is active
    const client = await db.get("SELECT id, status FROM clientes WHERE id = ?", [cliente_id]);
    if (!client) {
      return res.status(400).json({ message: 'Cliente selecionado não existe.' });
    }
    if (client.status !== 'Ativo') {
      return res.status(400).json({ message: 'Não é possível faturar para um cliente inativo.' });
    }

    // Start Transaction for critical stock operations
    await db.run('BEGIN TRANSACTION');
    try {
      let valor_total = 0;

      // 1. Validate available stock for each requested item
      for (const item of items) {
        const { produto_id, lote_id, quantidade, preco_unitario } = item;

        if (!produto_id || !lote_id || !quantidade || !preco_unitario || quantidade <= 0 || preco_unitario <= 0) {
          throw new Error('Informações de item inválidas (produto, lote, quantidade e preço unitário são obrigatórios e devem ser positivos).');
        }

        // Retrieve lot
        const lot = await db.get('SELECT * FROM produto_lotes WHERE id = ? AND produto_id = ?', [lote_id, produto_id]);
        if (!lot) {
          throw new Error(`Lote com ID ${lote_id} não pertence ao produto com ID ${produto_id} ou não existe.`);
        }

        if (lot.status !== 'Ativo') {
          throw new Error(`O lote ${lot.numero_lote} não está ativo (Status: ${lot.status}) e não pode receber novas reservas.`);
        }

        // Calculate current reservations on this lot
        const reservedResult = await db.get(`
          SELECT COALESCE(SUM(pi.quantidade), 0) AS count
          FROM pedido_itens pi
          JOIN pedidos ped ON pi.pedido_id = ped.id
          WHERE pi.lote_id = ? AND ped.status IN ('Reservado', 'Aguardando Pagamento')
        `, [lote_id]);

        const available = lot.quantidade - reservedResult.count;

        // CRITICAL RULE: Prevent negative stock
        if (quantidade > available) {
          throw new Error(`Estoque insuficiente no Lote ${lot.numero_lote}. Disponível: ${available}, Solicitado: ${quantidade}.`);
        }

        valor_total += quantidade * preco_unitario;
      }

      // 2. Insert Pedido
      // Initial status is 'Reservado' (Reservando estoque)
      const data_criacao = new Date().toLocaleString('pt-BR');
      const resultPedido = await db.run(`
        INSERT INTO pedidos (numero_pedido, cliente_id, vendedor_id, data_criacao, valor_total, status, data_reserva)
        VALUES (?, ?, ?, datetime('now', 'localtime'), ?, 'Reservado', datetime('now', 'localtime'))
      `, [numero_pedido, cliente_id, req.user.id, valor_total]);

      const pedidoId = resultPedido.lastID;

      // 3. Insert Pedido Itens & Record 'Reserva' in historical logs
      for (const item of items) {
        const { produto_id, lote_id, quantidade, preco_unitario } = item;
        
        await db.run(`
          INSERT INTO pedido_itens (pedido_id, produto_id, lote_id, quantidade, preco_unitario)
          VALUES (?, ?, ?, ?, ?)
        `, [pedidoId, produto_id, lote_id, quantidade, preco_unitario]);

        // Register Reserva movement in history
        await db.run(`
          INSERT INTO estoque_historico (produto_id, lote_id, tipo_movimentacao, quantidade, data_hora, usuario_id, observacao)
          VALUES (?, ?, 'Reserva', ?, datetime('now', 'localtime'), ?, ?)
        `, [produto_id, lote_id, quantidade, req.user.id, `Reserva automática para pedido ${numero_pedido}`]);
      }

      // 4. Create financial accounts receivable or cash payments
      if (pagamentos && Array.isArray(pagamentos) && pagamentos.length > 0) {
        // Cash payment (immediate liquidation)
        let totalPago = 0;
        for (const p of pagamentos) {
          await db.run(`
            INSERT INTO venda_pagamentos (venda_id, forma_pagamento, valor)
            VALUES (?, ?, ?)
          `, [pedidoId, p.forma_pagamento, p.valor]);
          totalPago += p.valor;
        }

        // If paid completely, perform "Baixa Definitiva" and mark as Pago
        if (Math.abs(totalPago - valor_total) < 0.01) {
          // Perform Baixa Definitiva
          for (const item of items) {
            // Deduct physical quantity from lot
            const lot = await db.get('SELECT * FROM produto_lotes WHERE id = ?', [item.lote_id]);
            const newQty = lot.quantidade - item.quantidade;
            const newStatus = newQty === 0 ? 'Esgotado' : lot.status;

            await db.run('UPDATE produto_lotes SET quantidade = ?, status = ? WHERE id = ?', [newQty, newStatus, item.lote_id]);
            
            // Record Saída movement in history
            await db.run(`
              INSERT INTO estoque_historico (produto_id, lote_id, tipo_movimentacao, quantidade, data_hora, usuario_id, observacao)
              VALUES (?, ?, 'Saída', ?, datetime('now', 'localtime'), ?, ?)
            `, [item.produto_id, item.lote_id, -item.quantidade, req.user.id, `Baixa definitiva por faturamento do pedido ${numero_pedido}`]);
          }

          // Create Paid receivable record
          await db.run(`
            INSERT INTO contas_receber (venda_id, cliente_id, parcela, vencimento, valor, valor_recebido, status)
            VALUES (?, ?, 1, date('now', 'localtime'), ?, ?, 'Pago')
          `, [pedidoId, cliente_id, valor_total, valor_total]);

          // Update order status to Pago
          await db.run("UPDATE pedidos SET status = 'Pago' WHERE id = ?", [pedidoId]);
        } else {
          throw new Error(`O total dos pagamentos (R$ ${totalPago.toFixed(2)}) difere do valor total do pedido (R$ ${valor_total.toFixed(2)}).`);
        }

      } else if (parcelas && Array.isArray(parcelas) && parcelas.length > 0) {
        // Term payment (Installments)
        let totalParcelado = 0;
        let pIndex = 1;
        for (const parc of parcelas) {
          await db.run(`
            INSERT INTO contas_receber (venda_id, cliente_id, parcela, vencimento, valor, valor_recebido, status)
            VALUES (?, ?, ?, ?, ?, 0, 'Aberto')
          `, [pedidoId, cliente_id, pIndex++, parc.vencimento, parc.valor]);
          totalParcelado += parc.valor;
        }

        if (Math.abs(totalParcelado - valor_total) < 0.01) {
          // Billed sale: Deduct physical stock immediately (Faturamento)
          for (const item of items) {
            const lot = await db.get('SELECT * FROM produto_lotes WHERE id = ?', [item.lote_id]);
            const newQty = lot.quantidade - item.quantidade;
            const newStatus = newQty === 0 ? 'Esgotado' : lot.status;

            await db.run('UPDATE produto_lotes SET quantidade = ?, status = ? WHERE id = ?', [newQty, newStatus, item.lote_id]);
            
            // Record Saída movement in history
            await db.run(`
              INSERT INTO estoque_historico (produto_id, lote_id, tipo_movimentacao, quantidade, data_hora, usuario_id, observacao)
              VALUES (?, ?, 'Saída', ?, datetime('now', 'localtime'), ?, ?)
            `, [item.produto_id, item.lote_id, -item.quantidade, req.user.id, `Baixa definitiva por faturamento a prazo do pedido ${numero_pedido}`]);
          }

          // Update order status to Faturado
          await db.run("UPDATE pedidos SET status = 'Faturado' WHERE id = ?", [pedidoId]);
        } else {
          throw new Error(`A soma das parcelas (R$ ${totalParcelado.toFixed(2)}) difere do total do pedido (R$ ${valor_total.toFixed(2)}).`);
        }
      } else {
        // Simple draft/reservation without payments yet (Aguardando Pagamento)
        // Keeps status as 'Reservado'. Stock remains reserved (not physically deducted yet)
        await db.run("UPDATE pedidos SET status = 'Aguardando Pagamento' WHERE id = ?", [pedidoId]);
      }

      // Log audit
      const finalPedido = await db.get('SELECT * FROM pedidos WHERE id = ?', [pedidoId]);
      await logAudit(db, 'pedidos', 'INSERT', pedidoId, req.user.id, null, finalPedido);

      await db.run('COMMIT');
      res.status(201).json({ message: 'Pedido registrado e estoque reservado!', pedidoId, numero_pedido });

    } catch (err) {
      await db.run('ROLLBACK');
      await logSystemError(db, 'PEDIDOS_CREATE_TX', err, req.user.id);
      return res.status(400).json({ 
        message: 'Não foi possível concluir a operação. Tente novamente.', 
        error: err.message 
      });
    }

  } catch (error) {
    await logSystemError(null, 'PEDIDOS_CREATE_FAIL', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// POST cancel order (Admin or Vendas)
router.post('/:id/cancelar', authorizeRoles('Administrador', 'Vendas'), async (req, res) => {
  const { id } = req.params;
  const { motivo } = req.body; // e.g. "Não pagamento", "Desistência do cliente"

  try {
    const db = await getDatabase();
    
    await db.run('BEGIN TRANSACTION');
    try {
      const order = await db.get('SELECT * FROM pedidos WHERE id = ?', [id]);
      if (!order) {
        throw new Error('Pedido não encontrado.');
      }

      // Rule: Vendas concluídas não podem ser canceladas
      if (['Pago', 'Faturado', 'Entregue'].includes(order.status)) {
        throw new Error(`Pedido com status '${order.status}' já foi faturado ou pago e não pode ser cancelado diretamente. Use o processo de Devolução.`);
      }

      if (order.status === 'Cancelado') {
        throw new Error('Pedido já se encontra cancelado.');
      }

      // Retrieve items
      const items = await db.all('SELECT * FROM pedido_itens WHERE pedido_id = ?', [id]);

      // Release stock:
      // Since it was only reserved (Reservado / Aguardando Pagamento), we register "Liberação de Reserva" in history.
      // We don't restore physical stock because we never deducted it (Baixa Definitiva is only done on Pago / Faturado).
      for (const item of items) {
        await db.run(`
          INSERT INTO estoque_historico (produto_id, lote_id, tipo_movimentacao, quantidade, data_hora, usuario_id, observacao)
          VALUES (?, ?, 'Liberação de Reserva', ?, datetime('now', 'localtime'), ?, ?)
        `, [item.produto_id, item.lote_id, -item.quantidade, req.user.id, `Reserva liberada por cancelamento do pedido: ${motivo || 'Motivo não informado'}`]);
      }

      // Update financial entries if any exist
      await db.run("UPDATE contas_receber SET status = 'Cancelado' WHERE venda_id = ?", [id]);

      // Update order status
      await db.run("UPDATE pedidos SET status = 'Cancelado' WHERE id = ?", [id]);

      // Audit trail log
      const updatedOrder = { ...order, status: 'Cancelado' };
      await logAudit(db, 'pedidos', 'CANCELAMENTO', id, req.user.id, order, updatedOrder);

      await db.run('COMMIT');
      res.json({ message: 'Pedido cancelado e estoque reservado liberado com sucesso!' });

    } catch (err) {
      await db.run('ROLLBACK');
      await logSystemError(db, 'PEDIDOS_CANCELAR_TX', err, req.user.id);
      return res.status(400).json({ 
        message: 'Não foi possível concluir a operação. Tente novamente.', 
        error: err.message 
      });
    }

  } catch (error) {
    await logSystemError(null, 'PEDIDOS_CANCELAR_FAIL', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

module.exports = router;
