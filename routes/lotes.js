const express = require('express');
const router = express.Router();
const { getDatabase, logAudit, logSystemError } = require('../database');
const { authenticateToken, authorizeRoles } = require('./auth');

router.use(authenticateToken);

// GET all lots (optionally filter by product_id)
router.get('/', async (req, res) => {
  const { produto_id } = req.query;
  try {
    const db = await getDatabase();
    let query = `
      SELECT 
        l.*, 
        p.nome AS produto_nome, 
        p.codigo AS produto_codigo,
        COALESCE((
          SELECT SUM(pi.quantidade)
          FROM pedido_itens pi
          JOIN pedidos ped ON pi.pedido_id = ped.id
          WHERE pi.lote_id = l.id AND ped.status IN ('Reservado', 'Aguardando Pagamento')
        ), 0) AS reservado
      FROM produto_lotes l
      JOIN produtos p ON l.produto_id = p.id
    `;
    const params = [];
    if (produto_id) {
      query += ' WHERE l.produto_id = ?';
      params.push(produto_id);
    }
    query += ' ORDER BY l.data_validade ASC';

    const lots = await db.all(query, params);

    // Calculate days to expiration and expiration alerts dynamically
    const today = new Date();
    today.setHours(0,0,0,0);

    const formatted = lots.map(l => {
      const valDate = new Date(l.data_validade);
      valDate.setHours(0,0,0,0);
      
      const diffTime = valDate - today;
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      
      let alertMsg = null;
      let alertLevel = null; // 'warning', 'danger', 'info'

      if (diffDays < 0) {
        alertMsg = 'Vencido';
        alertLevel = 'danger';
      } else if (diffDays <= 7) {
        alertMsg = `Vence em ${diffDays} dias (Alerta: 7 dias)`;
        alertLevel = 'danger';
      } else if (diffDays <= 30) {
        alertMsg = `Vence em ${diffDays} dias (Alerta: 30 dias)`;
        alertLevel = 'warning';
      } else if (diffDays <= 60) {
        alertMsg = `Vence em ${diffDays} dias (Alerta: 60 dias)`;
        alertLevel = 'warning';
      } else if (diffDays <= 90) {
        alertMsg = `Vence em ${diffDays} dias (Alerta: 90 dias)`;
        alertLevel = 'info';
      }

      return {
        ...l,
        quantidade_disponivel: Math.max(0, l.quantidade - l.reservado),
        dias_para_vencer: diffDays,
        alerta_vencimento: alertMsg,
        alerta_nivel: alertLevel
      };
    });

    res.json(formatted);
  } catch (error) {
    await logSystemError(null, 'LOTES_LIST', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// GET alerts summary (expiring soon or expired)
router.get('/alertas', async (req, res) => {
  try {
    const db = await getDatabase();
    const query = `
      SELECT l.*, p.nome AS produto_nome, p.codigo AS produto_codigo
      FROM produto_lotes l
      JOIN produtos p ON l.produto_id = p.id
      WHERE l.status != 'Esgotado' AND l.quantidade > 0
    `;
    const lots = await db.all(query);
    const today = new Date();
    today.setHours(0,0,0,0);

    const alerts = [];

    for (const l of lots) {
      const valDate = new Date(l.data_validade);
      valDate.setHours(0,0,0,0);
      const diffTime = valDate - today;
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      if (diffDays < 0 || diffDays <= 90) {
        let alertMsg = '';
        let level = '';
        if (diffDays < 0) {
          alertMsg = 'Lote vencido!';
          level = 'critical';
        } else if (diffDays <= 7) {
          alertMsg = `Vence em ${diffDays} dias (Alerta: 7 dias)`;
          level = 'critical';
        } else if (diffDays <= 30) {
          alertMsg = `Vence em ${diffDays} dias (Alerta: 30 dias)`;
          level = 'high';
        } else if (diffDays <= 60) {
          alertMsg = `Vence em ${diffDays} dias (Alerta: 60 dias)`;
          level = 'medium';
        } else if (diffDays <= 90) {
          alertMsg = `Vence em ${diffDays} dias (Alerta: 90 dias)`;
          level = 'low';
        }

        alerts.push({
          id: l.id,
          produto_id: l.produto_id,
          produto_nome: l.produto_nome,
          produto_codigo: l.produto_codigo,
          numero_lote: l.numero_lote,
          data_validade: l.data_validade,
          quantidade: l.quantidade,
          status: l.status,
          dias_para_vencer: diffDays,
          alerta: alertMsg,
          nivel: level
        });
      }
    }

    res.json(alerts);
  } catch (error) {
    await logSystemError(null, 'LOTES_ALERTS', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// POST create lot (Admin or Estoque only)
router.post('/', authorizeRoles('Administrador', 'Estoque'), async (req, res) => {
  const { produto_id, numero_lote, data_fabricacao, data_validade, quantidade } = req.body;

  if (!produto_id || !numero_lote || !data_validade || quantidade === undefined) {
    return res.status(400).json({ message: 'Produto, Número Lote, Data Validade e Quantidade são obrigatórios.' });
  }

  try {
    const db = await getDatabase();
    
    // Validate product exists
    const product = await db.get('SELECT id FROM produtos WHERE id = ?', [produto_id]);
    if (!product) {
      return res.status(400).json({ message: 'Produto selecionado não existe.' });
    }

    // Set initial status based on date
    const today = new Date();
    today.setHours(0,0,0,0);
    const valDate = new Date(data_validade);
    valDate.setHours(0,0,0,0);
    
    let status = 'Ativo';
    if (valDate < today) {
      status = 'Vencido';
    } else if (quantidade === 0) {
      status = 'Esgotado';
    }

    const result = await db.run(`
      INSERT INTO produto_lotes (produto_id, numero_lote, data_fabricacao, data_validade, quantidade, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [produto_id, numero_lote, data_fabricacao || null, data_validade, quantidade, status]);

    const newLot = {
      id: result.lastID,
      produto_id, numero_lote, data_fabricacao, data_validade, quantidade, status
    };

    // Log in audit
    await logAudit(db, 'produto_lotes', 'INSERT', result.lastID, req.user.id, null, newLot);

    // Record stock movement history
    await db.run(`
      INSERT INTO estoque_historico (produto_id, lote_id, tipo_movimentacao, quantidade, data_hora, usuario_id, observacao)
      VALUES (?, ?, 'Entrada', ?, datetime('now', 'localtime'), ?, ?)
    `, [produto_id, result.lastID, quantidade, req.user.id, `Entrada de lote novo: ${numero_lote}`]);

    res.status(201).json({ message: 'Lote cadastrado com sucesso!', lot: newLot });
  } catch (error) {
    await logSystemError(null, 'LOTES_CREATE', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// PUT update lot (Admin or Estoque only)
router.put('/:id', authorizeRoles('Administrador', 'Estoque'), async (req, res) => {
  const { id } = req.params;
  const { numero_lote, data_fabricacao, data_validade, quantidade, status } = req.body;

  try {
    const db = await getDatabase();
    const oldLot = await db.get('SELECT * FROM produto_lotes WHERE id = ?', [id]);
    if (!oldLot) {
      return res.status(404).json({ message: 'Lote não encontrado.' });
    }

    let finalStatus = status || oldLot.status;
    if (quantidade !== undefined) {
      if (quantidade === 0) {
        finalStatus = 'Esgotado';
      } else if (finalStatus === 'Esgotado' && quantidade > 0) {
        finalStatus = 'Ativo';
      }
    }

    // Auto-vencido check
    if (data_validade) {
      const today = new Date();
      today.setHours(0,0,0,0);
      const valDate = new Date(data_validade);
      valDate.setHours(0,0,0,0);
      if (valDate < today) {
        finalStatus = 'Vencido';
      }
    }

    await db.run(`
      UPDATE produto_lotes
      SET numero_lote = ?, data_fabricacao = ?, data_validade = ?, quantidade = ?, status = ?
      WHERE id = ?
    `, [
      numero_lote || oldLot.numero_lote,
      data_fabricacao !== undefined ? data_fabricacao : oldLot.data_fabricacao,
      data_validade || oldLot.data_validade,
      quantidade !== undefined ? quantidade : oldLot.quantidade,
      finalStatus,
      id
    ]);

    const newLot = {
      id: parseInt(id),
      produto_id: oldLot.produto_id,
      numero_lote: numero_lote || oldLot.numero_lote,
      data_fabricacao: data_fabricacao !== undefined ? data_fabricacao : oldLot.data_fabricacao,
      data_validade: data_validade || oldLot.data_validade,
      quantidade: quantidade !== undefined ? quantidade : oldLot.quantidade,
      status: finalStatus
    };

    await logAudit(db, 'produto_lotes', 'UPDATE', id, req.user.id, oldLot, newLot);

    // If quantity changed, register adjustment movement
    if (quantidade !== undefined && quantidade !== oldLot.quantidade) {
      const diff = quantidade - oldLot.quantidade;
      await db.run(`
        INSERT INTO estoque_historico (produto_id, lote_id, tipo_movimentacao, quantidade, data_hora, usuario_id, observacao)
        VALUES (?, ?, 'Ajuste', ?, datetime('now', 'localtime'), ?, ?)
      `, [oldLot.produto_id, id, diff, req.user.id, `Ajuste manual de estoque de ${oldLot.quantidade} para ${quantidade}`]);
    }

    res.json({ message: 'Lote atualizado com sucesso!', lot: newLot });
  } catch (error) {
    await logSystemError(null, 'LOTES_UPDATE', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

module.exports = router;
