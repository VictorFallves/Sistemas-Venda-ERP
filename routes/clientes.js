const express = require('express');
const router = express.Router();
const { getDatabase, logAudit, logSystemError } = require('../database');
const { authenticateToken, authorizeRoles } = require('./auth');

// All routes require authentication
router.use(authenticateToken);

// GET all customers (optionally filter active only)
router.get('/', async (req, res) => {
  const { activeOnly } = req.query;
  try {
    const db = await getDatabase();
    let query = 'SELECT * FROM clientes';
    if (activeOnly === 'true') {
      query += " WHERE status = 'Ativo'";
    }
    const clients = await db.all(query);
    res.json(clients);
  } catch (error) {
    await logSystemError(null, 'CLIENTES_LIST', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// GET single customer by ID
router.get('/:id', async (req, res) => {
  try {
    const db = await getDatabase();
    const client = await db.get('SELECT * FROM clientes WHERE id = ?', [req.params.id]);
    if (!client) {
      return res.status(404).json({ message: 'Cliente não encontrado.' });
    }
    res.json(client);
  } catch (error) {
    await logSystemError(null, 'CLIENTES_GET', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// POST create customer (Admin or Vendas)
router.post('/', authorizeRoles('Administrador', 'Vendas'), async (req, res) => {
  const { nome, cpf_cnpj, telefone, email, endereco, cidade, estado, cep, observacoes } = req.body;

  if (!nome || !cpf_cnpj) {
    return res.status(400).json({ message: 'Nome e CPF/CNPJ são campos obrigatórios.' });
  }

  try {
    const db = await getDatabase();
    
    // Check if CPF/CNPJ is unique
    const existing = await db.get('SELECT id FROM clientes WHERE cpf_cnpj = ?', [cpf_cnpj]);
    if (existing) {
      return res.status(400).json({ message: 'Um cliente com este CPF/CNPJ já está cadastrado.' });
    }

    const result = await db.run(`
      INSERT INTO clientes (nome, cpf_cnpj, telefone, email, endereco, cidade, estado, cep, observacoes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [nome, cpf_cnpj, telefone, email, endereco, cidade, estado, cep, observacoes]);

    const newClient = {
      id: result.lastID,
      nome, cpf_cnpj, telefone, email, endereco, cidade, estado, cep, observacoes,
      status: 'Ativo'
    };

    await logAudit(db, 'clientes', 'INSERT', result.lastID, req.user.id, null, newClient);

    res.status(201).json({ message: 'Cliente cadastrado com sucesso!', client: newClient });
  } catch (error) {
    await logSystemError(null, 'CLIENTES_CREATE', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// PUT update customer (Admin or Vendas)
router.put('/:id', authorizeRoles('Administrador', 'Vendas'), async (req, res) => {
  const { id } = req.params;
  const { nome, cpf_cnpj, telefone, email, endereco, cidade, estado, cep, observacoes, status } = req.body;

  if (!nome || !cpf_cnpj) {
    return res.status(400).json({ message: 'Nome e CPF/CNPJ são campos obrigatórios.' });
  }

  try {
    const db = await getDatabase();
    const oldClient = await db.get('SELECT * FROM clientes WHERE id = ?', [id]);
    if (!oldClient) {
      return res.status(404).json({ message: 'Cliente não encontrado.' });
    }

    // Check CPF/CNPJ uniqueness (excluding current)
    const existing = await db.get('SELECT id FROM clientes WHERE cpf_cnpj = ? AND id != ?', [cpf_cnpj, id]);
    if (existing) {
      return res.status(400).json({ message: 'Um cliente com este CPF/CNPJ já está cadastrado.' });
    }

    await db.run(`
      UPDATE clientes
      SET nome = ?, cpf_cnpj = ?, telefone = ?, email = ?, endereco = ?, cidade = ?, estado = ?, cep = ?, observacoes = ?, status = ?
      WHERE id = ?
    `, [nome, cpf_cnpj, telefone, email, endereco, cidade, estado, cep, observacoes, status || oldClient.status, id]);

    const newClient = {
      id: parseInt(id),
      nome, cpf_cnpj, telefone, email, endereco, cidade, estado, cep, observacoes,
      status: status || oldClient.status
    };

    await logAudit(db, 'clientes', 'UPDATE', id, req.user.id, oldClient, newClient);

    res.json({ message: 'Cliente atualizado com sucesso!', client: newClient });
  } catch (error) {
    await logSystemError(null, 'CLIENTES_UPDATE', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// DELETE logical deletion (soft delete)
router.delete('/:id', authorizeRoles('Administrador', 'Vendas'), async (req, res) => {
  const { id } = req.params;
  try {
    const db = await getDatabase();
    const oldClient = await db.get('SELECT * FROM clientes WHERE id = ?', [id]);
    if (!oldClient) {
      return res.status(404).json({ message: 'Cliente não encontrado.' });
    }

    if (oldClient.status === 'Inativo') {
      return res.json({ message: 'Cliente já se encontra inativo.' });
    }

    await db.run("UPDATE clientes SET status = 'Inativo' WHERE id = ?", [id]);

    const newClient = { ...oldClient, status: 'Inativo' };

    await logAudit(db, 'clientes', 'UPDATE', id, req.user.id, oldClient, newClient);

    res.json({ message: 'Cliente inativado com sucesso (exclusão lógica).' });
  } catch (error) {
    await logSystemError(null, 'CLIENTES_DELETE', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

module.exports = router;
