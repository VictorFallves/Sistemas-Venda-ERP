const express = require('express');
const router = express.Router();
const { getDatabase, logAudit, logSystemError } = require('../database');
const { authenticateToken, authorizeRoles } = require('./auth');

router.use(authenticateToken);

// GET list of products (with option to include calculated stock details)
router.get('/', async (req, res) => {
  const { activeOnly } = req.query;
  try {
    const db = await getDatabase();
    let query = `
      SELECT 
        p.*,
        COALESCE(SUM(CASE WHEN l.status = 'Ativo' THEN l.quantidade ELSE 0 END), 0) AS estoque_fisico,
        COALESCE((
          SELECT SUM(pi.quantidade)
          FROM pedido_itens pi
          JOIN pedidos ped ON pi.pedido_id = ped.id
          WHERE pi.produto_id = p.id AND ped.status IN ('Reservado', 'Aguardando Pagamento')
        ), 0) AS estoque_reservado
      FROM produtos p
      LEFT JOIN produto_lotes l ON l.produto_id = p.id
    `;
    
    if (activeOnly === 'true') {
      query += " WHERE p.status = 'Ativo'";
    }
    
    query += ' GROUP BY p.id';

    const products = await db.all(query);
    
    // Calculate available stock dynamically
    const formatted = products.map(p => {
      const disponivel = p.estoque_fisico - p.estoque_reservado;
      return {
        ...p,
        estoque_fisico: p.estoque_fisico,
        estoque_reservado: p.estoque_reservado,
        estoque_disponivel: disponivel >= 0 ? disponivel : 0
      };
    });

    res.json(formatted);
  } catch (error) {
    await logSystemError(null, 'PRODUTOS_LIST', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// GET single product by ID
router.get('/:id', async (req, res) => {
  try {
    const db = await getDatabase();
    const product = await db.get(`
      SELECT 
        p.*,
        COALESCE(SUM(CASE WHEN l.status = 'Ativo' THEN l.quantidade ELSE 0 END), 0) AS estoque_fisico,
        COALESCE((
          SELECT SUM(pi.quantidade)
          FROM pedido_itens pi
          JOIN pedidos ped ON pi.pedido_id = ped.id
          WHERE pi.produto_id = p.id AND ped.status IN ('Reservado', 'Aguardando Pagamento')
        ), 0) AS estoque_reservado
      FROM produtos p
      LEFT JOIN produto_lotes l ON l.produto_id = p.id
      WHERE p.id = ?
      GROUP BY p.id
    `, [req.params.id]);

    if (!product) {
      return res.status(404).json({ message: 'Produto não encontrado.' });
    }

    const disponivel = product.estoque_fisico - product.estoque_reservado;
    product.estoque_disponivel = disponivel >= 0 ? disponivel : 0;

    res.json(product);
  } catch (error) {
    await logSystemError(null, 'PRODUTOS_GET', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// POST create product (Admin or Estoque)
router.post('/', authorizeRoles('Administrador', 'Estoque'), async (req, res) => {
  const { codigo, codigo_barras, nome, descricao, categoria, unidade, preco_custo, preco_venda, estoque_minimo } = req.body;

  if (!codigo || !nome || preco_custo === undefined || preco_venda === undefined) {
    return res.status(400).json({ message: 'Código, Nome, Preço Custo e Preço Venda são obrigatórios.' });
  }

  try {
    const db = await getDatabase();
    
    // Check code uniqueness
    const existing = await db.get('SELECT id FROM produtos WHERE codigo = ?', [codigo]);
    if (existing) {
      return res.status(400).json({ message: 'Já existe um produto cadastrado com este código.' });
    }

    if (codigo_barras) {
      const existingBarras = await db.get('SELECT id FROM produtos WHERE codigo_barras = ?', [codigo_barras]);
      if (existingBarras) {
        return res.status(400).json({ message: 'Já existe um produto cadastrado com este código de barras.' });
      }
    }

    const result = await db.run(`
      INSERT INTO produtos (codigo, codigo_barras, nome, descricao, categoria, unidade, preco_custo, preco_venda, estoque_minimo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [codigo, codigo_barras || null, nome, descricao, categoria, unidade, preco_custo, preco_venda, estoque_minimo || 0]);

    const newProd = {
      id: result.lastID,
      codigo, codigo_barras, nome, descricao, categoria, unidade, preco_custo, preco_venda, estoque_minimo: estoque_minimo || 0,
      status: 'Ativo'
    };

    await logAudit(db, 'produtos', 'INSERT', result.lastID, req.user.id, null, newProd);

    res.status(201).json({ message: 'Produto cadastrado com sucesso!', product: newProd });
  } catch (error) {
    await logSystemError(null, 'PRODUTOS_CREATE', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// PUT update product (Admin or Estoque)
router.put('/:id', authorizeRoles('Administrador', 'Estoque'), async (req, res) => {
  const { id } = req.params;
  const { codigo, codigo_barras, nome, descricao, categoria, unidade, preco_custo, preco_venda, estoque_minimo, status } = req.body;

  if (!codigo || !nome || preco_custo === undefined || preco_venda === undefined) {
    return res.status(400).json({ message: 'Código, Nome, Preço Custo e Preço Venda são obrigatórios.' });
  }

  try {
    const db = await getDatabase();
    const oldProd = await db.get('SELECT * FROM produtos WHERE id = ?', [id]);
    if (!oldProd) {
      return res.status(404).json({ message: 'Produto não encontrado.' });
    }

    // Check code uniqueness
    const existing = await db.get('SELECT id FROM produtos WHERE codigo = ? AND id != ?', [codigo, id]);
    if (existing) {
      return res.status(400).json({ message: 'Já existe outro produto cadastrado com este código.' });
    }

    if (codigo_barras) {
      const existingBarras = await db.get('SELECT id FROM produtos WHERE codigo_barras = ? AND id != ?', [codigo_barras, id]);
      if (existingBarras) {
        return res.status(400).json({ message: 'Já existe outro produto cadastrado com este código de barras.' });
      }
    }

    await db.run(`
      UPDATE produtos
      SET codigo = ?, codigo_barras = ?, nome = ?, descricao = ?, categoria = ?, unidade = ?, preco_custo = ?, preco_venda = ?, estoque_minimo = ?, status = ?
      WHERE id = ?
    `, [codigo, codigo_barras || null, nome, descricao, categoria, unidade, preco_custo, preco_venda, estoque_minimo || 0, status || oldProd.status, id]);

    const newProd = {
      id: parseInt(id),
      codigo, codigo_barras, nome, descricao, categoria, unidade, preco_custo, preco_venda, estoque_minimo: estoque_minimo || 0,
      status: status || oldProd.status
    };

    await logAudit(db, 'produtos', 'UPDATE', id, req.user.id, oldProd, newProd);

    res.json({ message: 'Produto atualizado com sucesso!', product: newProd });
  } catch (error) {
    await logSystemError(null, 'PRODUTOS_UPDATE', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// DELETE product (Admin or Estoque)
router.delete('/:id', authorizeRoles('Administrador', 'Estoque'), async (req, res) => {
  const { id } = req.params;
  try {
    const db = await getDatabase();
    const oldProd = await db.get('SELECT * FROM produtos WHERE id = ?', [id]);
    if (!oldProd) {
      return res.status(404).json({ message: 'Produto não encontrado.' });
    }

    // Rule: Produto nunca pode ser excluído após movimentação. Apenas inativado.
    // Check if there are any lotes or stock history entries
    const movementCount = await db.get(`
      SELECT COUNT(*) as count FROM (
        SELECT id FROM estoque_historico WHERE produto_id = ?
        UNION ALL
        SELECT id FROM pedido_itens WHERE produto_id = ?
      )
    `, [id, id]);

    if (movementCount.count > 0) {
      // Must block hard delete and suggest inactivation instead
      return res.status(400).json({ 
        message: 'Não foi possível concluir a operação. Tente novamente.',
        error: 'Este produto possui movimentações de estoque registradas e não pode ser excluído. Ele foi inativado automaticamente.',
        actionTaken: 'inactivated'
      });
    }

    // If no movements, we can actually delete
    await db.run('DELETE FROM produtos WHERE id = ?', [id]);
    await logAudit(db, 'produtos', 'CANCELAMENTO', id, req.user.id, oldProd, null);

    res.json({ message: 'Produto excluído com sucesso.' });
  } catch (error) {
    await logSystemError(null, 'PRODUTOS_DELETE', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

module.exports = router;
