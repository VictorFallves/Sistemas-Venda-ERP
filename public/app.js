// State Management
let currentUser = null;
let currentToken = null;
let activePage = 'dashboard';
let activityTimeout = null;

// API Base URL
const API_URL = '/api';

// On Load
document.addEventListener('DOMContentLoaded', () => {
  setupApp();
  // Set calendar date
  const today = new Date();
  document.getElementById('current-date-str').innerText = today.toLocaleDateString('pt-BR');
});

// Setup App State
function setupApp() {
  const token = sessionStorage.getItem('token');
  const userStr = sessionStorage.getItem('user');

  if (token && userStr) {
    currentToken = token;
    currentUser = JSON.parse(userStr);
    showAppWorkspace();
  } else {
    showLoginScreen();
  }

  // Bind Login Form
  const loginForm = document.getElementById('login-form');
  if (loginForm) {
    loginForm.addEventListener('submit', handleLogin);
  }

  // Setup Inactivity Checker (Auto logout after 2 hours)
  resetActivityTimer();
  ['click', 'mousedown', 'keypress', 'scroll', 'touchstart'].forEach(evt => {
    document.addEventListener(evt, resetActivityTimer, true);
  });
}

// Activity Timer Reset
function resetActivityTimer() {
  clearTimeout(activityTimeout);
  if (currentToken) {
    // 2 hours = 7200000 ms
    activityTimeout = setTimeout(() => {
      showNotification('Sessão expirada por inatividade. Faça login novamente.', 'warning');
      handleLogout();
    }, 7200000);
  }
}

// Show/Hide Screens
function showLoginScreen() {
  document.getElementById('login-container').classList.remove('hidden');
  document.getElementById('app-container').classList.add('hidden');
}

function showAppWorkspace() {
  document.getElementById('login-container').classList.add('hidden');
  document.getElementById('app-container').classList.remove('hidden');
  
  // Set avatar & username
  document.getElementById('sidebar-username').innerText = currentUser.username;
  document.getElementById('sidebar-user-avatar').innerText = currentUser.username.slice(0, 2).toUpperCase();
  
  const roleBadge = document.getElementById('sidebar-user-role');
  roleBadge.innerText = currentUser.perfil;
  roleBadge.className = 'badge';
  if (currentUser.perfil === 'Administrador') roleBadge.classList.add('badge-admin');
  else if (currentUser.perfil === 'Vendas') roleBadge.classList.add('badge-sales');
  else if (currentUser.perfil === 'Estoque') roleBadge.classList.add('badge-stock');
  else if (currentUser.perfil === 'Financeiro') roleBadge.classList.add('badge-finance');

  // Apply Sidebar restrictions based on Profile
  restrictSidebar();

  // Load Expiry Warning Widget
  loadExpiryAlertsCount();

  // Navigate to default page
  navigateTo(activePage);
}

// Restrict Sidebar menu items based on profile
function restrictSidebar() {
  const menuItems = document.querySelectorAll('.sidebar-menu a');
  
  menuItems.forEach(item => {
    const page = item.getAttribute('data-page');
    let visible = true;

    if (currentUser.perfil === 'Vendas') {
      // Vendas can see Dashboard, Clientes, Produtos, Lotes, Pedidos, Devolucoes, Relatorios
      // CANNOT see Auditoria, Financeiro
      if (['auditoria', 'financeiro'].includes(page)) visible = false;
    } 
    else if (currentUser.perfil === 'Estoque') {
      // Estoque can see Dashboard, Produtos, Lotes, Devolucoes, Relatorios
      // CANNOT see Auditoria, Financeiro, Clientes, Pedidos
      if (['auditoria', 'financeiro', 'clientes', 'pedidos'].includes(page)) visible = false;
    } 
    else if (currentUser.perfil === 'Financeiro') {
      // Financeiro can see Dashboard, Financeiro, Relatorios, Lotes
      // CANNOT see Auditoria, Clientes, Produtos, Pedidos, Devolucoes
      if (['auditoria', 'clientes', 'produtos', 'pedidos', 'devolucoes'].includes(page)) visible = false;
    }

    if (visible) {
      item.classList.remove('hidden');
    } else {
      item.classList.add('hidden');
    }
  });
}

// Quick Fill login helper
function fillLogin(user, pass) {
  document.getElementById('login-username').value = user;
  document.getElementById('login-password').value = pass;
}

// Handle Login Form Submit
async function handleLogin(e) {
  if (e) e.preventDefault();
  
  const username = document.getElementById('login-username').value;
  const password = document.getElementById('login-password').value;

  try {
    const res = await fetch(`${API_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });

    const data = await res.json();

    if (!res.ok) {
      showNotification(data.message || 'Erro ao efetuar login.', 'danger');
      return;
    }

    currentToken = data.token;
    currentUser = data.user;

    sessionStorage.setItem('token', currentToken);
    sessionStorage.setItem('user', JSON.stringify(currentUser));

    showNotification('Bem-vindo ao ERP!', 'success');
    showAppWorkspace();

  } catch (err) {
    showNotification('Não foi possível concluir a operação. Tente novamente.', 'danger');
  }
}

// Handle Logout
function handleLogout() {
  currentToken = null;
  currentUser = null;
  sessionStorage.removeItem('token');
  sessionStorage.removeItem('user');
  clearTimeout(activityTimeout);
  showLoginScreen();
}

// Fetch helper with authorization header
async function apiFetch(endpoint, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${currentToken}`,
    ...options.headers
  };

  try {
    const res = await fetch(`${API_URL}${endpoint}`, { ...options, headers });
    
    if (res.status === 401) {
      handleLogout();
      throw new Error('Sessão expirada.');
    }
    
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || data.message || 'Erro operacional.');
    }
    return data;
  } catch (err) {
    console.error('API Error:', err);
    throw err;
  }
}

// Global Banner Notifications
function showNotification(message, type = 'info') {
  const banner = document.getElementById('notification-banner');
  const messageEl = document.getElementById('notification-message');
  
  messageEl.innerText = message;
  banner.className = `notification ${type}`;
  
  // Set matching icon
  const iconEl = banner.querySelector('.id-icon');
  if (type === 'success') iconEl.innerText = 'check_circle';
  else if (type === 'warning') iconEl.innerText = 'warning';
  else if (type === 'danger') iconEl.innerText = 'error';
  else iconEl.innerText = 'info';

  banner.classList.remove('hidden');

  // Auto-hide after 5s unless it is critical
  if (type !== 'danger') {
    setTimeout(closeNotification, 5000);
  }
}

function closeNotification() {
  document.getElementById('notification-banner').classList.add('hidden');
}

// Expiry Alert Counts Checker
async function loadExpiryAlertsCount() {
  try {
    const alerts = await apiFetch('/lotes/alertas');
    const widget = document.getElementById('quick-expiry-alerts');
    
    if (alerts.length > 0) {
      document.getElementById('quick-alert-count').innerText = `${alerts.length} Alerta(s) de Lote`;
      widget.classList.remove('hidden');
    } else {
      widget.classList.add('hidden');
    }
  } catch (err) {
    console.warn('Falha ao carregar alertas de validade:', err);
  }
}

// SPA Routing Navigation
function navigateTo(page) {
  activePage = page;
  
  // Update sidebar active state
  document.querySelectorAll('.sidebar-menu a').forEach(a => {
    if (a.getAttribute('data-page') === page) {
      a.classList.add('active');
    } else {
      a.classList.remove('active');
    }
  });

  const main = document.getElementById('main-content');
  main.innerHTML = `<div class="loading-spinner"><span class="material-symbols-rounded icon-spin">sync</span> Carregando informações...</div>`;

  // Render headers
  const titleMap = {
    dashboard: { title: 'Dashboard', sub: 'Visão operacional integrada' },
    clientes: { title: 'Clientes', sub: 'Cadastro e históricos permanentemente mantidos' },
    produtos: { title: 'Produtos', sub: 'Estoque físico, reservado e disponível por produto' },
    lotes: { title: 'Lotes & Validades', sub: 'Controle de validade por lote e alertas preventivos' },
    pedidos: { title: 'Pedidos & Vendas', sub: 'Criação de reservas de estoque e pagamentos' },
    financeiro: { title: 'Financeiro', sub: 'Liquidação de contas a receber e controle de inadimplências' },
    devolucoes: { title: 'Devoluções', sub: 'Processos estruturados e específicos de devolução' },
    relatorios: { title: 'Relatórios Gerenciais', sub: 'Vendas, estoques, finanças, cancelamentos e devoluções' },
    auditoria: { title: 'Auditoria & Logs', sub: 'Auditoria de dados modificados e registro de erros' }
  };

  const headerMeta = titleMap[page] || { title: 'ERP', sub: '' };
  document.getElementById('page-title').innerText = headerMeta.title;
  document.getElementById('page-subtitle').innerText = headerMeta.sub;

  // Dispatch renderer
  switch (page) {
    case 'dashboard': renderDashboard(); break;
    case 'clientes': renderClientes(); break;
    case 'produtos': renderProdutos(); break;
    case 'lotes': renderLotes(); break;
    case 'pedidos': renderPedidos(); break;
    case 'financeiro': renderFinanceiro(); break;
    case 'devolucoes': renderDevolucoes(); break;
    case 'relatorios': renderRelatorios(); break;
    case 'auditoria': renderAuditoria(); break;
    default: main.innerHTML = 'Página não encontrada.';
  }
}

