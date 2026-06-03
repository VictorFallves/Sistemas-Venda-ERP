const express = require('express');
const router = express.Router();
const { getDatabase, logSystemError } = require('../database');
const { authenticateToken } = require('./auth');

router.use(authenticateToken);

// 1. Sales Report
router.get('/vendas', async (req, res) => {
  const { inicio, fim } = req.query; // date filters: YYYY-MM-DD
  try {
    const db = await getDatabase();
    let whereClause = "WHERE p.status NOT IN ('Draft', 'Cancelado')";
    const params = [];

    if (inicio) {
      whereClause += " AND date(p.data_criacao) >= date(?)";
      params.push(inicio);
    }
    if (fim) {
      whereClause += " AND date(p.data_criacao) <= date(?)";
      params.push(fim);
    }

    // Sales by seller
    const bySeller = await db.all(`
      SELECT u.username AS vendedor, COUNT(p.id) AS quantidade_vendas, SUM(p.valor_total) AS total_vendas
      FROM pedidos p
      JOIN usuarios u ON p.vendedor_id = u.id
      ${whereClause}
      GROUP BY u.id
    `, params);

    // Sales by period (grouped by day)
    const byPeriod = await db.all(`
      SELECT date(p.data_criacao) AS data, COUNT(p.id) AS total_pedidos, SUM(p.valor_total) AS total_vendas
      FROM pedidos p
      ${whereClause}
      GROUP BY date(p.data_criacao)
      ORDER BY date(p.data_criacao) ASC
    `, params);

    // Average Ticket
    const ticketResult = await db.get(`
      SELECT AVG(p.valor_total) AS ticket_medio, SUM(p.valor_total) AS total_geral, COUNT(p.id) AS total_pedidos
      FROM pedidos p
      ${whereClause}
    `, params);

    // Top selling products
    const topProducts = await db.all(`
      SELECT pr.codigo, pr.nome, SUM(pi.quantidade) AS total_vendido, SUM(pi.quantidade * pi.preco_unitario) AS receita_total
      FROM pedido_itens pi
      JOIN pedidos p ON pi.pedido_id = p.id
      JOIN produtos pr ON pi.produto_id = pr.id
      ${whereClause}
      GROUP BY pr.id
      ORDER BY total_vendido DESC
      LIMIT 10
    `, params);

    res.json({
      ticket_medio: ticketResult.ticket_medio || 0,
      total_geral: ticketResult.total_geral || 0,
      total_pedidos: ticketResult.total_pedidos || 0,
      vendas_por_vendedor: bySeller,
      vendas_por_periodo: byPeriod,
      produtos_mais_vendidos: topProducts
    });

  } catch (error) {
    await logSystemError(null, 'REPORT_VENDAS', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// 2. Inventory Report
router.get('/estoque', async (req, res) => {
  try {
    const db = await getDatabase();
    
    // Get general stock status for products
    const stockStatus = await db.all(`
      SELECT 
        p.id, 
        p.codigo, 
        p.nome, 
        p.estoque_minimo,
        p.status,
        COALESCE(SUM(CASE WHEN l.status = 'Ativo' THEN l.quantidade ELSE 0 END), 0) AS estoque_fisico,
        COALESCE((
          SELECT SUM(pi.quantidade)
          FROM pedido_itens pi
          JOIN pedidos ped ON pi.pedido_id = ped.id
          WHERE pi.produto_id = p.id AND ped.status IN ('Reservado', 'Aguardando Pagamento')
        ), 0) AS estoque_reservado
      FROM produtos p
      LEFT JOIN produto_lotes l ON l.produto_id = p.id
      GROUP BY p.id
    `);

    const formatted = stockStatus.map(s => {
      const disponivel = s.estoque_fisico - s.estoque_reservado;
      return {
        ...s,
        estoque_disponivel: disponivel >= 0 ? disponivel : 0,
        alerta_estoque_minimo: disponivel < s.estoque_minimo,
        sem_estoque: disponivel === 0
      };
    });

    const minimumStockShortages = formatted.filter(f => f.alerta_estoque_minimo && f.status === 'Ativo');
    const outOfStock = formatted.filter(f => f.sem_estoque && f.status === 'Ativo');

    res.json({
      estoque_geral: formatted,
      alertas_estoque_minimo: minimumStockShortages,
      produtos_sem_estoque: outOfStock
    });

  } catch (error) {
    await logSystemError(null, 'REPORT_ESTOQUE', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// 3. Batches/Lots Report
router.get('/lotes', async (req, res) => {
  try {
    const db = await getDatabase();
    const today = new Date();
    today.setHours(0,0,0,0);

    const lots = await db.all(`
      SELECT l.*, p.nome AS produto_nome, p.codigo AS produto_codigo
      FROM produto_lotes l
      JOIN produtos p ON l.produto_id = p.id
      ORDER BY l.data_validade ASC
    `);

    const expired = [];
    const nearExpiration = [];
    const blocked = [];

    for (const l of lots) {
      if (l.status === 'Bloqueado') {
        blocked.push(l);
      }

      const valDate = new Date(l.data_validade);
      valDate.setHours(0,0,0,0);
      const diffTime = valDate - today;
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      if (diffDays < 0 || l.status === 'Vencido') {
        expired.push({ ...l, dias_vencido: Math.abs(diffDays) });
      } else if (diffDays <= 90 && l.status === 'Ativo' && l.quantidade > 0) {
        nearExpiration.push({ ...l, dias_para_vencer: diffDays });
      }
    }

    res.json({
      lotes_vencidos: expired,
      lotes_proximos_vencimento: nearExpiration,
      lotes_bloqueados: blocked
    });

  } catch (error) {
    await logSystemError(null, 'REPORT_LOTES', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// 4. Financial Report
router.get('/financeiro', async (req, res) => {
  try {
    const db = await getDatabase();

    // Accounts receivable sums by status
    const summary = await db.all(`
      SELECT status, COUNT(id) AS quantidade, SUM(valor) AS total_valor, SUM(valor_recebido) AS total_recebido
      FROM contas_receber
      GROUP BY status
    `);

    // Inadimplência
    const delinquencyList = await db.all(`
      SELECT cr.*, c.nome AS cliente_nome, p.numero_pedido
      FROM contas_receber cr
      JOIN clientes c ON cr.cliente_id = c.id
      JOIN pedidos p ON cr.venda_id = p.id
      WHERE cr.status = 'Vencido'
    `);

    // Receipts / Cash Flow (grouped by payment method)
    const cashFlow = await db.all(`
      SELECT forma_pagamento, SUM(valor) AS total
      FROM venda_pagamentos
      GROUP BY forma_pagamento
    `);

    res.json({
      resumo_contas: summary,
      inadimplencia: delinquencyList,
      fluxo_caixa: cashFlow
    });

  } catch (error) {
    await logSystemError(null, 'REPORT_FINANCEIRO', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// 5. Cancellations Report
router.get('/cancelamentos', async (req, res) => {
  try {
    const db = await getDatabase();

    const cancelledOrders = await db.all(`
      SELECT 
        p.id, 
        p.numero_pedido, 
        p.valor_total, 
        p.data_criacao,
        c.nome AS cliente_nome,
        u.username AS vendedor_nome,
        (SELECT GROUP_CONCAT(obs.observacao, ' | ') FROM estoque_historico obs WHERE obs.produto_id IN (SELECT pi.produto_id FROM pedido_itens pi WHERE pi.pedido_id = p.id) AND obs.tipo_movimentacao = 'Liberação de Reserva' LIMIT 1) AS motivo
      FROM pedidos p
      JOIN clientes c ON p.cliente_id = c.id
      JOIN usuarios u ON p.vendedor_id = u.id
      WHERE p.status = 'Cancelado'
    `);

    const summary = await db.get(`
      SELECT COUNT(id) AS total_cancelados, SUM(valor_total) AS total_valor_perdido
      FROM pedidos
      WHERE status = 'Cancelado'
    `);

    res.json({
      total_cancelados: summary.total_cancelados || 0,
      total_valor_perdido: summary.total_valor_perdido || 0,
      pedidos_cancelados: cancelledOrders
    });

  } catch (error) {
    await logSystemError(null, 'REPORT_CANCELAMENTOS', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// 6. Returns Report
router.get('/devolucoes', async (req, res) => {
  try {
    const db = await getDatabase();

    // Summary of returns
    const summary = await db.get(`
      SELECT COUNT(id) AS total_devolvido
      FROM devolucoes
      WHERE status = 'Finalizado'
    `);

    // Most returned products
    const topReturned = await db.all(`
      SELECT p.codigo, p.nome, SUM(di.quantidade) AS quantidade_devolvida
      FROM devolucao_itens di
      JOIN devolucoes d ON di.devolucao_id = d.id
      JOIN produtos p ON di.produto_id = p.id
      WHERE d.status = 'Finalizado'
      GROUP BY p.id
      ORDER BY quantidade_devolvida DESC
      LIMIT 10
    `);

    // Returns by reason
    const byReason = await db.all(`
      SELECT motivo, COUNT(id) AS quantidade, SUM((SELECT SUM(di.quantidade) FROM devolucao_itens di WHERE di.devolucao_id = d.id)) AS itens_devolvidos
      FROM devolucoes d
      WHERE status = 'Finalizado'
      GROUP BY motivo
    `);

    res.json({
      total_devolucoes: summary.total_devolvido || 0,
      produtos_mais_devolvidos: topReturned,
      devolucoes_por_motivo: byReason
    });

  } catch (error) {
    await logSystemError(null, 'REPORT_DEVOLUCOES', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

module.exports = router;
