const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getDatabase, logSystemError } = require('../database');

const JWT_SECRET = process.env.JWT_SECRET || 'super_secret_erp_token_key_123!';

// Middleware to verify JWT
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ message: 'Não foi possível concluir a operação. Tente novamente.', error: 'Token não fornecido' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(401).json({ message: 'Não foi possível concluir a operação. Tente novamente.', error: 'Token inválido ou expirado' });
    }
    req.user = user;
    next();
  });
}

// Middleware to check user profile (role)
function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.perfil)) {
      return res.status(403).json({ message: 'Acesso negado. Seu perfil não possui permissão para esta ação.' });
    }
    next();
  };
}

// POST login
router.post('/login', async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ message: 'Preencha todos os campos.' });
  }

  try {
    const db = await getDatabase();
    const user = await db.get('SELECT * FROM usuarios WHERE username = ?', [username]);

    if (!user) {
      return res.status(401).json({ message: 'Usuário ou senha incorretos.' });
    }

    if (user.status !== 'Ativo') {
      return res.status(401).json({ message: 'Este usuário está inativo.' });
    }

    const validPassword = await bcrypt.compare(password, user.senha_hash);
    if (!validPassword) {
      return res.status(401).json({ message: 'Usuário ou senha incorretos.' });
    }

    // Generate JWT
    const token = jwt.sign(
      { id: user.id, username: user.username, perfil: user.perfil },
      JWT_SECRET,
      { expiresIn: '2h' }
    );

    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        perfil: user.perfil
      }
    });

  } catch (error) {
    await logSystemError(null, 'AUTH_LOGIN', error);
    res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
  }
});

// GET current profile info
router.get('/profile', authenticateToken, async (req, res) => {
  res.json({ user: req.user });
});

module.exports = {
  router,
  authenticateToken,
  authorizeRoles
};
