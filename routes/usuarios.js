const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { getDatabase, logAudit, logSystemError } = require('../database');
const { authenticateToken, authorizeRoles } = require('./auth');

// All routes here require Admin profile
router.use(authenticateToken);
router.use(authorizeRoles('Administrador'));

// GET list of all users
router.get('/', async (req, res) => {
  try {
    const db = await getDatabase();
    const users = await db.all('SELECT id, username, perfil, status FROM usuarios');
    res.json(users);
  } catch (error) {
    await logSystemError(null, 'USUARIOS_LIST', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// POST create user
router.post('/', async (req, res) => {
  const { username, password, perfil } = req.body;

  if (!username || !password || !perfil) {
    return res.status(400).json({ message: 'Preencha todos os campos.' });
  }

  if (!['Administrador', 'Vendas', 'Estoque', 'Financeiro'].includes(perfil)) {
    return res.status(400).json({ message: 'Perfil inválido.' });
  }

  try {
    const db = await getDatabase();
    const existing = await db.get('SELECT id FROM usuarios WHERE username = ?', [username]);
    if (existing) {
      return res.status(400).json({ message: 'Este nome de usuário já está cadastrado.' });
    }

    const salt = await bcrypt.genSalt(10);
    const hash = await bcrypt.hash(password, salt);

    const result = await db.run(
      'INSERT INTO usuarios (username, senha_hash, perfil) VALUES (?, ?, ?)',
      [username, hash, perfil]
    );

    const newUser = { id: result.lastID, username, perfil, status: 'Ativo' };
    
    // Log audit trail
    await logAudit(db, 'usuarios', 'INSERT', result.lastID, req.user.id, null, newUser);

    res.status(201).json({ message: 'Usuário cadastrado com sucesso!', user: newUser });
  } catch (error) {
    await logSystemError(null, 'USUARIOS_CREATE', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// PUT update user (profile / password / status)
router.put('/:id', async (req, res) => {
  const { id } = req.params;
  const { password, perfil, status } = req.body;

  try {
    const db = await getDatabase();
    const oldUser = await db.get('SELECT id, username, perfil, status, senha_hash FROM usuarios WHERE id = ?', [id]);
    if (!oldUser) {
      return res.status(404).json({ message: 'Usuário não encontrado.' });
    }

    // Prevent deactivating own account
    if (parseInt(id) === req.user.id && status === 'Inativo') {
      return res.status(400).json({ message: 'Você não pode desativar seu próprio usuário.' });
    }

    let query = 'UPDATE usuarios SET ';
    const params = [];
    const updatedFields = {};

    if (perfil) {
      if (!['Administrador', 'Vendas', 'Estoque', 'Financeiro'].includes(perfil)) {
        return res.status(400).json({ message: 'Perfil inválido.' });
      }
      query += 'perfil = ?, ';
      params.push(perfil);
      updatedFields.perfil = perfil;
    }

    if (status) {
      if (!['Ativo', 'Inativo'].includes(status)) {
        return res.status(400).json({ message: 'Status inválido.' });
      }
      query += 'status = ?, ';
      params.push(status);
      updatedFields.status = status;
    }

    if (password) {
      const salt = await bcrypt.genSalt(10);
      const hash = await bcrypt.hash(password, salt);
      query += 'senha_hash = ?, ';
      params.push(hash);
      updatedFields.passwordChanged = true;
    }

    // Remove trailing comma and space
    query = query.slice(0, -2);
    query += ' WHERE id = ?';
    params.push(id);

    if (params.length === 1) {
      return res.json({ message: 'Nenhuma alteração enviada.' });
    }

    await db.run(query, params);

    // Retrieve new user state for audit trail (excluding passwords)
    const newUser = await db.get('SELECT id, username, perfil, status FROM usuarios WHERE id = ?', [id]);
    const oldUserClean = { id: oldUser.id, username: oldUser.username, perfil: oldUser.perfil, status: oldUser.status };

    await logAudit(db, 'usuarios', 'UPDATE', id, req.user.id, oldUserClean, newUser);

    res.json({ message: 'Usuário atualizado com sucesso!', user: newUser });
  } catch (error) {
    await logSystemError(null, 'USUARIOS_UPDATE', error, req.user.id);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

module.exports = router;
