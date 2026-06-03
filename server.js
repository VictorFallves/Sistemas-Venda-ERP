const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');
const { initializeDatabase, getDatabase, runTransaction, logSystemError, logAudit } = require('./database');

// Load env vars
dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// Enable CORS and parsing of JSON payloads
app.use(cors());
app.use(express.json());

// Serve static frontend files from 'public'
app.use(express.static(path.join(__dirname, 'public')));

// Register Routes
const { router: authRouter } = require('./routes/auth');
const usuariosRouter = require('./routes/usuarios');
const clientesRouter = require('./routes/clientes');
const produtosRouter = require('./routes/produtos');
const lotesRouter = require('./routes/lotes');
const movimentacoesRouter = require('./routes/movimentacoes');
const pedidosRouter = require('./routes/pedidos');
const financeiroRouter = require('./routes/financeiro');
const devolucoesRouter = require('./routes/devolucoes');
const relatoriosRouter = require('./routes/relatorios');
const auditoriaRouter = require('./routes/auditoria');

app.use('/api/auth', authRouter);
app.use('/api/usuarios', usuariosRouter);
app.use('/api/clientes', clientesRouter);
app.use('/api/produtos', produtosRouter);
app.use('/api/lotes', lotesRouter);
app.use('/api/movimentacoes', movimentacoesRouter);
app.use('/api/pedidos', pedidosRouter);
app.use('/api/financeiro', financeiroRouter);
app.use('/api/devolucoes', devolucoesRouter);
app.use('/api/relatorios', relatoriosRouter);
app.use('/api/auditoria', auditoriaRouter);

// Fallback to SPA router (returns index.html for any other non-API routes)
app.get('/*splat', (req, res, next) => {
  if (req.path.startsWith('/api')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Global Error Handler for API routes (never expose technical details to the client)
app.use((err, req, res, next) => {
  console.error('Unhandled Server Error:', err);
  
  // Log inside database
  const userId = req.user ? req.user.id : null;
  logSystemError(null, 'GLOBAL_ERROR_HANDLER', err, userId)
    .catch(console.error);

  res.status(500).json({ 
    message: 'Não foi possível concluir a operação. Tente novamente.',
    error: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
});

// Automatic Cancellation Background Job
// Runs every 5 minutes (300,000 ms) to cancel reservations older than 24h
async function cancelExpiredReservations() {
  let db;
  try {
    db = await getDatabase();
  } catch (err) {
    console.error('Falha ao conectar no banco para cancelamento automático:', err);
    return;
  }

  try {
    // Find orders that are 'Reservado' or 'Aguardando Pagamento' and reservation is older than 24 hours
    // Using SQLite datetime functions: datetime(data_reserva, '+24 hours') < datetime('now', 'localtime')
    const expiredOrders = await db.all(`
      SELECT id, numero_pedido, status, cliente_id, data_reserva
      FROM pedidos
      WHERE status IN ('Reservado', 'Aguardando Pagamento')
        AND datetime(data_reserva, '+24 hours') < datetime('now', 'localtime')
    `);

    if (expiredOrders.length === 0) return;

    console.log(`[Background Job] Encontrado ${expiredOrders.length} pedido(s) com reserva expirada.`);

    for (const order of expiredOrders) {
      await runTransaction(db, async (tx) => {
        // Retrieve order items
        const items = await tx.all('SELECT * FROM pedido_itens WHERE pedido_id = ?', [order.id]);

        // Release reservations in stock history
        // Record movement Liberação de Reserva with negative quantity
        const systemUserId = 1; // admin/system account
        for (const item of items) {
          await tx.run(`
            INSERT INTO estoque_historico (produto_id, lote_id, tipo_movimentacao, quantidade, data_hora, usuario_id, observacao)
            VALUES (?, ?, 'Liberação de Reserva', ?, datetime('now', 'localtime'), ?, ?)
          `, [item.produto_id, item.lote_id, -item.quantidade, systemUserId, `Reserva expirada (>24h) liberada automaticamente`]);
        }

        // Cancel receivables associated with this sale
        await tx.run("UPDATE contas_receber SET status = 'Cancelado' WHERE venda_id = ?", [order.id]);

        // Set status to Cancelado
        await tx.run("UPDATE pedidos SET status = 'Cancelado' WHERE id = ?", [order.id]);

        // Record audit
        const oldState = { id: order.id, status: order.status, data_reserva: order.data_reserva };
        const newState = { id: order.id, status: 'Cancelado', data_reserva: order.data_reserva };
        await logAudit(tx, 'pedidos', 'CANCELAMENTO', order.id, systemUserId, oldState, newState);

        // Record system log for this cancellation action
        await tx.run(`
          INSERT INTO logs_sistema (modulo, erro, data_hora, usuario_id)
          VALUES ('BACKGROUND_CLEANUP', ?, datetime('now', 'localtime'), ?)
        `, [`Pedido ${order.numero_pedido} cancelado automaticamente por falta de pagamento dentro de 24 horas.`, systemUserId]);

        console.log(`[Background Job] Pedido ${order.numero_pedido} cancelado automaticamente e estoque liberado.`);
      });
    }

  } catch (error) {
    console.error('Erro ao executar cancelamento automático de reservas:', error);
    await logSystemError(db, 'BACKGROUND_CLEANUP_FAIL', error, 1);
  }
}

// Start database and server
initializeDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`ERP Backend rodando na porta ${PORT}`);
      console.log(`Ambiente: http://localhost:${PORT}`);
      
      // Run the cancellation job immediately at start
      cancelExpiredReservations();
      // Set interval to run it every 5 minutes (300000 ms)
      setInterval(cancelExpiredReservations, 300000);
    });
  })
  .catch(err => {
    console.error('Falha crítica ao inicializar o banco de dados:', err);
  });
