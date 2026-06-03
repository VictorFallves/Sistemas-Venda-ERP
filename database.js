const sqlite3 = require('sqlite3');
const { open } = require('sqlite');
const bcrypt = require('bcryptjs');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config();

const dbFile = path.resolve(__dirname, process.env.DATABASE_FILE || 'database.sqlite');

let dbConnection = null;

async function getDatabase() {
  if (dbConnection) return dbConnection;

  dbConnection = await open({
    filename: dbFile,
    driver: sqlite3.Database
  });

  // Enable foreign keys
  await dbConnection.run('PRAGMA foreign_keys = ON;');

  return dbConnection;
}

// Transaction wrapper helper
async function runTransaction(db, callback) {
  await db.run('BEGIN TRANSACTION');
  try {
    const result = await callback(db);
    await db.run('COMMIT');
    return result;
  } catch (error) {
    await db.run('ROLLBACK');
    throw error;
  }
}

// Log system error
async function logSystemError(db, modulo, error, usuarioId = null) {
  try {
    const conn = db || await getDatabase();
    await conn.run(`
      INSERT INTO logs_sistema (modulo, erro, data_hora, usuario_id)
      VALUES (?, ?, datetime('now', 'localtime'), ?)
    `, [modulo, error.message || String(error), usuarioId]);
  } catch (err) {
    console.error('Falha ao gravar log do sistema:', err);
  }
}

// Write to Audit Trail
async function logAudit(db, tabela, operacao, registroId, usuarioId, dadosAnteriores, dadosNovos) {
  const conn = db || await getDatabase();
  await conn.run(`
    INSERT INTO auditoria (tabela, operacao, registro_id, usuario_id, data_hora, dados_anteriores, dados_novos)
    VALUES (?, ?, ?, ?, datetime('now', 'localtime'), ?, ?)
  `, [
    tabela,
    operacao,
    registroId,
    usuarioId,
    dadosAnteriores ? JSON.stringify(dadosAnteriores) : null,
    dadosNovos ? JSON.stringify(dadosNovos) : null
  ]);
}