// ----------------------------------------
// 1. RENDER DASHBOARD
// ----------------------------------------
async function renderDashboard() {
  const container = document.getElementById('main-content');
  try {
    // We aggregate stats from other reports to feed the dashboard
    const salesReport = await apiFetch('/relatorios/vendas');
    const stockReport = await apiFetch('/relatorios/estoque');
    const finReport = await apiFetch('/relatorios/financeiro');
    const lotesReport = await apiFetch('/relatorios/lotes');

    const totalVendas = salesReport.total_geral || 0;
    const totalPedidos = salesReport.total_pedidos || 0;
    const ticketMedio = salesReport.ticket_medio || 0;
    
    // Delinquency sum
    const delinquentSum = (finReport.resumo_contas || [])
      .filter(r => r.status === 'Vencido')
      .reduce((sum, r) => sum + r.total_valor, 0);

    const expiredLotsCount = (lotesReport.lotes_vencidos || []).length;
    const shortagesCount = (stockReport.alertas_estoque_minimo || []).length;

    let quickActionsHTML = '';
    if (currentUser.perfil === 'Administrador' || currentUser.perfil === 'Vendas') {
      quickActionsHTML += `
        <button class="btn-primary" onclick="openOrderModal()">
          <span class="material-symbols-rounded">shopping_cart</span> Novo Pedido
        </button>
        <button class="btn-secondary" onclick="openClientModal()">
          <span class="material-symbols-rounded">person_add</span> Novo Cliente
        </button>
      `;
    }
    if (currentUser.perfil === 'Administrador' || currentUser.perfil === 'Estoque') {
      quickActionsHTML += `
        <button class="btn-secondary" onclick="openLotModal()">
          <span class="material-symbols-rounded">add_box</span> Entrada de Lote
        </button>
      `;
    }
    if (currentUser.perfil === 'Administrador' || currentUser.perfil === 'Financeiro') {
      quickActionsHTML += `
        <button class="btn-secondary" onclick="triggerDelinquencySweep()">
          <span class="material-symbols-rounded">rule</span> Varredura de Vencidos
        </button>
      `;
    }

    container.innerHTML = `
      <!-- Stats Cards -->
      <div class="card-grid">
        <div class="card">
          <div class="card-title-row">
            <h3>Faturamento</h3>
            <div class="card-icon-box" style="color: var(--color-success)">
              <span class="material-symbols-rounded">monetization_on</span>
            </div>
          </div>
          <div class="card-value">R$ ${totalVendas.toFixed(2)}</div>
          <div class="card-subtitle">${totalPedidos} pedidos faturados</div>
        </div>

        <div class="card">
          <div class="card-title-row">
            <h3>Rupturas de Estoque</h3>
            <div class="card-icon-box" style="color: var(--color-danger)">
              <span class="material-symbols-rounded">warning</span>
            </div>
          </div>
          <div class="card-value">${shortagesCount}</div>
          <div class="card-subtitle">Produtos abaixo do mínimo</div>
        </div>

        <div class="card">
          <div class="card-title-row">
            <h3>Alertas de Lote</h3>
            <div class="card-icon-box" style="color: var(--color-warning)">
              <span class="material-symbols-rounded">hourglass_empty</span>
            </div>
          </div>
          <div class="card-value">${expiredLotsCount}</div>
          <div class="card-subtitle">Lotes vencidos no depósito</div>
        </div>

        <div class="card">
          <div class="card-title-row">
            <h3>Inadimplência</h3>
            <div class="card-icon-box" style="color: var(--color-finance)">
              <span class="material-symbols-rounded">assignment_late</span>
            </div>
          </div>
          <div class="card-value">R$ ${delinquentSum.toFixed(2)}</div>
          <div class="card-subtitle">Parcelas vencidas em aberto</div>
        </div>
      </div>

      <!-- Quick Actions and Welcome Block -->
      <div class="table-card" style="margin-bottom: 24px;">
        <div class="table-header-row">
          <h2>Ações Rápidas (${currentUser.perfil})</h2>
        </div>
        <div class="actions-cell" style="flex-wrap: wrap;">
          ${quickActionsHTML || '<p class="text-secondary">Nenhuma ação direta disponível para seu perfil.</p>'}
        </div>
      </div>

      <!-- Grid for secondary lists -->
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 24px;">
        <!-- Top Selling Products in Dashboard -->
        <div class="table-card">
          <div class="table-header-row">
            <h2>Mais Vendidos</h2>
          </div>
          <div class="table-responsive">
            <table>
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Produto</th>
                  <th>Quantidade</th>
                </tr>
              </thead>
              <tbody>
                ${(salesReport.produtos_mais_vendidos || []).slice(0, 5).map(p => `
                  <tr>
                    <td><code>${p.codigo}</code></td>
                    <td>${p.nome}</td>
                    <td><strong>${p.total_vendido}</strong></td>
                  </tr>
                `).join('') || '<tr><td colspan="3" class="text-muted">Nenhuma venda registrada.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Overdue installments list -->
        <div class="table-card">
          <div class="table-header-row">
            <h2>Cobranças Vencidas</h2>
          </div>
          <div class="table-responsive">
            <table>
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Vencimento</th>
                  <th>Valor</th>
                </tr>
              </thead>
              <tbody>
                ${(finReport.inadimplencia || []).slice(0, 5).map(cr => `
                  <tr>
                    <td>${cr.cliente_nome}</td>
                    <td>${new Date(cr.vencimento).toLocaleDateString('pt-BR')}</td>
                    <td class="badge-inactive">R$ ${cr.valor.toFixed(2)}</td>
                  </tr>
                `).join('') || '<tr><td colspan="3" class="text-muted">Nenhuma inadimplência encontrada.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

  } catch (err) {
    container.innerHTML = `
      <div class="form-alert danger">
        <span class="material-symbols-rounded">error</span>
        Não foi possível carregar as estatísticas do painel principal. Tente novamente mais tarde.
      </div>
    `;
  }
}

// ----------------------------------------
// 2. RENDER CLIENTES
// ----------------------------------------
async function renderClientes() {
  const container = document.getElementById('main-content');
  try {
    const clients = await apiFetch('/clientes');
    
    let actionsHeader = '';
    if (currentUser.perfil === 'Administrador' || currentUser.perfil === 'Vendas') {
      actionsHeader = `<button class="btn-primary" onclick="openClientModal()"><span class="material-symbols-rounded">person_add</span> Cadastrar Cliente</button>`;
    }

    container.innerHTML = `
      <div class="table-card">
        <div class="table-header-row">
          <h2>Listagem de Clientes</h2>
          ${actionsHeader}
        </div>
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Nome / Razão</th>
                <th>CPF / CNPJ</th>
                <th>Contato</th>
                <th>Cidade/UF</th>
                <th>Status</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              ${clients.map(c => `
                <tr>
                  <td><code>#${c.id}</code></td>
                  <td><strong>${c.nome}</strong></td>
                  <td><code>${c.cpf_cnpj}</code></td>
                  <td>${c.telefone || ''}<br><small class="text-muted">${c.email || ''}</small></td>
                  <td>${c.cidade || ''} - ${c.estado || ''}</td>
                  <td><span class="badge badge-${c.status.toLowerCase()}">${c.status}</span></td>
                  <td class="actions-cell">
                    <button class="btn-action" onclick="openClientModal(${c.id})"><span class="material-symbols-rounded">edit</span> Editar</button>
                    ${c.status === 'Ativo' ? `<button class="btn-action" style="color: var(--color-danger)" onclick="deleteClient(${c.id})"><span class="material-symbols-rounded">delete</span> Inativar</button>` : ''}
                  </td>
                </tr>
              `).join('') || '<tr><td colspan="7" class="text-muted">Nenhum cliente cadastrado.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="form-alert danger"><span class="material-symbols-rounded">error</span> Não foi possível carregar os clientes.</div>`;
  }
}

async function openClientModal(id = null) {
  let client = { nome: '', cpf_cnpj: '', telefone: '', email: '', endereco: '', cidade: '', estado: '', cep: '', observacoes: '', status: 'Ativo' };
  
  if (id) {
    try {
      client = await apiFetch(`/clientes/${id}`);
    } catch (err) {
      showNotification('Não foi possível carregar dados do cliente.', 'danger');
      return;
    }
  }

  showModal(
    id ? 'Editar Cliente' : 'Cadastrar Novo Cliente',
    `
      <form id="client-form" onsubmit="saveClient(event, ${id})">
        <div class="form-group">
          <label>Nome Completo / Razão Social *</label>
          <div class="input-wrapper">
            <span class="material-symbols-rounded">person</span>
            <input type="text" id="cli-nome" required value="${client.nome}">
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label>CPF / CNPJ *</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">badge</span>
              <input type="text" id="cli-cpf" required value="${client.cpf_cnpj}" placeholder="Apenas números e pontuações">
            </div>
          </div>
          <div class="form-group">
            <label>Telefone</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">phone</span>
              <input type="text" id="cli-fone" value="${client.telefone || ''}">
            </div>
          </div>
        </div>

        <div class="form-group">
          <label>E-mail</label>
          <div class="input-wrapper">
            <span class="material-symbols-rounded">mail</span>
            <input type="email" id="cli-email" value="${client.email || ''}">
          </div>
        </div>

        <div class="form-group">
          <label>Endereço Completo</label>
          <div class="input-wrapper">
            <span class="material-symbols-rounded">home</span>
            <input type="text" id="cli-end" value="${client.endereco || ''}">
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label>Cidade</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">location_city</span>
              <input type="text" id="cli-cid" value="${client.cidade || ''}">
            </div>
          </div>
          <div class="form-group">
            <label>Estado (UF)</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">map</span>
              <input type="text" id="cli-est" maxlength="2" value="${client.estado || ''}">
            </div>
          </div>
          <div class="form-group">
            <label>CEP</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">pin</span>
              <input type="text" id="cli-cep" value="${client.cep || ''}">
            </div>
          </div>
        </div>

        <div class="form-group">
          <label>Observações</label>
          <div class="input-wrapper">
            <span class="material-symbols-rounded">comment</span>
            <textarea id="cli-obs" rows="2" style="padding-left:14px;">${client.observacoes || ''}</textarea>
          </div>
        </div>

        ${id ? `
          <div class="form-group">
            <label>Status</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">toggle_off</span>
              <select id="cli-status" style="padding-left: 42px;">
                <option value="Ativo" ${client.status === 'Ativo' ? 'selected' : ''}>Ativo</option>
                <option value="Inativo" ${client.status === 'Inativo' ? 'selected' : ''}>Inativo</option>
              </select>
            </div>
          </div>
        ` : ''}

        <div class="actions-cell" style="justify-content: flex-end; margin-top:24px;">
          <button type="button" class="btn-secondary" onclick="closeModal()">Cancelar</button>
          <button type="submit" class="btn-primary">Salvar Cliente</button>
        </div>
      </form>
    `
  );
}

async function saveClient(e, id) {
  e.preventDefault();
  
  const payload = {
    nome: document.getElementById('cli-nome').value,
    cpf_cnpj: document.getElementById('cli-cpf').value,
    telefone: document.getElementById('cli-fone').value,
    email: document.getElementById('cli-email').value,
    endereco: document.getElementById('cli-end').value,
    cidade: document.getElementById('cli-cid').value,
    estado: document.getElementById('cli-est').value,
    cep: document.getElementById('cli-cep').value,
    observacoes: document.getElementById('cli-obs').value
  };

  if (id) {
    payload.status = document.getElementById('cli-status').value;
  }

  try {
    const method = id ? 'PUT' : 'POST';
    const endpoint = id ? `/clientes/${id}` : '/clientes';
    
    await apiFetch(endpoint, {
      method,
      body: JSON.stringify(payload)
    });

    showNotification(id ? 'Cliente atualizado!' : 'Cliente cadastrado com sucesso!', 'success');
    closeModal();
    renderClientes();
  } catch (err) {
    showNotification(err.message || 'Não foi possível concluir a operação. Tente novamente.', 'danger');
  }
}

async function deleteClient(id) {
  if (confirm('Deseja inativar este cliente? (Exclusão Lógica)')) {
    try {
      await apiFetch(`/clientes/${id}`, { method: 'DELETE' });
      showNotification('Cliente inativado.', 'success');
      renderClientes();
    } catch (err) {
      showNotification('Não foi possível concluir a operação. Tente novamente.', 'danger');
    }
  }
}

// ----------------------------------------
// 3. RENDER PRODUTOS
// ----------------------------------------
async function renderProdutos() {
  const container = document.getElementById('main-content');
  try {
    const products = await apiFetch('/produtos');
    
    let actionsHeader = '';
    if (currentUser.perfil === 'Administrador' || currentUser.perfil === 'Estoque') {
      actionsHeader = `<button class="btn-primary" onclick="openProductModal()"><span class="material-symbols-rounded">add_circle</span> Cadastrar Produto</button>`;
    }

    container.innerHTML = `
      <div class="table-card">
        <div class="table-header-row">
          <h2>Catálogo de Produtos e Níveis de Estoque</h2>
          ${actionsHeader}
        </div>
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Código</th>
                <th>Nome / Descrição</th>
                <th>Categoria</th>
                <th>Preços (Custo/Venda)</th>
                <th>Estoque Físico</th>
                <th>Estoque Reservado</th>
                <th>Disponível</th>
                <th>Estoque Mín.</th>
                <th>Status</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              ${products.map(p => {
                const underStock = p.estoque_disponivel < p.estoque_minimo;
                return `
                  <tr style="${underStock && p.status === 'Ativo' ? 'background: rgba(239, 68, 68, 0.04);' : ''}">
                    <td><code>${p.codigo}</code><br><small class="text-muted">${p.codigo_barras || ''}</small></td>
                    <td><strong>${p.nome}</strong><br><small class="text-secondary">${p.descricao || ''}</small></td>
                    <td>${p.categoria || ''}</td>
                    <td>Custo: R$ ${p.preco_custo.toFixed(2)}<br>Venda: <strong>R$ ${p.preco_venda.toFixed(2)}</strong></td>
                    <td><strong>${p.estoque_fisico}</strong></td>
                    <td class="badge-aberto"><strong>${p.estoque_reservado}</strong></td>
                    <td><strong class="${underStock ? 'badge-inactive' : 'badge-active'}">${p.estoque_disponivel}</strong></td>
                    <td>${p.estoque_minimo}</td>
                    <td><span class="badge badge-${p.status.toLowerCase()}">${p.status}</span></td>
                    <td class="actions-cell">
                      <button class="btn-action" onclick="openProductModal(${p.id})"><span class="material-symbols-rounded">edit</span></button>
                      <button class="btn-action" style="color: var(--color-danger)" onclick="deleteProduct(${p.id})"><span class="material-symbols-rounded">delete</span></button>
                    </td>
                  </tr>
                `;
              }).join('') || '<tr><td colspan="10" class="text-muted">Nenhum produto cadastrado.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="form-alert danger"><span class="material-symbols-rounded">error</span> Não foi possível carregar os produtos.</div>`;
  }
}

async function openProductModal(id = null) {
  let prod = { codigo: '', codigo_barras: '', nome: '', descricao: '', categoria: '', unidade: '', preco_custo: 0, preco_venda: 0, estoque_minimo: 0, status: 'Ativo' };
  
  if (id) {
    try {
      prod = await apiFetch(`/produtos/${id}`);
    } catch (err) {
      showNotification('Não foi possível carregar produto.', 'danger');
      return;
    }
  }

  showModal(
    id ? 'Editar Produto' : 'Cadastrar Novo Produto',
    `
      <form id="product-form" onsubmit="saveProduct(event, ${id})">
        <div class="form-row">
          <div class="form-group">
            <label>Código Interno *</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">tag</span>
              <input type="text" id="prod-cod" required value="${prod.codigo}" placeholder="Ex: ARR001">
            </div>
          </div>
          <div class="form-group">
            <label>Código de Barras</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">barcode</span>
              <input type="text" id="prod-bar" value="${prod.codigo_barras || ''}" placeholder="EAN13">
            </div>
          </div>
        </div>

        <div class="form-group">
          <label>Nome do Produto *</label>
          <div class="input-wrapper">
            <span class="material-symbols-rounded">inventory_2</span>
            <input type="text" id="prod-nome" required value="${prod.nome}" placeholder="Ex: Arroz Agulhinha 5kg">
          </div>
        </div>

        <div class="form-group">
          <label>Descrição</label>
          <div class="input-wrapper">
            <span class="material-symbols-rounded">description</span>
            <input type="text" id="prod-desc" value="${prod.descricao || ''}">
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label>Categoria</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">category</span>
              <input type="text" id="prod-cat" value="${prod.categoria || ''}" placeholder="Alimentos, Bebidas...">
            </div>
          </div>
          <div class="form-group">
            <label>Unidade de Medida</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">square_foot</span>
              <input type="text" id="prod-uni" value="${prod.unidade || ''}" placeholder="Ex: Fardo 6x5kg, Unidade">
            </div>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label>Preço Custo (R$) *</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">payments</span>
              <input type="number" step="0.01" id="prod-custo" required value="${prod.preco_custo}">
            </div>
          </div>
          <div class="form-group">
            <label>Preço Venda (R$) *</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">sell</span>
              <input type="number" step="0.01" id="prod-venda" required value="${prod.preco_venda}">
            </div>
          </div>
          <div class="form-group">
            <label>Estoque Mínimo *</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">vertical_align_bottom</span>
              <input type="number" id="prod-min" required value="${prod.estoque_minimo}">
            </div>
          </div>
        </div>

        ${id ? `
          <div class="form-group">
            <label>Status</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">toggle_off</span>
              <select id="prod-status" style="padding-left: 42px;">
                <option value="Ativo" ${prod.status === 'Ativo' ? 'selected' : ''}>Ativo</option>
                <option value="Inativo" ${prod.status === 'Inativo' ? 'selected' : ''}>Inativo</option>
              </select>
            </div>
          </div>
        ` : ''}

        <div class="actions-cell" style="justify-content: flex-end; margin-top:24px;">
          <button type="button" class="btn-secondary" onclick="closeModal()">Cancelar</button>
          <button type="submit" class="btn-primary">Salvar Produto</button>
        </div>
      </form>
    `
  );
}

async function saveProduct(e, id) {
  e.preventDefault();
  
  const payload = {
    codigo: document.getElementById('prod-cod').value,
    codigo_barras: document.getElementById('prod-bar').value,
    nome: document.getElementById('prod-nome').value,
    descricao: document.getElementById('prod-desc').value,
    categoria: document.getElementById('prod-cat').value,
    unidade: document.getElementById('prod-uni').value,
    preco_custo: parseFloat(document.getElementById('prod-custo').value),
    preco_venda: parseFloat(document.getElementById('prod-venda').value),
    estoque_minimo: parseInt(document.getElementById('prod-min').value)
  };

  if (id) {
    payload.status = document.getElementById('prod-status').value;
  }

  try {
    const method = id ? 'PUT' : 'POST';
    const endpoint = id ? `/produtos/${id}` : '/produtos';

    await apiFetch(endpoint, {
      method,
      body: JSON.stringify(payload)
    });

    showNotification(id ? 'Produto atualizado!' : 'Produto cadastrado com sucesso!', 'success');
    closeModal();
    renderProdutos();
  } catch (err) {
    showNotification(err.message || 'Não foi possível concluir a operação. Tente novamente.', 'danger');
  }
}

async function deleteProduct(id) {
  if (confirm('Deseja excluir ou inativar este produto?')) {
    try {
      const data = await apiFetch(`/produtos/${id}`, { method: 'DELETE' });
      showNotification(data.message || 'Produto excluído.', 'success');
      renderProdutos();
    } catch (err) {
      if (err.message && err.message.includes('não pode ser excluído')) {
        // Automatically inactivated due to stock movement check
        showNotification('Produto inativado (possui movimentações registradas).', 'warning');
        renderProdutos();
      } else {
        showNotification(err.message || 'Não foi possível concluir a operação. Tente novamente.', 'danger');
      }
    }
  }
}

// ----------------------------------------
// 4. RENDER LOTES & VALIDADES
// ----------------------------------------
async function renderLotes() {
  const container = document.getElementById('main-content');
  try {
    const lots = await apiFetch('/lotes');
    
    let actionsHeader = '';
    if (currentUser.perfil === 'Administrador' || currentUser.perfil === 'Estoque') {
      actionsHeader = `
        <button class="btn-secondary" onclick="openAjusteModal()"><span class="material-symbols-rounded">tune</span> Ajuste Manual</button>
        <button class="btn-primary" onclick="openLotModal()"><span class="material-symbols-rounded">add_box</span> Entrada de Lote</button>
      `;
    }

    container.innerHTML = `
      <div class="table-card">
        <div class="table-header-row">
          <h2>Controle de Validades por Lote</h2>
          <div class="actions-cell">${actionsHeader}</div>
        </div>
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Lote</th>
                <th>Produto</th>
                <th>Validade</th>
                <th>Físico</th>
                <th>Reservado</th>
                <th>Disponível</th>
                <th>Status Lote</th>
                <th>Alerta Expirar</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              ${lots.map(l => {
                let badgeClass = 'badge-active';
                if (l.status === 'Vencido' || l.status === 'Bloqueado') badgeClass = 'badge-inactive';
                else if (l.status === 'Esgotado') badgeClass = 'badge-esgotado';
                
                let alertBadge = '<span class="badge badge-active">Lote Ok</span>';
                if (l.alerta_nivel === 'danger') alertBadge = `<span class="badge badge-inactive">${l.alerta_vencimento}</span>`;
                else if (l.alerta_nivel === 'warning') alertBadge = `<span class="badge badge-aberto">${l.alerta_vencimento}</span>`;
                else if (l.alerta_nivel === 'info') alertBadge = `<span class="badge" style="background:rgba(59,130,246,0.1); color:#3B82F6; border:1px solid rgba(59,130,246,0.2);">${l.alerta_vencimento}</span>`;

                return `
                  <tr>
                    <td><code>${l.numero_lote}</code></td>
                    <td><strong>${l.produto_nome}</strong><br><small class="text-muted">Cod: ${l.produto_codigo}</small></td>
                    <td><strong>${new Date(l.data_validade).toLocaleDateString('pt-BR')}</strong><br><small class="text-muted">Fab: ${l.data_fabricacao ? new Date(l.data_fabricacao).toLocaleDateString('pt-BR') : 'N/I'}</small></td>
                    <td><strong>${l.quantidade}</strong></td>
                    <td class="badge-aberto"><strong>${l.reservado}</strong></td>
                    <td><strong class="${l.quantidade_disponivel === 0 ? 'text-muted' : 'text-primary'}">${l.quantidade_disponivel}</strong></td>
                    <td><span class="badge ${badgeClass}">${l.status}</span></td>
                    <td>${alertBadge}</td>
                    <td class="actions-cell">
                      <button class="btn-action" onclick="openLotModal(${l.id})"><span class="material-symbols-rounded">edit</span></button>
                    </td>
                  </tr>
                `;
              }).join('') || '<tr><td colspan="9" class="text-muted">Nenhum lote registrado.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="form-alert danger"><span class="material-symbols-rounded">error</span> Não foi possível carregar os lotes.</div>`;
  }
}

async function openLotModal(id = null) {
  let lot = { produto_id: '', numero_lote: '', data_fabricacao: '', data_validade: '', quantidade: 0, status: 'Ativo' };
  let products = [];

  try {
    products = await apiFetch('/produtos?activeOnly=true');
  } catch (err) {
    showNotification('Falha ao carregar produtos ativos.', 'danger');
    return;
  }

  if (id) {
    try {
      const lots = await apiFetch('/lotes');
      lot = lots.find(l => l.id === id);
    } catch (err) {
      showNotification('Não foi possível carregar lote.', 'danger');
      return;
    }
  }

  showModal(
    id ? 'Editar Lote' : 'Entrada de Mercadoria / Novo Lote',
    `
      <form id="lot-form" onsubmit="saveLot(event, ${id})">
        <div class="form-group">
          <label>Produto Selecionado *</label>
          <div class="input-wrapper">
            <span class="material-symbols-rounded">inventory_2</span>
            <select id="lot-prod" required ${id ? 'disabled' : ''} style="padding-left: 42px;">
              <option value="">Selecione o produto...</option>
              ${products.map(p => `
                <option value="${p.id}" ${lot.produto_id === p.id ? 'selected' : ''}>${p.nome} (${p.codigo})</option>
              `).join('')}
            </select>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label>Número do Lote *</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">tag</span>
              <input type="text" id="lot-num" required value="${lot.numero_lote}" placeholder="Ex: LOT-2026-A">
            </div>
          </div>
          <div class="form-group">
            <label>Quantidade Física Inicial *</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">unarchive</span>
              <input type="number" id="lot-qtd" required value="${lot.quantidade}" ${id ? 'disabled' : ''}>
            </div>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label>Data de Fabricação</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">calendar_today</span>
              <input type="date" id="lot-fab" value="${lot.data_fabricacao || ''}">
            </div>
          </div>
          <div class="form-group">
            <label>Data de Validade *</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">event_busy</span>
              <input type="date" id="lot-val" required value="${lot.data_validade}">
            </div>
          </div>
        </div>

        ${id ? `
          <div class="form-group">
            <label>Status do Lote</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">toggle_off</span>
              <select id="lot-status" style="padding-left: 42px;">
                <option value="Ativo" ${lot.status === 'Ativo' ? 'selected' : ''}>Ativo</option>
                <option value="Bloqueado" ${lot.status === 'Bloqueado' ? 'selected' : ''}>Bloqueado</option>
                <option value="Vencido" ${lot.status === 'Vencido' ? 'selected' : ''}>Vencido</option>
                <option value="Esgotado" ${lot.status === 'Esgotado' ? 'selected' : ''}>Esgotado</option>
              </select>
            </div>
          </div>
        ` : ''}

        <div class="actions-cell" style="justify-content: flex-end; margin-top:24px;">
          <button type="button" class="btn-secondary" onclick="closeModal()">Cancelar</button>
          <button type="submit" class="btn-primary">Salvar Entrada</button>
        </div>
      </form>
    `
  );
}

async function saveLot(e, id) {
  e.preventDefault();
  
  const payload = {
    numero_lote: document.getElementById('lot-num').value,
    data_fabricacao: document.getElementById('lot-fab').value,
    data_validade: document.getElementById('lot-val').value
  };

  if (!id) {
    payload.produto_id = parseInt(document.getElementById('lot-prod').value);
    payload.quantidade = parseInt(document.getElementById('lot-qtd').value);
  } else {
    payload.status = document.getElementById('lot-status').value;
  }

  try {
    const method = id ? 'PUT' : 'POST';
    const endpoint = id ? `/lotes/${id}` : '/lotes';

    await apiFetch(endpoint, {
      method,
      body: JSON.stringify(payload)
    });

    showNotification(id ? 'Lote atualizado!' : 'Lote de estoque criado!', 'success');
    closeModal();
    loadExpiryAlertsCount();
    renderLotes();
  } catch (err) {
    showNotification(err.message || 'Não foi possível concluir a operação. Tente novamente.', 'danger');
  }
}

async function openAjusteModal() {
  let lots = [];
  try {
    lots = await apiFetch('/lotes');
  } catch (err) {
    showNotification('Falha ao carregar lotes.', 'danger');
    return;
  }

  showModal(
    'Ajuste Manual de Estoque (Estoquista/Admin)',
    `
      <form id="ajuste-form" onsubmit="saveAjuste(event)">
        <div class="form-group">
          <label>Lote de Destino *</label>
          <div class="input-wrapper">
            <span class="material-symbols-rounded">qr_code_2</span>
            <select id="aju-lote" required style="padding-left: 42px;">
              <option value="">Selecione o lote...</option>
              ${lots.map(l => `
                <option value="${l.id}">${l.produto_nome} - Lote: ${l.numero_lote} (Disponível: ${l.quantidade_disponivel})</option>
              `).join('')}
            </select>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label>Tipo de Ajuste *</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">swap_horiz</span>
              <select id="aju-tipo" required style="padding-left: 42px;">
                <option value="Entrada">Entrada (Adicionar estoque físico)</option>
                <option value="Saída">Saída (Remover do estoque disponível)</option>
                <option value="Perda">Perda (Remover e baixar do físico)</option>
                <option value="Produto Vencido">Bloquear Lote (Produto Vencido)</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label>Quantidade a Ajustar *</label>
            <div class="input-wrapper">
              <span class="material-symbols-rounded">tune</span>
              <input type="number" id="aju-qtd" required min="1" value="1">
            </div>
          </div>
        </div>

        <div class="form-group">
          <label>Observação / Justificativa *</label>
          <div class="input-wrapper">
            <span class="material-symbols-rounded">comment</span>
            <input type="text" id="aju-obs" required placeholder="Ex: Inventário anual rotativo">
          </div>
        </div>

        <div class="actions-cell" style="justify-content: flex-end; margin-top:24px;">
          <button type="button" class="btn-secondary" onclick="closeModal()">Cancelar</button>
          <button type="submit" class="btn-primary">Salvar Ajuste</button>
        </div>
      </form>
    `
  );
}

async function saveAjuste(e) {
  e.preventDefault();

  const payload = {
    lote_id: parseInt(document.getElementById('aju-lote').value),
    tipo_movimentacao: document.getElementById('aju-tipo').value,
    quantidade: parseInt(document.getElementById('aju-qtd').value),
    observacao: document.getElementById('aju-obs').value
  };

  try {
    await apiFetch('/movimentacoes/ajuste', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    showNotification('Ajuste de estoque efetuado!', 'success');
    closeModal();
    renderLotes();
  } catch (err) {
    showNotification(err.message || 'Não foi possível concluir a operação. Tente novamente.', 'danger');
  }
}

// ----------------------------------------
// 5. RENDER PEDIDOS / VENDAS
// ----------------------------------------
async function renderPedidos() {
  const container = document.getElementById('main-content');
  try {
    const orders = await apiFetch('/pedidos');
    
    let actionsHeader = '';
    if (currentUser.perfil === 'Administrador' || currentUser.perfil === 'Vendas') {
      actionsHeader = `<button class="btn-primary" onclick="openOrderModal()"><span class="material-symbols-rounded">shopping_cart</span> Novo Pedido</button>`;
    }

    container.innerHTML = `
      <div class="table-card">
        <div class="table-header-row">
          <h2>Lista de Pedidos e Reservas</h2>
          ${actionsHeader}
        </div>
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Número</th>
                <th>Cliente</th>
                <th>Data</th>
                <th>Vendedor</th>
                <th>Valor Total</th>
                <th>Status</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              ${orders.map(o => {
                let badgeClass = 'badge-active';
                if (o.status === 'Pago' || o.status === 'Concluído') badgeClass = 'badge-pago';
                else if (o.status === 'Reservado' || o.status === 'Aguardando Pagamento') badgeClass = 'badge-reservado';
                else if (o.status === 'Cancelado') badgeClass = 'badge-inactive';
                else if (o.status === 'Inadimplente') badgeClass = 'badge-inadimplente';

                return `
                  <tr>
                    <td><code>${o.numero_pedido}</code></td>
                    <td><strong>${o.cliente_nome}</strong></td>
                    <td>${new Date(o.data_criacao).toLocaleString('pt-BR')}</td>
                    <td>${o.vendedor_nome}</td>
                    <td><strong>R$ ${o.valor_total.toFixed(2)}</strong></td>
                    <td><span class="badge ${badgeClass}">${o.status}</span></td>
                    <td class="actions-cell">
                      <button class="btn-action" onclick="viewOrderDetails(${o.id})"><span class="material-symbols-rounded">visibility</span> Detalhes</button>
                      ${['Reservado', 'Aguardando Pagamento', 'Rascunho'].includes(o.status) ? `
                        <button class="btn-action" style="color:var(--color-danger)" onclick="cancelOrder(${o.id})"><span class="material-symbols-rounded">cancel</span> Cancelar</button>
                      ` : ''}
                    </td>
                  </tr>
                `;
              }).join('') || '<tr><td colspan="7" class="text-muted">Nenhum pedido efetuado.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="form-alert danger"><span class="material-symbols-rounded">error</span> Não foi possível carregar os pedidos.</div>`;
  }
}

async function viewOrderDetails(id) {
  try {
    const details = await apiFetch(`/pedidos/${id}`);
    const { order, items, payments, receivables } = details;

    showModal(
      `Detalhes do Pedido ${order.numero_pedido}`,
      `
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:16px; margin-bottom:20px; font-size:13px;">
          <div>
            <p><strong>Cliente:</strong> ${order.cliente_nome}</p>
            <p><strong>CPF/CNPJ:</strong> ${order.cliente_cpf_cnpj}</p>
            <p><strong>Vendedor:</strong> ${order.vendedor_nome}</p>
            <p><strong>Data de Emissão:</strong> ${new Date(order.data_criacao).toLocaleString('pt-BR')}</p>
          </div>
          <div>
            <p><strong>Valor Total:</strong> R$ ${order.valor_total.toFixed(2)}</p>
            <p><strong>Status Operacional:</strong> <span class="badge">${order.status}</span></p>
            ${order.data_reserva ? `<p><strong>Reserva Criada em:</strong> ${new Date(order.data_reserva).toLocaleString('pt-BR')}</p>` : ''}
          </div>
        </div>

        <h4 style="margin-bottom:10px;">Itens do Pedido</h4>
        <div class="table-responsive" style="margin-bottom:20px;">
          <table>
            <thead>
              <tr>
                <th>Código</th>
                <th>Produto</th>
                <th>Lote</th>
                <th>Qtd</th>
                <th>Preço Unitário</th>
                <th>Subtotal</th>
              </tr>
            </thead>
            <tbody>
              ${items.map(i => `
                <tr>
                  <td><code>${i.produto_codigo}</code></td>
                  <td>${i.produto_nome}</td>
                  <td><code>${i.numero_lote}</code></td>
                  <td>${i.quantidade}</td>
                  <td>R$ ${i.preco_unitario.toFixed(2)}</td>
                  <td><strong>R$ ${(i.quantidade * i.preco_unitario).toFixed(2)}</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <div style="display:grid; grid-template-columns:1fr 1fr; gap:16px;">
          <div>
            <h4 style="margin-bottom:10px;">Pagamentos Efetuados</h4>
            <ul>
              ${payments.map(p => `
                <li>${p.forma_pagamento}: <strong>R$ ${p.valor.toFixed(2)}</strong></li>
              `).join('') || '<li class="text-muted">Nenhum pagamento registrado diretamente nesta venda.</li>'}
            </ul>
          </div>
          <div>
            <h4 style="margin-bottom:10px;">Parcelas Financeiras (Contas a Receber)</h4>
            <ul>
              ${receivables.map(r => `
                <li>
                  Parcela ${r.parcela} - Venc: ${new Date(r.vencimento).toLocaleDateString('pt-BR')} 
                  - Valor: <strong>R$ ${r.valor.toFixed(2)}</strong> 
                  - Status: <span class="badge">${r.status}</span>
                </li>
              `).join('') || '<li class="text-muted">Nenhum lançamento no a receber.</li>'}
            </ul>
          </div>
        </div>

        <div class="actions-cell" style="justify-content:flex-end; margin-top:24px;">
          <button type="button" class="btn-primary" onclick="closeModal()">Fechar Detalhes</button>
        </div>
      `,
      true // large layout modal
    );

  } catch (err) {
    showNotification('Falha ao carregar detalhes do pedido.', 'danger');
  }
}

async function cancelOrder(id) {
  const motivo = prompt('Por favor, informe a justificativa de cancelamento do pedido:');
  if (motivo !== null) {
    try {
      await apiFetch(`/pedidos/${id}/cancelar`, {
        method: 'POST',
        body: JSON.stringify({ motivo })
      });
      showNotification('Pedido cancelado e reserva devolvida.', 'success');
      renderPedidos();
    } catch (err) {
      showNotification(err.message || 'Não foi possível concluir a operação. Tente novamente.', 'danger');
    }
  }
}

// Global scope arrays for Order creation builder
let orderItemsBuilder = [];
let orderTotalValue = 0;
let availableLotsMap = [];

async function openOrderModal() {
  orderItemsBuilder = [];
  orderTotalValue = 0;
  
  let clients = [];
  let lots = [];

  try {
    clients = await apiFetch('/clientes?activeOnly=true');
    lots = await apiFetch('/lotes');
    availableLotsMap = lots.filter(l => l.status === 'Ativo' && l.quantidade_disponivel > 0);
  } catch (err) {
    showNotification('Falha ao carregar clientes ou lotes ativos.', 'danger');
    return;
  }

  showModal(
    'Criar Novo Pedido de Venda',
    `
      <div class="form-group">
        <label>Cliente Solicitante *</label>
        <div class="input-wrapper">
          <span class="material-symbols-rounded">person</span>
          <select id="ord-client" required style="padding-left: 42px;">
            <option value="">Selecione o cliente...</option>
            ${clients.map(c => `<option value="${c.id}">${c.nome} (${c.cpf_cnpj})</option>`).join('')}
          </select>
        </div>
      </div>

      <!-- Items Builder Box -->
      <div class="builder-box">
        <h4 style="margin-bottom:12px;">Composição dos Itens</h4>
        <div class="builder-header">
          <div>Lote / Produto</div>
          <div>Preço Unitário (R$)</div>
          <div>Disponível</div>
          <div>Quantidade</div>
          <div></div>
        </div>
        <div id="order-items-rows">
          <!-- Rows added dynamically -->
        </div>
        <button class="btn-action" onclick="addOrderItemRow()" style="margin-top:10px;">
          <span class="material-symbols-rounded">add</span> Adicionar Item
        </button>
      </div>

      <!-- Financial / Payment Terms -->
      <div class="table-card" style="padding:16px;">
        <h4 style="margin-bottom:12px;">Faturamento / Condições de Pagamento</h4>
        <div class="form-group">
          <label>Forma de Faturamento *</label>
          <div class="input-wrapper">
            <span class="material-symbols-rounded">credit_card</span>
            <select id="ord-fat-type" onchange="toggleOrderFaturamentoUI()" style="padding-left: 42px;">
              <option value="reserva">Apenas Reservar (Faturar depois)</option>
              <option value="imediato">Liquidado à Vista (PIX / Dinheiro / Cartão)</option>
              <option value="prazo">Boleto / Faturamento a Prazo (Parcelado)</option>
            </select>
          </div>
        </div>

        <!-- Cash Payment Section -->
        <div id="ord-fat-cash-ui" class="hidden">
          <div class="form-row">
            <div class="form-group">
              <label>Forma de Recebimento</label>
              <div class="input-wrapper">
                <span class="material-symbols-rounded">payments</span>
                <select id="ord-cash-method" style="padding-left: 42px;">
                  <option value="PIX">PIX</option>
                  <option value="Dinheiro">Dinheiro</option>
                  <option value="Cartão">Cartão</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        <!-- Term Payment Section -->
        <div id="ord-fat-term-ui" class="hidden">
          <div class="form-row">
            <div class="form-group">
              <label>Número de Parcelas</label>
              <div class="input-wrapper">
                <span class="material-symbols-rounded">pin</span>
                <select id="ord-term-installments" onchange="generateInstallmentDuesUI()" style="padding-left: 42px;">
                  <option value="1">1 Parcela</option>
                  <option value="2">2 Parcelas</option>
                  <option value="3">3 Parcelas</option>
                  <option value="4">4 Parcelas</option>
                </select>
              </div>
            </div>
          </div>
          <div id="ord-term-dues-ui" style="margin-top:10px; display:grid; gap:10px;">
            <!-- Due Dates Rendered Dynamically -->
          </div>
        </div>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; margin-top:24px;">
        <div>
          <span style="font-size:14px; color:var(--text-secondary);">Valor Total do Pedido:</span><br>
          <strong style="font-size:22px; color:var(--color-success);" id="ord-total-label">R$ 0,00</strong>
        </div>
        <div class="actions-cell">
          <button type="button" class="btn-secondary" onclick="closeModal()">Cancelar</button>
          <button type="button" class="btn-primary" onclick="submitOrder()">Salvar Pedido & Reservar</button>
        </div>
      </div>
    `,
    true // Large layout modal
  );

  // Add initial row
  addOrderItemRow();
}

function addOrderItemRow() {
  const container = document.getElementById('order-items-rows');
  const index = orderItemsBuilder.length;

  const row = document.createElement('div');
  row.className = 'builder-row';
  row.id = `order-item-row-${index}`;
  
  row.innerHTML = `
    <div>
      <select class="item-lote-select w-100" style="padding: 8px 12px; background: rgba(31, 41, 55, 0.5); border: 1px solid var(--border-color); border-radius: 6px; color:#fff;" onchange="updateOrderItemMeta(${index})">
        <option value="">Selecione...</option>
        ${availableLotsMap.map(l => `<option value="${l.id}">${l.produto_nome} (Lote: ${l.numero_lote})</option>`).join('')}
      </select>
    </div>
    <div>
      <input type="number" step="0.01" class="item-price-input w-100" style="padding: 8px 12px; background: rgba(31, 41, 55, 0.5); border: 1px solid var(--border-color); border-radius: 6px; color:#fff;" onchange="calculateOrderTotal()" onkeyup="calculateOrderTotal()">
    </div>
    <div class="item-avail-label text-muted" style="text-align:center;">0</div>
    <div>
      <input type="number" class="item-qty-input w-100" style="padding: 8px 12px; background: rgba(31, 41, 55, 0.5); border: 1px solid var(--border-color); border-radius: 6px; color:#fff;" min="1" value="1" onchange="calculateOrderTotal()" onkeyup="calculateOrderTotal()">
    </div>
    <div>
      <button type="button" class="btn-action w-100" style="color:var(--color-danger); padding:8px 0;" onclick="removeOrderItemRow(${index})">
        <span class="material-symbols-rounded">delete</span>
      </button>
    </div>
  `;

  container.appendChild(row);
  orderItemsBuilder.push({ index, lotId: null, price: 0, qty: 1 });
}

function removeOrderItemRow(index) {
  const row = document.getElementById(`order-item-row-${index}`);
  if (row) row.remove();
  
  // Set null in builder array so we skip it on submit
  orderItemsBuilder[index] = null;
  calculateOrderTotal();
}

function updateOrderItemMeta(index) {
  const row = document.getElementById(`order-item-row-${index}`);
  const lotSelect = row.querySelector('.item-lote-select');
  const priceInput = row.querySelector('.item-price-input');
  const availLabel = row.querySelector('.item-avail-label');

  const selectedLotId = parseInt(lotSelect.value);
  if (!selectedLotId) {
    priceInput.value = '';
    availLabel.innerText = '0';
    if (orderItemsBuilder[index]) {
      orderItemsBuilder[index].lotId = null;
      orderItemsBuilder[index].price = 0;
    }
    calculateOrderTotal();
    return;
  }

  const lot = availableLotsMap.find(l => l.id === selectedLotId);
  if (lot) {
    priceInput.value = lot.preco_venda.toFixed(2);
    availLabel.innerText = lot.quantidade_disponivel;
    
    if (orderItemsBuilder[index]) {
      orderItemsBuilder[index].lotId = selectedLotId;
      orderItemsBuilder[index].prodId = lot.produto_id;
      orderItemsBuilder[index].price = lot.preco_venda;
    }
  }

  calculateOrderTotal();
}

function calculateOrderTotal() {
  orderTotalValue = 0;
  
  orderItemsBuilder.forEach((item, index) => {
    if (!item) return;

    const row = document.getElementById(`order-item-row-${index}`);
    if (row) {
      const priceVal = parseFloat(row.querySelector('.item-price-input').value) || 0;
      const qtyVal = parseInt(row.querySelector('.item-qty-input').value) || 0;
      
      item.price = priceVal;
      item.qty = qtyVal;
      orderTotalValue += priceVal * qtyVal;
    }
  });

  document.getElementById('ord-total-label').innerText = `R$ ${orderTotalValue.toFixed(2)}`;
  
  // Refresh installment plans if the prazo section is active
  if (document.getElementById('ord-fat-type').value === 'prazo') {
    generateInstallmentDuesUI();
  }
}

function toggleOrderFaturamentoUI() {
  const fatType = document.getElementById('ord-fat-type').value;
  const cashUI = document.getElementById('ord-fat-cash-ui');
  const termUI = document.getElementById('ord-fat-term-ui');

  if (fatType === 'imediato') {
    cashUI.classList.remove('hidden');
    termUI.classList.add('hidden');
  } else if (fatType === 'prazo') {
    cashUI.classList.add('hidden');
    termUI.classList.remove('hidden');
    generateInstallmentDuesUI();
  } else {
    cashUI.classList.add('hidden');
    termUI.classList.add('hidden');
  }
}

function generateInstallmentDuesUI() {
  const duesUI = document.getElementById('ord-term-dues-ui');
  const qtyInstallments = parseInt(document.getElementById('ord-term-installments').value);
  
  duesUI.innerHTML = '';

  const portion = orderTotalValue / qtyInstallments;
  const today = new Date();

  for (let i = 1; i <= qtyInstallments; i++) {
    // Generate dates offset by 30 days
    const dueDate = new Date();
    dueDate.setDate(today.getDate() + (30 * i));
    const dateStr = dueDate.toISOString().split('T')[0];

    const row = document.createElement('div');
    row.style = 'display:flex; justify-content:space-between; align-items:center; background:rgba(255,255,255,0.01); border:1px solid var(--border-color); padding:8px 12px; border-radius:6px;';
    row.innerHTML = `
      <div style="font-size:12px;">Parcela ${i}: <strong>R$ ${portion.toFixed(2)}</strong></div>
      <div>
        <input type="date" class="installment-due-date" data-val="${portion}" value="${dateStr}" style="padding:4px 8px; font-size:12px; background:rgba(31,41,55,0.5); border:1px solid var(--border-color); border-radius:4px; color:#fff;">
      </div>
    `;
    duesUI.appendChild(row);
  }
}

async function submitOrder() {
  const clientId = parseInt(document.getElementById('ord-client').value);
  if (!clientId) {
    showNotification('Selecione o cliente do pedido.', 'danger');
    return;
  }

  // Filter items
  const finalItems = [];
  let validationError = null;

  orderItemsBuilder.forEach((item, index) => {
    if (!item) return;

    if (!item.lotId) {
      validationError = 'Selecione o lote de todos os itens.';
      return;
    }

    const row = document.getElementById(`order-item-row-${index}`);
    const lot = availableLotsMap.find(l => l.id === item.lotId);

    if (item.qty > lot.quantidade_disponivel) {
      validationError = `Quantidade solicitada (${item.qty}) do lote ${lot.numero_lote} excede o limite disponível (${lot.quantidade_disponivel}).`;
      return;
    }

    finalItems.push({
      produto_id: item.prodId,
      lote_id: item.lotId,
      quantidade: item.qty,
      preco_unitario: item.price
    });
  });

  if (validationError) {
    showNotification(validationError, 'danger');
    return;
  }

  if (finalItems.length === 0) {
    showNotification('O pedido deve conter pelo menos 1 item.', 'danger');
    return;
  }

  const payload = {
    cliente_id: clientId,
    items: finalItems
  };

  const fatType = document.getElementById('ord-fat-type').value;

  if (fatType === 'imediato') {
    const cashMethod = document.getElementById('ord-cash-method').value;
    payload.pagamentos = [
      { forma_pagamento: cashMethod, valor: orderTotalValue }
    ];
  } else if (fatType === 'prazo') {
    const dateInputs = document.querySelectorAll('.installment-due-date');
    const parcelas = [];
    dateInputs.forEach(input => {
      parcelas.push({
        vencimento: input.value,
        valor: parseFloat(input.getAttribute('data-val'))
      });
    });
    payload.parcelas = parcelas;
  }

  try {
    await apiFetch('/pedidos', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    showNotification('Pedido gravado com sucesso!', 'success');
    closeModal();
    renderPedidos();
  } catch (err) {
    showNotification(err.message || 'Não foi possível concluir a operação. Tente novamente.', 'danger');
  }
}

// ----------------------------------------
// 6. RENDER FINANCEIRO
// ----------------------------------------
async function renderFinanceiro() {
  const container = document.getElementById('main-content');
  try {
    const list = await apiFetch('/financeiro/receber');
    
    let actionsHeader = '';
    if (currentUser.perfil === 'Administrador' || currentUser.perfil === 'Financeiro') {
      actionsHeader = `
        <button class="btn-primary" onclick="triggerDelinquencySweep()"><span class="material-symbols-rounded">rule</span> Varredura de Cobranças</button>
      `;
    }

    container.innerHTML = `
      <div class="table-card">
        <div class="table-header-row">
          <h2>Contas a Receber (Faturamento da Distribuidora)</h2>
          ${actionsHeader}
        </div>
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>ID Parcela</th>
                <th>Pedido</th>
                <th>Cliente</th>
                <th>Parcela N°</th>
                <th>Vencimento</th>
                <th>Valor Parcela</th>
                <th>Valor Recebido</th>
                <th>Saldo Aberto</th>
                <th>Status Parcela</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              ${list.map(r => {
                let badgeClass = 'badge-active';
                if (r.status === 'Pago') badgeClass = 'badge-pago';
                else if (r.status === 'Vencido') badgeClass = 'badge-inactive';
                else if (r.status === 'Aberto') badgeClass = 'badge-aberto';
                else if (r.status === 'Parcial') badgeClass = 'badge-aguardando';
                else if (r.status === 'Cancelado') badgeClass = 'badge-esgotado';

                const saldo = r.valor - r.valor_recebido;

                return `
                  <tr>
                    <td><code>#${r.id}</code></td>
                    <td><code>${r.numero_pedido}</code></td>
                    <td><strong>${r.cliente_nome}</strong></td>
                    <td>Parcela ${r.parcela}</td>
                    <td><strong>${new Date(r.vencimento).toLocaleDateString('pt-BR')}</strong></td>
                    <td>R$ ${r.valor.toFixed(2)}</td>
                    <td>R$ ${r.valor_recebido.toFixed(2)}</td>
                    <td><strong class="${saldo > 0 ? 'text-primary' : 'text-muted'}">R$ ${saldo.toFixed(2)}</strong></td>
                    <td><span class="badge ${badgeClass}">${r.status}</span></td>
                    <td class="actions-cell">
                      ${['Aberto', 'Parcial', 'Vencido'].includes(r.status) && (currentUser.perfil === 'Administrador' || currentUser.perfil === 'Financeiro') ? `
                        <button class="btn-action" onclick="openBaixarParcelaModal(${r.id})"><span class="material-symbols-rounded">payments</span> Liquidar</button>
                      ` : '-'}
                    </td>
                  </tr>
                `;
              }).join('') || '<tr><td colspan="10" class="text-muted">Nenhuma parcela a receber registrada.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="form-alert danger"><span class="material-symbols-rounded">error</span> Não foi possível carregar o financeiro.</div>`;
  }
}

async function openBaixarParcelaModal(id) {
  try {
    const list = await apiFetch('/financeiro/receber');
    const item = list.find(r => r.id === id);
    if (!item) return;

    const saldo = item.valor - item.valor_recebido;

    showModal(
      'Baixa Financeira / Recebimento',
      `
        <div style="font-size:13px; margin-bottom:16px;">
          <p><strong>Cliente:</strong> ${item.cliente_nome}</p>
          <p><strong>N° Pedido:</strong> ${item.numero_pedido} (Parcela ${item.parcela})</p>
          <p><strong>Valor Total Parcela:</strong> R$ ${item.valor.toFixed(2)}</p>
          <p><strong>Saldo a Receber Restante:</strong> <strong class="badge-aberto" style="padding:4px 8px;">R$ ${saldo.toFixed(2)}</strong></p>
        </div>

        <form id="baixa-form" onsubmit="saveBaixaParcela(event, ${id})">
          <div class="form-row">
            <div class="form-group">
              <label>Valor Pago Recibo *</label>
              <div class="input-wrapper">
                <span class="material-symbols-rounded">payments</span>
                <input type="number" step="0.01" id="bai-valor" min="0.01" max="${saldo}" required value="${saldo.toFixed(2)}">
              </div>
            </div>
            <div class="form-group">
              <label>Forma de Pagamento *</label>
              <div class="input-wrapper">
                <span class="material-symbols-rounded">credit_card</span>
                <select id="bai-method" style="padding-left:42px;">
                  <option value="PIX">PIX</option>
                  <option value="Cartão">Cartão</option>
                  <option value="Dinheiro">Dinheiro</option>
                </select>
              </div>
            </div>
          </div>

          <div class="actions-cell" style="justify-content: flex-end; margin-top:24px;">
            <button type="button" class="btn-secondary" onclick="closeModal()">Cancelar</button>
            <button type="submit" class="btn-primary">Confirmar Recebimento</button>
          </div>
        </form>
      `
    );
  } catch (err) {
    showNotification('Falha ao abrir painel de baixa.', 'danger');
  }
}

async function saveBaixaParcela(e, id) {
  e.preventDefault();

  const payload = {
    valor_receber: parseFloat(document.getElementById('bai-valor').value),
    forma_pagamento: document.getElementById('bai-method').value
  };

  try {
    await apiFetch(`/financeiro/receber/${id}/baixar`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    showNotification('Baixa efetuada com sucesso!', 'success');
    closeModal();
    renderFinanceiro();
  } catch (err) {
    showNotification(err.message || 'Não foi possível concluir a operação. Tente novamente.', 'danger');
  }
}

async function triggerDelinquencySweep() {
  try {
    const res = await apiFetch('/financeiro/verificar-inadimplencia', { method: 'POST' });
    showNotification(`Varredura concluída. ${res.parcelasVencidas} parcela(s) vencida(s) identificadas. ${res.pedidosInadimplentes} pedido(s) inadimplente(s).`, 'info');
    navigateTo(activePage);
  } catch (err) {
    showNotification('Falha ao realizar varredura de cobranças.', 'danger');
  }
}

// ----------------------------------------
// 7. RENDER DEVOLUCOES
// ----------------------------------------
async function renderDevolucoes() {
  const container = document.getElementById('main-content');
  try {
    const list = await apiFetch('/devolucoes');
    
    let actionsHeader = '';
    if (currentUser.perfil === 'Administrador' || currentUser.perfil === 'Vendas') {
      actionsHeader = `<button class="btn-primary" onclick="openDevolucaoSolicitarModal()"><span class="material-symbols-rounded">keyboard_return</span> Solicitar Devolução</button>`;
    }

    container.innerHTML = `
      <div class="table-card">
        <div class="table-header-row">
          <h2>Processo de Devolução de Mercadorias</h2>
          ${actionsHeader}
        </div>
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Solicitação</th>
                <th>Pedido Ref</th>
                <th>Cliente</th>
                <th>Motivo de Devolução</th>
                <th>Data Criação</th>
                <th>Analista</th>
                <th>Status Análise</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              ${list.map(d => {
                let badgeClass = 'badge-active';
                if (d.status === 'Finalizado') badgeClass = 'badge-pago';
                else if (d.status === 'Solicitado') badgeClass = 'badge-aberto';
                else if (d.status === 'Cancelado') badgeClass = 'badge-inactive';

                return `
                  <tr>
                    <td><code>#${d.id}</code></td>
                    <td><code>${d.numero_pedido}</code></td>
                    <td><strong>${d.cliente_nome}</strong></td>
                    <td><strong>${d.motivo}</strong></td>
                    <td>${new Date(d.data_solicitacao).toLocaleString('pt-BR')}</td>
                    <td>${d.analista_nome || '-'}</td>
                    <td><span class="badge ${badgeClass}">${d.status}</span></td>
                    <td class="actions-cell">
                      <button class="btn-action" onclick="viewReturnDetails(${d.id})"><span class="material-symbols-rounded">visibility</span> Detalhes</button>
                      ${d.status === 'Solicitado' && (currentUser.perfil === 'Administrador' || currentUser.perfil === 'Estoque') ? `
                        <button class="btn-action" style="color:var(--color-success)" onclick="openReturnAnaliseModal(${d.id})"><span class="material-symbols-rounded">check</span> Analisar</button>
                      ` : ''}
                    </td>
                  </tr>
                `;
              }).join('') || '<tr><td colspan="8" class="text-muted">Nenhuma devolução solicitada.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="form-alert danger"><span class="material-symbols-rounded">error</span> Não foi possível carregar devoluções.</div>`;
  }
}

async function viewReturnDetails(id) {
  try {
    const details = await apiFetch(`/devolucoes/${id}`);
    const { dev, items } = details;

    showModal(
      `Detalhes da Devolução #${dev.id}`,
      `
        <div style="font-size:13px; margin-bottom:16px;">
          <p><strong>Pedido de Origem:</strong> <code>${dev.numero_pedido}</code> (Valor original: R$ ${dev.pedido_valor_total.toFixed(2)})</p>
          <p><strong>Cliente:</strong> ${dev.cliente_nome}</p>
          <p><strong>Motivo da Devolução:</strong> <strong>${dev.motivo}</strong></p>
          <p><strong>Data de Abertura:</strong> ${new Date(dev.data_solicitacao).toLocaleString('pt-BR')}</p>
          <p><strong>Status de Análise:</strong> <span class="badge">${dev.status}</span></p>
          ${dev.data_analise ? `<p><strong>Análise Feita em:</strong> ${new Date(dev.data_analise).toLocaleString('pt-BR')}</p>` : ''}
        </div>

        <h4 style="margin-bottom:10px;">Itens para Devolver</h4>
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Código</th>
                <th>Produto</th>
                <th>Lote de Origem</th>
                <th>Qtd Solicitada</th>
              </tr>
            </thead>
            <tbody>
              ${items.map(i => `
                <tr>
                  <td><code>${i.produto_codigo}</code></td>
                  <td>${i.produto_nome}</td>
                  <td><code>${i.numero_lote}</code></td>
                  <td><strong>${i.quantidade}</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <div class="actions-cell" style="justify-content:flex-end; margin-top:24px;">
          <button type="button" class="btn-primary" onclick="closeModal()">Fechar</button>
        </div>
      `
    );
  } catch (err) {
    showNotification('Falha ao abrir detalhes da devolução.', 'danger');
  }
}

async function openDevolucaoSolicitarModal() {
  let orders = [];
  try {
    orders = await apiFetch('/pedidos');
    // Filter paid or billed ones
    orders = orders.filter(o => ['Pago', 'Faturado', 'Entregue'].includes(o.status));
  } catch (err) {
    showNotification('Falha ao buscar pedidos concluídos.', 'danger');
    return;
  }

  showModal(
    'Solicitar Devolução de Mercadorias',
    `
      <div class="form-group">
        <label>Pedido de Venda Concluído *</label>
        <div class="input-wrapper">
          <span class="material-symbols-rounded">receipt</span>
          <select id="dev-order-select" required onchange="loadDevolucaoOrderItemsUI()" style="padding-left: 42px;">
            <option value="">Selecione o pedido...</option>
            ${orders.map(o => `<option value="${o.id}">${o.numero_pedido} - Cliente: ${o.cliente_nome} (R$ ${o.valor_total.toFixed(2)})</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="form-group">
        <label>Motivo da Devolução *</label>
        <div class="input-wrapper">
          <span class="material-symbols-rounded">report_problem</span>
          <select id="dev-motivo" required style="padding-left: 42px;">
            <option value="Produto vencido">Produto vencido</option>
            <option value="Produto danificado">Produto danificado</option>
            <option value="Erro de separação">Erro de separação</option>
            <option value="Troca comercial">Troca comercial</option>
            <option value="Defeito">Defeito</option>
            <option value="Divergência de pedido">Divergência de pedido</option>
          </select>
        </div>
      </div>

      <!-- Items Grid Selector -->
      <div class="builder-box hidden" id="dev-items-box">
        <h4 style="margin-bottom:12px;">Selecione os itens e quantidades a serem devolvidas</h4>
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th style="width: 40px;">Devolver?</th>
                <th>Item / Lote</th>
                <th>Quantidade Vendida</th>
                <th>Qtd a Devolver</th>
              </tr>
            </thead>
            <tbody id="dev-items-tbody">
              <!-- Rendered Dynamically -->
            </tbody>
          </table>
        </div>
      </div>

      <div class="actions-cell" style="justify-content: flex-end; margin-top:24px;">
        <button type="button" class="btn-secondary" onclick="closeModal()">Cancelar</button>
        <button type="button" class="btn-primary" onclick="submitDevolucao()">Enviar Solicitação</button>
      </div>
    `,
    true // Large modal
  );
}

let devOrderItemsData = [];

async function loadDevolucaoOrderItemsUI() {
  const orderId = parseInt(document.getElementById('dev-order-select').value);
  const itemsBox = document.getElementById('dev-items-box');
  const tbody = document.getElementById('dev-items-tbody');
  
  if (!orderId) {
    itemsBox.classList.add('hidden');
    return;
  }

  try {
    const details = await apiFetch(`/pedidos/${orderId}`);
    devOrderItemsData = details.items;

    tbody.innerHTML = '';
    
    devOrderItemsData.forEach((item, index) => {
      tbody.innerHTML += `
        <tr>
          <td>
            <input type="checkbox" class="dev-item-check" data-idx="${index}" style="width:18px; height:18px; cursor:pointer;">
          </td>
          <td>
            <strong>${item.produto_nome}</strong><br>
            <small class="text-muted">Lote: ${item.numero_lote}</small>
          </td>
          <td>${item.quantidade}</td>
          <td>
            <input type="number" class="dev-item-qty w-100" min="1" max="${item.quantidade}" value="${item.quantidade}" style="padding:4px 8px; background:rgba(31,41,55,0.5); border:1px solid var(--border-color); border-radius:4px; color:#fff;">
          </td>
        </tr>
      `;
    });

    itemsBox.classList.remove('hidden');

  } catch (err) {
    showNotification('Falha ao carregar itens do pedido.', 'danger');
  }
}

async function submitDevolucao() {
  const orderId = parseInt(document.getElementById('dev-order-select').value);
  const motivo = document.getElementById('dev-motivo').value;

  const checks = document.querySelectorAll('.dev-item-check:checked');
  if (checks.length === 0) {
    showNotification('Selecione pelo menos um item para devolução.', 'danger');
    return;
  }

  const items = [];
  let qtyError = null;

  checks.forEach(check => {
    const idx = parseInt(check.getAttribute('data-idx'));
    const itemData = devOrderItemsData[idx];
    
    // Get corresponding row quantity
    const row = check.closest('tr');
    const qtyInput = row.querySelector('.dev-item-qty');
    const qty = parseInt(qtyInput.value);

    if (!qty || qty <= 0 || qty > itemData.quantidade) {
      qtyError = `Quantidade para o item ${itemData.produto_nome} é inválida. Máximo permitido: ${itemData.quantidade}`;
      return;
    }

    items.push({
      produto_id: itemData.produto_id,
      lote_id: itemData.lote_id,
      quantidade: qty
    });
  });

  if (qtyError) {
    showNotification(qtyError, 'danger');
    return;
  }

  const payload = {
    venda_id: orderId,
    motivo,
    items
  };

  try {
    await apiFetch('/devolucoes', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    showNotification('Solicitação de devolução encaminhada!', 'success');
    closeModal();
    renderDevolucoes();
  } catch (err) {
    showNotification(err.message || 'Não foi possível concluir a operação. Tente novamente.', 'danger');
  }
}

function openReturnAnaliseModal(id) {
  showModal(
    'Análise da Devolução (Estoque/Admin)',
    `
      <div class="form-group">
        <p style="font-size:13px; margin-bottom:16px;">Inspecione o produto devolvido e decida se aprova o retorno ao estoque ou recusa a solicitação.</p>
        <label>Resultado da Inspeção *</label>
        <div class="input-wrapper">
          <span class="material-symbols-rounded">check</span>
          <select id="ana-status" required style="padding-left: 42px;">
            <option value="Aprovado">Aprovar Devolução (Retorna estoque / Bloqueia lote se vencido)</option>
            <option value="Cancelado">Recusar Devolução (Cancela a solicitação)</option>
          </select>
        </div>
      </div>

      <div class="actions-cell" style="justify-content: flex-end; margin-top:24px;">
        <button type="button" class="btn-secondary" onclick="closeModal()">Cancelar</button>
        <button type="button" class="btn-primary" onclick="submitReturnAnalise(${id})">Confirmar Análise</button>
      </div>
    `
  );
}

async function submitReturnAnalise(id) {
  const status = document.getElementById('ana-status').value;

  try {
    await apiFetch(`/devolucoes/${id}/analisar`, {
      method: 'POST',
      body: JSON.stringify({ status })
    });

    showNotification('Análise da devolução concluída!', 'success');
    closeModal();
    renderDevolucoes();
  } catch (err) {
    showNotification(err.message || 'Não foi possível concluir a operação. Tente novamente.', 'danger');
  }
}

// ----------------------------------------
// 8. RENDER RELATORIOS
// ----------------------------------------
async function renderRelatorios() {
  const container = document.getElementById('main-content');
  try {
    const vReport = await apiFetch('/relatorios/vendas');
    const eReport = await apiFetch('/relatorios/estoque');
    const fReport = await apiFetch('/relatorios/financeiro');
    const lReport = await apiFetch('/relatorios/lotes');
    const cReport = await apiFetch('/relatorios/cancelamentos');
    const dReport = await apiFetch('/relatorios/devolucoes');

    container.innerHTML = `
      <!-- Sales & Ruptures Header Stats -->
      <div class="card-grid">
        <div class="card">
          <div class="card-title-row"><h3>Total Faturado</h3></div>
          <div class="card-value">R$ ${vReport.total_geral.toFixed(2)}</div>
          <div class="card-subtitle">Ticket Médio: R$ ${vReport.ticket_medio.toFixed(2)}</div>
        </div>
        <div class="card">
          <div class="card-title-row"><h3>Reservas Expiradas</h3></div>
          <div class="card-value">${cReport.total_cancelados}</div>
          <div class="card-subtitle">Prejuízos acumulados: R$ ${cReport.total_valor_perdido.toFixed(2)}</div>
        </div>
        <div class="card">
          <div class="card-title-row"><h3>Itens Devolvidos</h3></div>
          <div class="card-value">${dReport.total_devolucoes}</div>
          <div class="card-subtitle">Casos finalizados</div>
        </div>
      </div>

      <div class="report-grid">
        <!-- Vendas por Vendedor -->
        <div class="report-card">
          <h3>Vendas por Vendedor</h3>
          ${vReport.vendas_por_vendedor.map(s => {
            const maxVal = Math.max(...vReport.vendas_por_vendedor.map(v => v.total_vendas), 1);
            const pct = (s.total_vendas / maxVal) * 100;
            return `
              <div class="report-bar-row">
                <div class="report-bar-label">${s.vendedor}</div>
                <div class="report-bar-progress-container">
                  <div class="report-bar-progress" style="width: ${pct}%; background:linear-gradient(90deg, var(--color-sales), #8b5cf6);"></div>
                </div>
                <div class="report-bar-value">R$ ${s.total_vendas.toFixed(2)}</div>
              </div>
            `;
          }).join('') || '<p class="text-muted">Nenhum vendedor realizou vendas ainda.</p>'}
        </div>

        <!-- Produtos mais vendidos -->
        <div class="report-card">
          <h3>Produtos Mais Vendidos</h3>
          ${vReport.produtos_mais_vendidos.map(p => {
            const maxQty = Math.max(...vReport.produtos_mais_vendidos.map(v => v.total_vendido), 1);
            const pct = (p.total_vendido / maxQty) * 100;
            return `
              <div class="report-bar-row">
                <div class="report-bar-label">${p.nome}</div>
                <div class="report-bar-progress-container">
                  <div class="report-bar-progress" style="width: ${pct}%; background:linear-gradient(90deg, var(--color-admin), #4f46e5);"></div>
                </div>
                <div class="report-bar-value">${p.total_vendido} Un</div>
              </div>
            `;
          }).join('') || '<p class="text-muted">Nenhuma movimentação de venda.</p>'}
        </div>

        <!-- Fluxo financeiro por recebimento -->
        <div class="report-card">
          <h3>Fluxo Financeiro (Caixa por Forma)</h3>
          ${fReport.fluxo_caixa.map(c => {
            const maxVal = Math.max(...fReport.fluxo_caixa.map(v => v.total), 1);
            const pct = (c.total / maxVal) * 100;
            return `
              <div class="report-bar-row">
                <div class="report-bar-label">${c.forma_pagamento}</div>
                <div class="report-bar-progress-container">
                  <div class="report-bar-progress" style="width: ${pct}%; background:linear-gradient(90deg, var(--color-success), #10b981);"></div>
                </div>
                <div class="report-bar-value">R$ ${c.total.toFixed(2)}</div>
              </div>
            `;
          }).join('') || '<p class="text-muted">Nenhum recebimento registrado.</p>'}
        </div>

        <!-- Devolucoes por motivo -->
        <div class="report-card">
          <h3>Principais Motivos de Devoluções</h3>
          ${dReport.devolucoes_por_motivo.map(m => {
            const maxVal = Math.max(...dReport.devolucoes_por_motivo.map(v => v.quantidade), 1);
            const pct = (m.quantidade / maxVal) * 100;
            return `
              <div class="report-bar-row">
                <div class="report-bar-label">${m.motivo}</div>
                <div class="report-bar-progress-container">
                  <div class="report-bar-progress" style="width: ${pct}%; background:linear-gradient(90deg, var(--color-danger), #dc2626);"></div>
                </div>
                <div class="report-bar-value">${m.quantidade} ocorrências</div>
              </div>
            `;
          }).join('') || '<p class="text-muted">Nenhuma devolução efetuada.</p>'}
        </div>
      </div>

      <!-- Ruptures Tables warnings in Reports -->
      <div class="table-card">
        <div class="table-header-row">
          <h2>Rupturas de Estoque (Abaixo do Estoque Mínimo)</h2>
        </div>
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Código</th>
                <th>Nome do Produto</th>
                <th>Estoque Mínimo</th>
                <th>Disponível</th>
                <th>Alerta</th>
              </tr>
            </thead>
            <tbody>
              ${eReport.alertas_estoque_minimo.map(s => `
                <tr>
                  <td><code>${s.codigo}</code></td>
                  <td>${s.nome}</td>
                  <td>${s.estoque_minimo}</td>
                  <td class="badge-inactive"><strong>${s.estoque_fisico - s.estoque_reservado}</strong></td>
                  <td><span class="badge badge-inactive">Nível Crítico</span></td>
                </tr>
              `).join('') || '<tr><td colspan="5" class="text-muted">Nenhuma ruptura identificada. Estoque regular!</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

  } catch (err) {
    container.innerHTML = `<div class="form-alert danger"><span class="material-symbols-rounded">error</span> Não foi possível compilar os relatórios do ERP.</div>`;
  }
}

// ----------------------------------------
// 9. RENDER AUDITORIA
// ----------------------------------------
async function renderAuditoria() {
  const container = document.getElementById('main-content');
  try {
    const audits = await apiFetch('/auditoria');
    const errors = await apiFetch('/auditoria/erros');

    container.innerHTML = `
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:24px;">
        
        <!-- Table Auditoria -->
        <div class="table-card" style="margin-bottom:0;">
          <div class="table-header-row">
            <h2>Auditoria de Operações (INSERT/UPDATE)</h2>
          </div>
          <div class="table-responsive" style="max-height: 550px; overflow-y:auto;">
            <table>
              <thead>
                <tr>
                  <th>Tabela</th>
                  <th>Operação</th>
                  <th>ID Reg</th>
                  <th>Usuário</th>
                  <th>Data/Hora</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                ${audits.map(a => `
                  <tr>
                    <td><code>${a.tabela}</code></td>
                    <td><span class="badge badge-${a.operacao.toLowerCase() === 'insert' ? 'active' : 'aberto'}">${a.operacao}</span></td>
                    <td><code>#${a.registro_id}</code></td>
                    <td>${a.usuario_nome || 'Sistema'}</td>
                    <td><small>${new Date(a.data_hora).toLocaleString('pt-BR')}</small></td>
                    <td>
                      <button class="btn-action" onclick="viewAuditDiff(${a.id})"><span class="material-symbols-rounded">compare</span> Diff</button>
                    </td>
                  </tr>
                `).join('') || '<tr><td colspan="6" class="text-muted">Nenhum log gravado.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Table System Errors -->
        <div class="table-card" style="margin-bottom:0;">
          <div class="table-header-row">
            <h2>Logs de Erros Internos do Sistema</h2>
          </div>
          <div class="table-responsive" style="max-height: 550px; overflow-y:auto;">
            <table>
              <thead>
                <tr>
                  <th>Módulo</th>
                  <th>Mensagem de Erro</th>
                  <th>Data/Hora</th>
                  <th>Usuário</th>
                </tr>
              </thead>
              <tbody>
                ${errors.map(e => `
                  <tr>
                    <td><span class="badge badge-inactive">${e.modulo}</span></td>
                    <td><code style="color:var(--color-danger); font-size:11px;">${e.erro}</code></td>
                    <td><small>${new Date(e.data_hora).toLocaleString('pt-BR')}</small></td>
                    <td>${e.usuario_nome || 'Visitante'}</td>
                  </tr>
                `).join('') || '<tr><td colspan="4" class="text-muted">Nenhum log de erro registrado. Sistema estável!</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- Diff comparison rendering area -->
      <div class="table-card hidden" id="audit-diff-viewer" style="margin-top:24px;">
        <div class="table-header-row">
          <h2>Comparativo de Mudança de Estado de Registro</h2>
          <button onclick="document.getElementById('audit-diff-viewer').classList.add('hidden')" class="close-modal-btn">&times;</button>
        </div>
        <div class="audit-diff-grid">
          <div class="audit-diff-col">
            <h5>Valores Anteriores:</h5>
            <div class="audit-details-row" id="audit-prev-content">{}</div>
          </div>
          <div class="audit-diff-col">
            <h5>Novos Valores Gravados:</h5>
            <div class="audit-details-row" id="audit-new-content">{}</div>
          </div>
        </div>
      </div>
    `;

  } catch (err) {
    container.innerHTML = `<div class="form-alert danger"><span class="material-symbols-rounded">error</span> Não foi possível carregar auditoria de logs.</div>`;
  }
}

async function viewAuditDiff(id) {
  try {
    const list = await apiFetch('/auditoria');
    const log = list.find(a => a.id === id);
    if (!log) return;

    const prevEl = document.getElementById('audit-prev-content');
    const newEl = document.getElementById('audit-new-content');
    const viewer = document.getElementById('audit-diff-viewer');

    prevEl.innerText = log.dados_anteriores ? JSON.stringify(JSON.parse(log.dados_anteriores), null, 2) : 'Nenhum valor (Inserção/Insert)';
    newEl.innerText = log.dados_novos ? JSON.stringify(JSON.parse(log.dados_novos), null, 2) : 'Nenhum valor (Remoção/Exclusão)';

    viewer.classList.remove('hidden');
    viewer.scrollIntoView({ behavior: 'smooth' });
  } catch (err) {
    showNotification('Falha ao renderizar comparativo.', 'danger');
  }
}

// ----------------------------------------
// MODALS WRAPPERS HELPERS
// ----------------------------------------
function showModal(title, bodyHTML, large = false) {
  const overlay = document.getElementById('modal-container');
  const card = document.getElementById('modal-card');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');

  titleEl.innerText = title;
  bodyEl.innerHTML = bodyHTML;

  if (large) {
    card.classList.add('large');
  } else {
    card.classList.remove('large');
  }

  overlay.classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal-container').classList.add('hidden');
  document.getElementById('modal-body').innerHTML = '';
}

function closeModalOnOverlay(e) {
  if (e.target.id === 'modal-container') {
    closeModal();
  }
}