async function initializeDatabase() {
  const db = await getDatabase();

  // Create tables
  await db.exec(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      senha_hash TEXT NOT NULL,
      perfil TEXT NOT NULL CHECK(perfil IN ('Administrador', 'Vendas', 'Estoque', 'Financeiro')),
      status TEXT NOT NULL DEFAULT 'Ativo' CHECK(status IN ('Ativo', 'Inativo'))
    );

    CREATE TABLE IF NOT EXISTS clientes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      cpf_cnpj TEXT UNIQUE NOT NULL,
      telefone TEXT,
      email TEXT,
      endereco TEXT,
      cidade TEXT,
      estado TEXT,
      cep TEXT,
      observacoes TEXT,
      status TEXT NOT NULL DEFAULT 'Ativo' CHECK(status IN ('Ativo', 'Inativo'))
    );

    CREATE TABLE IF NOT EXISTS produtos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      codigo TEXT UNIQUE NOT NULL,
      codigo_barras TEXT UNIQUE,
      nome TEXT NOT NULL,
      descricao TEXT,
      categoria TEXT,
      unidade TEXT,
      preco_custo REAL NOT NULL CHECK(preco_custo >= 0),
      preco_venda REAL NOT NULL CHECK(preco_venda >= 0),
      estoque_minimo INTEGER NOT NULL DEFAULT 0 CHECK(estoque_minimo >= 0),
      status TEXT NOT NULL DEFAULT 'Ativo' CHECK(status IN ('Ativo', 'Inativo'))
    );

    CREATE TABLE IF NOT EXISTS produto_lotes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      produto_id INTEGER NOT NULL,
      numero_lote TEXT NOT NULL,
      data_fabricacao TEXT,
      data_validade TEXT NOT NULL,
      quantidade INTEGER NOT NULL DEFAULT 0 CHECK(quantidade >= 0),
      status TEXT NOT NULL DEFAULT 'Ativo' CHECK(status IN ('Ativo', 'Vencido', 'Bloqueado', 'Esgotado')),
      FOREIGN KEY(produto_id) REFERENCES produtos(id)
    );

    CREATE TABLE IF NOT EXISTS estoque_historico (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      produto_id INTEGER NOT NULL,
      lote_id INTEGER,
      tipo_movimentacao TEXT NOT NULL CHECK(tipo_movimentacao IN ('Entrada', 'Saída', 'Reserva', 'Liberação de Reserva', 'Ajuste', 'Devolução', 'Perda', 'Produto Vencido')),
      quantidade INTEGER NOT NULL,
      data_hora TEXT NOT NULL,
      usuario_id INTEGER NOT NULL,
      observacao TEXT,
      FOREIGN KEY(produto_id) REFERENCES produtos(id),
      FOREIGN KEY(lote_id) REFERENCES produto_lotes(id),
      FOREIGN KEY(usuario_id) REFERENCES usuarios(id)
    );

    CREATE TABLE IF NOT EXISTS pedidos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      numero_pedido TEXT UNIQUE NOT NULL,
      cliente_id INTEGER NOT NULL,
      vendedor_id INTEGER NOT NULL,
      data_criacao TEXT NOT NULL,
      valor_total REAL NOT NULL CHECK(valor_total >= 0),
      status TEXT NOT NULL CHECK(status IN ('Rascunho', 'Reservado', 'Aguardando Pagamento', 'Pago', 'Faturado', 'Entregue', 'Cancelado', 'Inadimplente')),
      data_reserva TEXT,
      FOREIGN KEY(cliente_id) REFERENCES clientes(id),
      FOREIGN KEY(vendedor_id) REFERENCES usuarios(id)
    );

    CREATE TABLE IF NOT EXISTS pedido_itens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pedido_id INTEGER NOT NULL,
      produto_id INTEGER NOT NULL,
      lote_id INTEGER NOT NULL,
      quantidade INTEGER NOT NULL CHECK(quantidade > 0),
      preco_unitario REAL NOT NULL CHECK(preco_unitario >= 0),
      FOREIGN KEY(pedido_id) REFERENCES pedidos(id),
      FOREIGN KEY(produto_id) REFERENCES produtos(id),
      FOREIGN KEY(lote_id) REFERENCES produto_lotes(id)
    );

    CREATE TABLE IF NOT EXISTS venda_pagamentos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      venda_id INTEGER NOT NULL,
      forma_pagamento TEXT NOT NULL CHECK(forma_pagamento IN ('PIX', 'Cartão', 'Dinheiro')),
      valor REAL NOT NULL CHECK(valor > 0),
      FOREIGN KEY(venda_id) REFERENCES pedidos(id)
    );

    CREATE TABLE IF NOT EXISTS contas_receber (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      venda_id INTEGER NOT NULL,
      cliente_id INTEGER NOT NULL,
      parcela INTEGER NOT NULL CHECK(parcela > 0),
      vencimento TEXT NOT NULL,
      valor REAL NOT NULL CHECK(valor > 0),
      valor_recebido REAL NOT NULL DEFAULT 0 CHECK(valor_recebido >= 0),
      status TEXT NOT NULL DEFAULT 'Aberto' CHECK(status IN ('Aberto', 'Pago', 'Parcial', 'Vencido', 'Cancelado')),
      FOREIGN KEY(venda_id) REFERENCES pedidos(id),
      FOREIGN KEY(cliente_id) REFERENCES clientes(id)
    );

    CREATE TABLE IF NOT EXISTS devolucoes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      venda_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'Solicitado' CHECK(status IN ('Solicitado', 'Em Análise', 'Aprovado', 'Finalizado', 'Cancelado')),
      motivo TEXT NOT NULL CHECK(motivo IN ('Produto vencido', 'Produto danificado', 'Erro de separação', 'Troca comercial', 'Defeito', 'Divergência de pedido')),
      data_solicitacao TEXT NOT NULL,
      data_analise TEXT,
      analisado_por INTEGER,
      FOREIGN KEY(venda_id) REFERENCES pedidos(id),
      FOREIGN KEY(analisado_por) REFERENCES usuarios(id)
    );

    CREATE TABLE IF NOT EXISTS devolucao_itens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      devolucao_id INTEGER NOT NULL,
      produto_id INTEGER NOT NULL,
      lote_id INTEGER NOT NULL,
      quantidade INTEGER NOT NULL CHECK(quantidade > 0),
      FOREIGN KEY(devolucao_id) REFERENCES devolucoes(id),
      FOREIGN KEY(produto_id) REFERENCES produtos(id),
      FOREIGN KEY(lote_id) REFERENCES produto_lotes(id)
    );

    CREATE TABLE IF NOT EXISTS auditoria (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tabela TEXT NOT NULL,
      operacao TEXT NOT NULL CHECK(operacao IN ('INSERT', 'UPDATE', 'CANCELAMENTO', 'DEVOLUÇÃO', 'RECEBIMENTO')),
      registro_id INTEGER NOT NULL,
      usuario_id INTEGER,
      data_hora TEXT NOT NULL,
      dados_anteriores TEXT,
      dados_novos TEXT,
      FOREIGN KEY(usuario_id) REFERENCES usuarios(id)
    );

    CREATE TABLE IF NOT EXISTS logs_sistema (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      modulo TEXT NOT NULL,
      erro TEXT NOT NULL,
      data_hora TEXT NOT NULL,
      usuario_id INTEGER,
      FOREIGN KEY(usuario_id) REFERENCES usuarios(id)
    );
  `);

  // Seed default users if table is empty
  const userCount = await db.get('SELECT COUNT(*) as count FROM usuarios');
  if (userCount.count === 0) {
    const salt = await bcrypt.genSalt(10);
    const users = [
      { username: 'admin', pass: 'admin', perfil: 'Administrador' },
      { username: 'vendedor', pass: 'vendedor', perfil: 'Vendas' },
      { username: 'estoquista', pass: 'estoquista', perfil: 'Estoque' },
      { username: 'financeiro', pass: 'financeiro', perfil: 'Financeiro' }
    ];

    for (const u of users) {
      const hash = await bcrypt.hash(u.pass, salt);
      await db.run('INSERT INTO usuarios (username, senha_hash, perfil) VALUES (?, ?, ?)', [u.username, hash, u.perfil]);
    }
  }

  // Seed initial products if table is empty
  const productCount = await db.get('SELECT COUNT(*) as count FROM produtos');
  if (productCount.count === 0) {
    // Products
    const items = [
      { codigo: 'ARR001', barras: '7891000100011', nome: 'Arroz Agulhinha Tipo 1 - 5kg', desc: 'Arroz branco de alta qualidade', cat: 'Alimentos Básicos', uni: 'Fardo 6x5kg', custo: 120.00, venda: 160.00, min: 10 },
      { codigo: 'FEI001', barras: '7891000100028', nome: 'Feijão Carioca Extra - 1kg', desc: 'Feijão carioca tipo 1 colheita nova', cat: 'Alimentos Básicos', uni: 'Fardo 10x1kg', custo: 65.00, venda: 85.00, min: 15 },
      { codigo: 'CES001', barras: '7891000100035', nome: 'Cesta Básica Familiar Ouro', desc: 'Cesta completa com 24 itens selecionados', cat: 'Cestas Básicas', uni: 'Unidade', custo: 180.00, venda: 240.00, min: 5 }
    ];

    for (const item of items) {
      await db.run(`
        INSERT INTO produtos (codigo, codigo_barras, nome, descricao, categoria, unidade, preco_custo, preco_venda, estoque_minimo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [item.codigo, item.barras, item.nome, item.desc, item.cat, item.uni, item.custo, item.venda, item.min]);
    }

    // Retrieve product IDs
    const arr = await db.get("SELECT id FROM produtos WHERE codigo = 'ARR001'");
    const fei = await db.get("SELECT id FROM produtos WHERE codigo = 'FEI001'");
    const ces = await db.get("SELECT id FROM produtos WHERE codigo = 'CES001'");

    // Seed Lots
    // We need: standard active lot, near expiring lot (for alerts), and an expired lot
    const today = new Date();
    
    // Helper to format date offset
    const dateOffset = (days) => {
      const d = new Date(today);
      d.setDate(d.getDate() + days);
      return d.toISOString().split('T')[0];
    };

    // Arroz lots
    await db.run(`
      INSERT INTO produto_lotes (produto_id, numero_lote, data_fabricacao, data_validade, quantidade, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [arr.id, 'L-ARR01', dateOffset(-60), dateOffset(200), 50, 'Ativo']); // Active lot

    await db.run(`
      INSERT INTO produto_lotes (produto_id, numero_lote, data_fabricacao, data_validade, quantidade, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [arr.id, 'L-ARR02', dateOffset(-120), dateOffset(15), 20, 'Ativo']); // Near expiring (15 days)

    await db.run(`
      INSERT INTO produto_lotes (produto_id, numero_lote, data_fabricacao, data_validade, quantidade, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [arr.id, 'L-ARR03', dateOffset(-180), dateOffset(-10), 10, 'Vencido']); // Expired (-10 days)

    // Feijao lots
    await db.run(`
      INSERT INTO produto_lotes (produto_id, numero_lote, data_fabricacao, data_validade, quantidade, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [fei.id, 'L-FEI01', dateOffset(-30), dateOffset(180), 80, 'Ativo']);

    await db.run(`
      INSERT INTO produto_lotes (produto_id, numero_lote, data_fabricacao, data_validade, quantidade, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [fei.id, 'L-FEI02', dateOffset(-90), dateOffset(45), 15, 'Ativo']); // Near expiring (45 days)

    // Cesta lots
    await db.run(`
      INSERT INTO produto_lotes (produto_id, numero_lote, data_fabricacao, data_validade, quantidade, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [ces.id, 'L-CES01', dateOffset(-15), dateOffset(90), 30, 'Ativo']);

    // Log initial history entries for the seeded lots
    const systemUser = 1; // admin
    const lots = await db.all("SELECT id, produto_id, quantidade FROM produto_lotes");
    for (const lot of lots) {
      await db.run(`
        INSERT INTO estoque_historico (produto_id, lote_id, tipo_movimentacao, quantidade, data_hora, usuario_id, observacao)
        VALUES (?, ?, 'Entrada', ?, datetime('now', 'localtime'), ?, 'Carga de estoque inicial')
      `, [lot.produto_id, lot.id, lot.quantidade, systemUser]);
    }
  }

  // Seed default customer if empty
  const clientCount = await db.get('SELECT COUNT(*) as count FROM clientes');
  if (clientCount.count === 0) {
    await db.run(`
      INSERT INTO clientes (nome, cpf_cnpj, telefone, email, endereco, cidade, estado, cep, observacoes)
      VALUES ('Supermercados Compre Bem', '12.345.678/0001-99', '(11) 98765-4321', 'compras@comprebem.com.br', 'Av. Central, 1000', 'São Paulo', 'SP', '01001-000', 'Cliente prioritário, entregas somente de manhã.')
    `);
    await db.run(`
      INSERT INTO clientes (nome, cpf_cnpj, telefone, email, endereco, cidade, estado, cep, observacoes)
      VALUES ('Distribuidora Silva Ltda', '98.765.432/0001-10', '(21) 2222-3333', 'contato@silvadistr.com.br', 'Rua Industrial, 45', 'Rio de Janeiro', 'RJ', '20002-000', 'Excluir após testar soft delete.')
    `);
  }
}

module.exports = {
  getDatabase,
  runTransaction,
  logSystemError,
  logAudit,
  initializeDatabase
};
