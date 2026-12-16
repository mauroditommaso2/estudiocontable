// ==========================================
// ESTADO GLOBAL Y CONFIGURACIÓN
// ==========================================
const STORAGE_KEY = 'estudio_contable_v1';

const PLANTILLAS_TAREAS = {
    monotributo: ['Control Facturación / Tope Mono', 'Verificar Débito / Enviar VEP Mono'],
    iva: ['Cargar Compras/Ventas y Liquidar IVA', 'Presentar DDJJ IVA y Enviar VEP'],
    iibb_local: ['Liquidar y Presentar DDJJ IIBB Local', 'Enviar VEP / Volante IIBB'],
    cm: ['Liquidar Coeficientes / SIFERE CM', 'Presentar DDJJ CM y Enviar VEP'],
    tasa_muni: ['Controlar / Enviar Tasa Municipal - APR'],
    domestica: ['Liquidar Recibo Empleada Doméstica', 'Generar y Enviar VEP Doméstica'],
    sueldos: ['Liquidar Recibos de Sueldo', 'Presentar F.931 y Enviar VEP']
};

let db = {
    clientes: [],
    periodos: {} // Estructura: { "2026-12": { clientes: { [id]: { tareas: [], cobro: {} } } } }
};

// ==========================================
// INICIALIZACIÓN
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    cargarDatos();
    
    const hoy = new Date();
    const mesActual = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    const inputPeriodo = document.getElementById('periodoActivo');
    inputPeriodo.value = mesActual;
    
    inputPeriodo.addEventListener('change', () => {
        asegurarPeriodo(inputPeriodo.value);
        renderizarTodo();
    });

    asegurarPeriodo(inputPeriodo.value);
    renderizarTodo();
    cargarDesdeGitHub(false);

});

function cargarDatos() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
        try {
            db = JSON.parse(raw);
        } catch (e) {
            console.error('Error leyendo storage:', e);
        }
    }
}

function guardarDatos() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}



// ==========================================
// LÓGICA DE PERÍODOS Y TAREAS AUTOMÁTICAS
// ==========================================
function getPeriodoActivo() {
    return document.getElementById('periodoActivo').value;
}

function asegurarPeriodo(periodo) {
    if (!db.periodos[periodo]) {
        db.periodos[periodo] = { clientes: {} };
    }
    const pData = db.periodos[periodo].clientes;

    db.clientes.forEach(cli => {
        const inicio = cli.fechaInicio || getPeriodoActivo();
        const correspondeCobro = periodo >= inicio;

        if (!pData[cli.id]) {
            pData[cli.id] = {
                tareas: correspondeCobro ? generarTareasBase(cli.modulos) : [],
                cobro: {
                    pactado: correspondeCobro ? (Number(cli.honorario) || 0) : 0,
                    pagado: 0,
                    medio: correspondeCobro ? 'Pendiente' : 'No activo'
                }
            };
        }
    });
    guardarDatos();
}


function generarTareasBase(modulos = []) {
    const lista = [];
    modulos.forEach(mod => {
        if (PLANTILLAS_TAREAS[mod]) {
            PLANTILLAS_TAREAS[mod].forEach(titulo => {
                lista.push({
                    id: 't_' + Math.random().toString(36).substr(2, 9),
                    titulo,
                    estado: 'pendiente', // pendiente | proceso | hecho
                    automatica: true
                });
            });
        }
    });
    return lista;
}

// ==========================================
// NAVEGACIÓN Y RENDER GENERAL
// ==========================================
function cambiarVista(vistaId, btn) {
    document.querySelectorAll('.vista').forEach(v => v.classList.remove('active'));
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.getElementById('vista-' + vistaId).classList.add('active');
    btn.classList.add('active');
    renderizarTodo();
}

function renderizarTodo() {
    const periodo = getPeriodoActivo();
    asegurarPeriodo(periodo);
    actualizarKPIs(periodo);
    renderizarTablero(periodo);
    renderizarPadron();
    renderizarHonorarios(periodo);
    actualizarSelectorDetalle();
    if (clienteDetalleId) renderizarDetalleCliente();

}

function formatearMoneda(num) {
    return '$ ' + (Number(num) || 0).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

function mostrarToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 2500);
}

function copiarTexto(texto) {
    navigator.clipboard.writeText(texto);
    mostrarToast('📋 Copiado: ' + texto);
}
// ==========================================
// KPIs Y TABLERO MENSUAL
// ==========================================
function actualizarKPIs(periodo) {
    const pClientes = db.periodos[periodo]?.clientes || {};
    let tareasPend = 0;
    let totalCobrado = 0;
    let totalPendiente = 0;

    db.clientes.forEach(cli => {
        const reg = pClientes[cli.id];
        if (!reg) return;
        reg.tareas.forEach(t => {
            if (t.estado !== 'hecho') tareasPend++;
        });
        const pactado = Number(reg.cobro.pactado) || 0;
        const pagado = Number(reg.cobro.pagado) || 0;
        totalCobrado += pagado;
        if (pactado > pagado) {
            totalPendiente += (pactado - pagado);
        }
    });

    document.getElementById('kpi-clientes').textContent = db.clientes.length;
    document.getElementById('kpi-tareas-pend').textContent = tareasPend;
    document.getElementById('kpi-cobrado').textContent = formatearMoneda(totalCobrado);
    document.getElementById('kpi-pendiente').textContent = formatearMoneda(totalPendiente);
}

function renderizarTablero(periodo) {
    const contenedor = document.getElementById('lista-tablero');
    const filtroTexto = document.getElementById('buscarTablero').value.toLowerCase();
    const filtroEstado = document.getElementById('filtroEstadoTarea').value;
    const pClientes = db.periodos[periodo]?.clientes || {};

    contenedor.innerHTML = '';

    db.clientes.forEach(cli => {
        const reg = pClientes[cli.id];
        if (!reg) return;

        const coincideTexto = cli.nombre.toLowerCase().includes(filtroTexto) ||
                              cli.cuit.toLowerCase().includes(filtroTexto) ||
                              (cli.fantasia || '').toLowerCase().includes(filtroTexto);
        if (!coincideTexto) return;

        const pendientes = reg.tareas.filter(t => t.estado !== 'hecho').length;
        if (filtroEstado === 'pendientes' && pendientes === 0) return;
        if (filtroEstado === 'completos' && pendientes > 0) return;

        const badgeClass = cli.iva === 'Monotributo' ? 'badge-mono' : (cli.iva === 'Responsable Inscripto' ? 'badge-ri' : 'badge-otro');
        const saldo = (Number(reg.cobro.pactado) || 0) - (Number(reg.cobro.pagado) || 0);

        const tareasHTML = reg.tareas.map(t => {
            const stClass = t.estado === 'hecho' ? 'st-hecho' : (t.estado === 'proceso' ? 'st-proceso' : 'st-pendiente');
            const stLabel = t.estado === 'hecho' ? '✔ Hecho' : (t.estado === 'proceso' ? '⏳ En proceso' : 'Pendiente');
            return `
                <li class="task-item ${t.estado === 'hecho' ? 'done' : ''}">
                    <span class="task-left" onclick="rotarEstadoTarea('${cli.id}', '${t.id}')">${t.titulo}</span>
                    <div style="display:flex; align-items:center; gap:4px;">
                        <button class="task-status-btn ${stClass}" onclick="rotarEstadoTarea('${cli.id}', '${t.id}')">${stLabel}</button>
                        <button class="btn-danger-ghost" title="Quitar tarea" onclick="eliminarTarea('${cli.id}', '${t.id}')">&times;</button>
                    </div>
                </li>
            `;
        }).join('');

        const card = document.createElement('div');
        card.className = 'client-task-card';
        card.innerHTML = `
            <div>
                <div class="card-top">
                    <div>
                        <h3 class="client-link" onclick="abrirDetalleCliente('${cli.id}')" title="Abrir detalle y control de 24 meses">${cli.nombre}</h3>
                        <div class="card-meta">CUIT: ${cli.cuit} ${cli.fantasia ? '• ' + cli.fantasia : ''}</div>
                    </div>
                    <span class="badge ${badgeClass}">${cli.iva === 'Monotributo' ? 'Mono Cat. ' + (cli.categoriaMono || 'A') : cli.iva}</span>
                </div>
                <ul class="task-list">${tareasHTML || '<li class="card-meta">Sin tareas asignadas este mes.</li>'}</ul>
                <div class="add-custom-task">
                    <input type="text" id="nuevaTarea_${cli.id}" placeholder="+ Tarea puntual del mes..." onkeydown="if(event.key==='Enter') agregarTareaPuntual('${cli.id}')">
                    <button class="btn btn-sm btn-outline" onclick="agregarTareaPuntual('${cli.id}')">Agregar</button>
                </div>
            </div>
            <div class="card-footer">
                <span>
                    Honorario: <strong>${saldo <= 0 ? '✅ Al día' : '⚠️ Debe ' + formatearMoneda(saldo)}</strong>
                </span>
                <button class="btn btn-sm btn-outline" onclick="abrirModalCobro('${cli.id}')">💰 Cobrar</button>
            </div>
        `;
        contenedor.appendChild(card);
    });
}

function rotarEstadoTarea(clienteId, tareaId) {
    const periodo = getPeriodoActivo();
    const tareas = db.periodos[periodo].clientes[clienteId].tareas;
    const tarea = tareas.find(t => t.id === tareaId);
    if (!tarea) return;

    const orden = ['pendiente', 'proceso', 'hecho'];
    tarea.estado = orden[(orden.indexOf(tarea.estado) + 1) % orden.length];
    guardarDatos();
    renderizarTodo();
}

function agregarTareaPuntual(clienteId) {
    const input = document.getElementById('nuevaTarea_' + clienteId);
    const titulo = input.value.trim();
    if (!titulo) return;

    const periodo = getPeriodoActivo();
    db.periodos[periodo].clientes[clienteId].tareas.push({
        id: 't_' + Math.random().toString(36).substr(2, 9),
        titulo,
        estado: 'pendiente',
        automatica: false
    });
    input.value = '';
    guardarDatos();
    renderizarTodo();
}

function eliminarTarea(clienteId, tareaId) {
    const periodo = getPeriodoActivo();
    const reg = db.periodos[periodo].clientes[clienteId];
    reg.tareas = reg.tareas.filter(t => t.id !== tareaId);
    guardarDatos();
    renderizarTodo();
}

// ==========================================
// PADRÓN Y BÓVEDA DE CLAVES
// ==========================================
function renderizarPadron() {
    const contenedor = document.getElementById('lista-padron');
    const filtro = document.getElementById('buscarPadron').value.toLowerCase();
    contenedor.innerHTML = '';

    db.clientes.forEach(cli => {
        if (!cli.nombre.toLowerCase().includes(filtro) && !cli.cuit.toLowerCase().includes(filtro)) return;

        const clavesHTML = (cli.claves || []).map(c => `
            <div class="clave-row">
                <strong>${c.ente || 'Portal'}</strong>
                <div>
                    <span class="copy-chip" onclick="copiarTexto('${c.usuario}')" title="Copiar usuario">${c.usuario || '-'}</span>
                    <span class="copy-chip" onclick="copiarTexto('${c.clave}')" title="Copiar clave">🔑 ${c.clave || '-'}</span>
                </div>
            </div>
        `).join('');

        const card = document.createElement('div');
        card.className = 'padron-card';
        card.innerHTML = `
            <div class="card-top">
                <div>
                    <h3 class="client-link" onclick="abrirDetalleCliente('${cli.id}')">${cli.nombre}</h3>
                    <div class="card-meta">CUIT: <span class="copy-chip" onclick="copiarTexto('${cli.cuit}')">${cli.cuit}</span> • ${cli.iva}${cli.iva === 'Monotributo' ? ' (Cat. ' + (cli.categoriaMono || 'A') + ')' : ''}</div>
                    ${cli.telefono ? `<div class="card-meta">📞 <span class="copy-chip" onclick="copiarTexto('${cli.telefono}')">${cli.telefono}</span></div>` : ''}
                    ${cli.email ? `<div class="card-meta">✉️ <span class="copy-chip" onclick="copiarTexto('${cli.email}')">${cli.email}</span></div>` : ''}
                </div>
                <div style="display:flex; gap:6px;">
                    <button class="btn btn-sm btn-outline" onclick="editarCliente('${cli.id}')">✏️ Editar</button>
                    <button class="btn btn-sm btn-danger-ghost" onclick="eliminarCliente('${cli.id}')">🗑️</button>
                </div>
            </div>
            <div class="card-meta">Honorario base: <strong>${formatearMoneda(cli.honorario)}</strong></div>
            ${cli.notas ? `<div class="card-meta" style="margin-top:6px; font-style:italic;">📝 ${cli.notas}</div>` : ''}
            <div class="claves-box">
                <div style="font-size:11px; font-weight:700; color:#64748b; margin-bottom:4px;">BÓVEDA DE ACCESOS (Clic para copiar)</div>
                ${clavesHTML || '<div class="card-meta">Sin claves cargadas.</div>'}
            </div>
        `;
        contenedor.appendChild(card);
    });
}
// ==========================================
// HONORARIOS Y COBROS
// ==========================================
function calcularDeudaAnterior(cli, periodoActual) {
    let deuda = Number(cli.deudaInicial) || 0;
    const inicio = cli.fechaInicio || periodoActual;

    Object.keys(db.periodos).forEach(per => {
        if (per >= inicio && per < periodoActual) {
            const reg = db.periodos[per]?.clientes[cli.id];
            if (reg) {
                const saldo = (Number(reg.cobro.pactado) || 0) - (Number(reg.cobro.pagado) || 0);
                if (saldo > 0) deuda += saldo;
            }
        }
    });
    return deuda;
}

function renderizarHonorarios(periodo) {
    const tbody = document.getElementById('tabla-honorarios');
    const filtroTexto = document.getElementById('buscarHonorarios').value.toLowerCase();
    const filtroPago = document.getElementById('filtroPago').value;
    const pClientes = db.periodos[periodo]?.clientes || {};

    tbody.innerHTML = '';

    db.clientes.forEach(cli => {
        const reg = pClientes[cli.id];
        if (!reg) return;

        if (!cli.nombre.toLowerCase().includes(filtroTexto) && !cli.cuit.toLowerCase().includes(filtroTexto)) return;

        const pactado = Number(reg.cobro.pactado) || 0;
        const pagado = Number(reg.cobro.pagado) || 0;
        const saldoMes = pactado - pagado;
        const deudaAnt = calcularDeudaAnterior(cli, periodo);
        const saldoTotal = saldoMes + deudaAnt;

        if (filtroPago === 'deuda' && saldoTotal <= 0) return;
        if (filtroPago === 'pagado' && saldoTotal > 0) return;

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>
                <strong class="client-link" onclick="abrirDetalleCliente('${cli.id}')">${cli.nombre}</strong><br>
                <small style="color:var(--muted)">${cli.cuit}</small>
            </td>
            <td>${cli.iva}</td>
            <td>${formatearMoneda(pactado)}</td>
            <td style="color:var(--success); font-weight:600;">${formatearMoneda(pagado)}</td>
            <td style="color:${saldoTotal > 0 ? 'var(--danger)' : 'var(--muted)'}; font-weight:700;">
                ${saldoTotal > 0 ? formatearMoneda(saldoTotal) : '✅ Saldado'}
                ${deudaAnt > 0 ? `<br><small style="font-weight:500;">(Incl. ${formatearMoneda(deudaAnt)} anterior)</small>` : ''}
            </td>
            <td>${reg.cobro.medio || 'Pendiente'}</td>
            <td>
                <button class="btn btn-sm btn-primary" onclick="abrirModalCobro('${cli.id}')">Registrar / Editar</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function abrirModalCobro(clienteId) {
    const periodo = getPeriodoActivo();
    const cli = db.clientes.find(c => c.id === clienteId);
    const cobro = db.periodos[periodo].clientes[clienteId].cobro;
    const deudaAnt = calcularDeudaAnterior(cli, periodo);

    document.getElementById('modalCobroTitulo').textContent = `Cobro: ${cli.nombre}`;
    document.getElementById('cobroClienteId').value = clienteId;
    document.getElementById('cobroPactado').value = cobro.pactado;
    document.getElementById('cobroPagado').value = cobro.pagado;
    document.getElementById('cobroMedio').value = cobro.medio || 'Pendiente';

    const boxInfo = document.getElementById('infoDeudaAnteriorModal');
    const grupoAnt = document.getElementById('grupoPagoDeudaAnt');
    const inputAnt = document.getElementById('cobroDeudaAnt');

    if (deudaAnt > 0) {
        boxInfo.style.display = 'block';
        boxInfo.innerHTML = `⚠️ Tiene <strong>${formatearMoneda(deudaAnt)}</strong> de deuda anterior acumulada. Podés imputar un pago total o parcial abajo.`;
        grupoAnt.style.display = 'flex';
        inputAnt.value = 0;
        inputAnt.max = deudaAnt;
    } else {
        boxInfo.style.display = 'none';
        grupoAnt.style.display = 'none';
        inputAnt.value = 0;
    }

    document.getElementById('modalCobro').classList.add('open');
}

function guardarCobro(e) {
    e.preventDefault();
    const periodo = getPeriodoActivo();
    const clienteId = document.getElementById('cobroClienteId').value;
    const cli = db.clientes.find(c => c.id === clienteId);

    db.periodos[periodo].clientes[clienteId].cobro = {
        pactado: Number(document.getElementById('cobroPactado').value) || 0,
        pagado: Number(document.getElementById('cobroPagado').value) || 0,
        medio: document.getElementById('cobroMedio').value
    };

    // Imputar pago parcial o total sobre deuda anterior (primero deudaInicial, luego meses previos)
    let abonoAnt = Number(document.getElementById('cobroDeudaAnt').value) || 0;
    if (abonoAnt > 0 && cli) {
        if ((Number(cli.deudaInicial) || 0) > 0) {
            const desc = Math.min(cli.deudaInicial, abonoAnt);
            cli.deudaInicial -= desc;
            abonoAnt -= desc;
        }
        const inicio = cli.fechaInicio || periodo;
        const mesesPrevios = Object.keys(db.periodos).filter(p => p >= inicio && p < periodo).sort();
        for (const per of mesesPrevios) {
            if (abonoAnt <= 0) break;
            const reg = db.periodos[per]?.clientes[clienteId];
            if (reg) {
                const saldo = (Number(reg.cobro.pactado) || 0) - (Number(reg.cobro.pagado) || 0);
                if (saldo > 0) {
                    const desc = Math.min(saldo, abonoAnt);
                    reg.cobro.pagado = (Number(reg.cobro.pagado) || 0) + desc;
                    abonoAnt -= desc;
                }
            }
        }
    }

    guardarDatos();
    cerrarModal('modalCobro');
    renderizarTodo();
    mostrarToast('💰 Cobro actualizado');
}


function actualizarHonorariosMasivo() {
    const porc = prompt('Ingresá el porcentaje de aumento a aplicar sobre los honorarios del período activo y base (ej: 15):');
    if (!porc || isNaN(porc)) return;

    const factor = 1 + (Number(porc) / 100);
    const periodo = getPeriodoActivo();

    db.clientes.forEach(cli => {
        cli.honorario = Math.round((Number(cli.honorario) * factor) / 100) * 100;
        if (db.periodos[periodo]?.clientes[cli.id]) {
            db.periodos[periodo].clientes[cli.id].cobro.pactado = cli.honorario;
        }
    });

    guardarDatos();
    renderizarTodo();
    mostrarToast(`📈 Honorarios actualizados un ${porc}%`);
}

// ==========================================
// ALTA, EDICIÓN Y BAJA DE CLIENTES
// ==========================================
function abrirModalCliente() {
    document.getElementById('cliFechaInicio').value = getPeriodoActivo();
    document.getElementById('cliDeudaInicial').value = 0;
    document.getElementById('modalClienteTitulo').textContent = 'Nuevo Cliente';
    document.getElementById('formCliente').reset();
    document.getElementById('clienteId').value = '';
    document.getElementById('contenedorClaves').innerHTML = '';
    agregarFilaClave('ARCA');
    document.getElementById('modalCliente').classList.add('open');
    toggleCategoriaMono();
}

function editarCliente(id) {
    const cli = db.clientes.find(c => c.id === id);
    if (!cli) return;

    document.getElementById('cliFechaInicio').value = cli.fechaInicio || getPeriodoActivo();
    document.getElementById('cliDeudaInicial').value = cli.deudaInicial || 0;
    document.getElementById('modalClienteTitulo').textContent = 'Editar Cliente';
    document.getElementById('clienteId').value = cli.id;
    document.getElementById('cliNombre').value = cli.nombre;
    document.getElementById('cliFantasia').value = cli.fantasia || '';
    document.getElementById('cliCuit').value = cli.cuit;
    document.getElementById('cliIva').value = cli.iva;
    document.getElementById('cliTelefono').value = cli.telefono || '';
    document.getElementById('cliEmail').value = cli.email || '';
    document.getElementById('cliHonorario').value = cli.honorario || 0;
    document.getElementById('cliNotas').value = cli.notas || '';
    document.getElementById('cliCategoriaMono').value = cli.categoriaMono || 'A';

    document.querySelectorAll('#modulosCheckboxes input').forEach(chk => {
        chk.checked = (cli.modulos || []).includes(chk.value);
    toggleCategoriaMono();

    });

    const contClaves = document.getElementById('contenedorClaves');
    contClaves.innerHTML = '';
    (cli.claves || []).forEach(c => agregarFilaClave(c.ente, c.usuario, c.clave));

    document.getElementById('modalCliente').classList.add('open');
}

function agregarFilaClave(ente = '', usuario = '', clave = '') {
    const cont = document.getElementById('contenedorClaves');
    const row = document.createElement('div');
    row.className = 'clave-input-row';
    row.innerHTML = `
        <input type="text" class="cl-ente" placeholder="Organismo (ARCA, ARBA...)" value="${ente}">
        <input type="text" class="cl-user" placeholder="Usuario / CUIT" value="${usuario}">
        <input type="text" class="cl-pass" placeholder="Contraseña" value="${clave}">
        <button type="button" class="btn btn-sm btn-danger-ghost" onclick="this.parentElement.remove()">🗑️</button>
    `;
    cont.appendChild(row);
}

function guardarCliente(e) {
    e.preventDefault();
    const id = document.getElementById('clienteId').value;
    const modulos = Array.from(document.querySelectorAll('#modulosCheckboxes input:checked')).map(c => c.value);

    const claves = [];
    document.querySelectorAll('.clave-input-row').forEach(row => {
        const ente = row.querySelector('.cl-ente').value.trim();
        const usuario = row.querySelector('.cl-user').value.trim();
        const clave = row.querySelector('.cl-pass').value.trim();
        if (ente || usuario || clave) {
            claves.push({ ente, usuario, clave });
        }
    });

    const datosCliente = {
        id: id || 'cli_' + Date.now(),
        nombre: document.getElementById('cliNombre').value.trim(),
        fantasia: document.getElementById('cliFantasia').value.trim(),
        cuit: document.getElementById('cliCuit').value.trim(),
        iva: document.getElementById('cliIva').value,
        telefono: document.getElementById('cliTelefono').value.trim(),
        email: document.getElementById('cliEmail').value.trim(),
        honorario: Number(document.getElementById('cliHonorario').value) || 0,
        modulos,
        claves,
        notas: document.getElementById('cliNotas').value.trim(),
        categoriaMono: document.getElementById('cliCategoriaMono').value,
        facturacionMensual: id ? (db.clientes.find(c => c.id === id)?.facturacionMensual || {}) : {},
        fechaInicio: document.getElementById('cliFechaInicio').value || getPeriodoActivo(),
        deudaInicial: Number(document.getElementById('cliDeudaInicial').value) || 0,


    };

    if (id) {
        const idx = db.clientes.findIndex(c => c.id === id);
        if (idx !== -1) db.clientes[idx] = datosCliente;
    } else {
        db.clientes.push(datosCliente);
    }

    const periodo = getPeriodoActivo();
    asegurarPeriodo(periodo);
    // Si es nuevo o cambió honorario base, actualizamos pactado si estaba en 0
    if (db.periodos[periodo]?.clientes[datosCliente.id]) {
        const reg = db.periodos[periodo].clientes[datosCliente.id];
        if (!id) reg.cobro.pactado = datosCliente.honorario;
    }

    Object.keys(db.periodos).forEach(per => {
        const reg = db.periodos[per]?.clientes[datosCliente.id];
        if (reg && per < datosCliente.fechaInicio && (Number(reg.cobro.pagado) || 0) === 0) {
            reg.cobro.pactado = 0;
            reg.cobro.medio = 'No activo';
            reg.tareas = [];
    }
});


    guardarDatos();
    cerrarModal('modalCliente');
    renderizarTodo();
    mostrarToast('✅ Cliente guardado correctamente');
}

function eliminarCliente(id) {
    if (!confirm('¿Seguro que querés eliminar este cliente del padrón?')) return;
    db.clientes = db.clientes.filter(c => c.id !== id);
    Object.keys(db.periodos).forEach(per => {
        delete db.periodos[per].clientes[id];
    });
    guardarDatos();
    renderizarTodo();
    mostrarToast('🗑️ Cliente eliminado');
}

function cerrarModal(modalId) {
    document.getElementById(modalId).classList.remove('open');
}

// ==========================================
// EXPORTAR E IMPORTAR RESPALDO JSON
// ==========================================
function exportarDatos() {
    const dataStr = JSON.stringify(db, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const fecha = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `respaldo_estudio_${fecha}.json`;
    a.click();
    URL.revokeObjectURL(url);
    mostrarToast('⬇️ Respaldo descargado');
}

function importarDatos(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            const parsed = JSON.parse(e.target.result);
            if (parsed && Array.isArray(parsed.clientes) && parsed.periodos) {
                db = parsed;
                guardarDatos();
                renderizarTodo();
                mostrarToast('⬆️ Datos restaurados con éxito');
            } else {
                alert('El archivo JSON no tiene el formato válido del sistema.');
            }
        } catch (err) {
            alert('Error al leer el archivo JSON.');
        }
        event.target.value = '';
    };
    reader.readAsText(file);
}

// ==========================================
// ESCALA MONOTRIBUTO Y FICHA DETALLADA (24 MESES)
// ==========================================
const ESCALA_MONO_DEFAULT = {
    A: 10277988.13,
    B: 15058447.71,
    C: 21113696.52,
    D: 30628651.43,
    E: 30833964.37,
    F: 38642048.36,
    G: 46211109.37,
    H: 70113407.33,
    I: 78479211.62,
    J: 89872640.30,
    K: 108357084.05
};

let clienteDetalleId = null;

function getEscalaMono() {
    if (!db.escalaMono) {
        db.escalaMono = { ...ESCALA_MONO_DEFAULT };
        guardarDatos();
    }
    return db.escalaMono;
}

function calcularCategoriaCorrespondiente(total12Meses) {
    const escala = getEscalaMono();
    const cats = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
    for (const c of cats) {
        if (total12Meses <= (Number(escala[c]) || 0)) {
            return c;
        }
    }
    return 'EXCEDIDO';
}

function generarUltimos24Meses(periodoBase) {
    const [anioStr, mesStr] = periodoBase.split('-');
    let anio = parseInt(anioStr, 10);
    let mes = parseInt(mesStr, 10);
    const meses = [];

    for (let i = 0; i < 24; i++) {
        meses.unshift(`${anio}-${String(mes).padStart(2, '0')}`);
        mes--;
        if (mes === 0) {
            mes = 12;
            anio--;
        }
    }
    return meses;
}

function formatearMesCorto(ym) {
    const nombres = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const [a, m] = ym.split('-');
    return `${nombres[parseInt(m, 10) - 1]} ${a}`;
}

function formatearMonedaDecimales(num) {
    return '$ ' + (Number(num) || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function abrirDetalleCliente(id) {
    if (!id) return;
    clienteDetalleId = id;

    document.querySelectorAll('.vista').forEach(v => v.classList.remove('active'));
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.getElementById('vista-detalle').classList.add('active');
    document.getElementById('tab-detalle-btn').classList.add('active');

    actualizarSelectorDetalle();
    renderizarDetalleCliente();
}

function actualizarSelectorDetalle() {
    const sel = document.getElementById('selectorClienteDetalle');
    if (!sel) return;
    sel.innerHTML = '<option value="">-- Seleccioná un cliente --</option>' +
        db.clientes.map(c => `<option value="${c.id}" ${c.id === clienteDetalleId ? 'selected' : ''}>${c.nombre} (${c.iva}${c.iva === 'Monotributo' ? ' Cat. ' + (c.categoriaMono || 'A') : ''})</option>`).join('');
}

function actualizarFacturacionMes(clienteId, ym, valor) {
    const cli = db.clientes.find(c => c.id === clienteId);
    if (!cli) return;
    if (!cli.facturacionMensual) cli.facturacionMensual = {};
    cli.facturacionMensual[ym] = parseFloat(valor) || 0;
    guardarDatos();
    renderizarDetalleCliente();
}
function renderizarDetalleCliente() {
    const cont = document.getElementById('contenido-detalle');
    const cli = db.clientes.find(c => c.id === clienteDetalleId);
    if (!cli) {
        cont.innerHTML = '<div class="arca-card"><p class="card-meta">Seleccioná un cliente arriba o hacé clic sobre su nombre en el Tablero/Padrón.</p></div>';
        return;
    }

    if (!cli.facturacionMensual) cli.facturacionMensual = {};

    const periodoActivo = getPeriodoActivo();
    const lista24 = generarUltimos24Meses(periodoActivo);
    const ultimos12 = lista24.slice(12);
    const anteriores12 = lista24.slice(0, 12);

    const total12 = ultimos12.reduce((acc, ym) => acc + (Number(cli.facturacionMensual[ym]) || 0), 0);
    const sem1_ult12 = ultimos12.slice(0, 6).reduce((acc, ym) => acc + (Number(cli.facturacionMensual[ym]) || 0), 0);
    const sem2_ult12 = ultimos12.slice(6, 12).reduce((acc, ym) => acc + (Number(cli.facturacionMensual[ym]) || 0), 0);

    const totalAnt12 = anteriores12.reduce((acc, ym) => acc + (Number(cli.facturacionMensual[ym]) || 0), 0);
    const sem1_ant12 = anteriores12.slice(0, 6).reduce((acc, ym) => acc + (Number(cli.facturacionMensual[ym]) || 0), 0);
    const sem2_ant12 = anteriores12.slice(6, 12).reduce((acc, ym) => acc + (Number(cli.facturacionMensual[ym]) || 0), 0);

    const escala = getEscalaMono();
    const catActual = cli.categoriaMono || 'A';
    const topeActual = Number(escala[catActual]) || 0;
    const pctConsumido = topeActual > 0 ? (total12 / topeActual) * 100 : 0;
    const saldoDisponible = topeActual - total12;
    const progClass = pctConsumido > 100 ? 'prog-danger' : (pctConsumido >= 80 ? 'prog-warn' : 'prog-ok');

    const catRecatActual = calcularCategoriaCorrespondiente(total12);
    const catRecatAnterior = calcularCategoriaCorrespondiente(totalAnt12);

    let bloqueArcaHTML = '';
    if (cli.iva === 'Monotributo') {
        bloqueArcaHTML = `
            <div class="arca-card">
                <div class="arca-header">
                    <div>
                        <div class="arca-subtitle">FACTURACIÓN ÚLTIMOS 12 MESES (${formatearMesCorto(ultimos12[0])} - ${formatearMesCorto(ultimos12[11])})</div>
                        <div class="arca-big-number">
                            ${formatearMonedaDecimales(total12)}
                            <span class="arca-tope">/ ${formatearMonedaDecimales(topeActual)}</span>
                        </div>
                    </div>
                    <span class="cat-pill">Cat. ${catActual}</span>
                </div>

                <div class="progress-track">
                    <div class="progress-fill ${progClass}" style="width: ${Math.min(pctConsumido, 100)}%"></div>
                </div>
                <div style="display:flex; justify-content:space-between; font-size:13px; color:var(--muted);">
                    <span><strong>${pctConsumido.toFixed(1).replace('.', ',')}% consumido</strong></span>
                    <span>${saldoDisponible >= 0 ? 'Disponible a facturar: <strong style="color:var(--success)">' + formatearMonedaDecimales(saldoDisponible) + '</strong>' : '<strong style="color:var(--danger)">Excedido por ' + formatearMonedaDecimales(Math.abs(saldoDisponible)) + '</strong>'}</span>
                </div>

                <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap:16px; margin-top:20px;">
                    <div class="semestre-box">
                        <div style="padding:10px 16px; background:#f1f5f9; font-size:12px; font-weight:700; color:#475569;">
                            📅 CONTROL SEMESTRAL ANTERIOR (${formatearMesCorto(anteriores12[0])} – ${formatearMesCorto(anteriores12[11])})
                        </div>
                        <div class="semestre-row">
                            <span>1.er semestre (${formatearMesCorto(anteriores12[0])} - ${formatearMesCorto(anteriores12[5])})</span>
                            <span>${formatearMonedaDecimales(sem1_ant12)}</span>
                        </div>
                        <div class="semestre-row">
                            <span>2.º semestre (${formatearMesCorto(anteriores12[6])} - ${formatearMesCorto(anteriores12[11])})</span>
                            <span>${formatearMonedaDecimales(sem2_ant12)}</span>
                        </div>
                        <div class="semestre-row">
                            <span>TOTAL ANUAL</span>
                            <span>${formatearMonedaDecimales(totalAnt12)} &nbsp;<span class="cat-pill">Cat. ${catRecatAnterior}</span></span>
                        </div>
                    </div>

                    <div class="semestre-box">
                        <div style="padding:10px 16px; background:#eff6ff; font-size:12px; font-weight:700; color:var(--primary);">
                            📅 CONTROL SEMESTRAL ACTUAL (${formatearMesCorto(ultimos12[0])} – ${formatearMesCorto(ultimos12[11])})
                        </div>
                        <div class="semestre-row">
                            <span>1.er semestre (${formatearMesCorto(ultimos12[0])} - ${formatearMesCorto(ultimos12[5])})</span>
                            <span>${formatearMonedaDecimales(sem1_ult12)}</span>
                        </div>
                        <div class="semestre-row">
                            <span>2.º semestre (${formatearMesCorto(ultimos12[6])} - ${formatearMesCorto(ultimos12[11])})</span>
                            <span>${formatearMonedaDecimales(sem2_ult12)}</span>
                        </div>
                        <div class="semestre-row">
                            <span>TOTAL ANUAL</span>
                            <span>${formatearMonedaDecimales(total12)} &nbsp;<span class="cat-pill">Cat. ${catRecatActual}</span></span>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }

    const inputs24HTML = lista24.map((ym, idx) => {
        const val = cli.facturacionMensual[ym] || '';
        const esUltimos12 = idx >= 12;
        return `
            <div class="mes-input-card" style="${esUltimos12 ? 'border-left: 3px solid var(--primary);' : ''}">
                <label>
                    <span>${formatearMesCorto(ym)}</span>
                    <small style="color:var(--muted)">${esUltimos12 ? 'Últ. 12m' : 'Ant. 12m'}</small>
                </label>
                <input type="number" step="0.01" placeholder="0,00" value="${val}"
                    onchange="actualizarFacturacionMes('${cli.id}', '${ym}', this.value)">
            </div>
        `;
    }).join('');

    cont.innerHTML = `
        <div class="arca-card" style="padding:18px 24px;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                <div>
                    <h2 style="font-size:20px;">${cli.nombre}</h2>
                    <div class="card-meta">CUIT: ${cli.cuit} • ${cli.iva}${cli.iva === 'Monotributo' ? ' • Categoría ' + catActual : ''}</div>
                </div>
                <button class="btn btn-sm btn-outline" onclick="editarCliente('${cli.id}')">✏️ Editar Ficha / Categoría</button>
            </div>
        </div>
        ${bloqueArcaHTML}
        ${renderizarBloqueDomestica(cli, periodoActivo)}

        ${(cli.iva === 'Monotributo' || cli.iva === 'Responsable Inscripto') ? `<div class="arca-card">...</div>` : ''}
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                <h3 style="font-size:16px;">📊 Facturación Mensual (Últimos 24 Meses)</h3>
                <small style="color:var(--muted);">Los cambios recalculan los topes y semestres al instante</small>
            </div>
            <div class="grid-24-meses">${inputs24HTML}</div>
        </div>
    `;
}

function abrirModalTablaMono() {
    const escala = getEscalaMono();
    const cont = document.getElementById('inputsEscalaMono');
    cont.innerHTML = Object.keys(ESCALA_MONO_DEFAULT).map(cat => `
        <div class="form-group" style="flex-direction:row; align-items:center; justify-content:space-between; gap:10px;">
            <label style="min-width:110px;">Categoría <strong>${cat}</strong></label>
            <input type="number" step="0.01" id="escala_cat_${cat}" value="${escala[cat]}" required style="text-align:right; flex:1;">
        </div>
    `).join('');
    document.getElementById('modalEscala').classList.add('open');
}

function guardarEscalaMono(e) {
    e.preventDefault();
    const nueva = {};
    Object.keys(ESCALA_MONO_DEFAULT).forEach(cat => {
        nueva[cat] = parseFloat(document.getElementById('escala_cat_' + cat).value) || 0;
    });
    db.escalaMono = nueva;
    guardarDatos();
    cerrarModal('modalEscala');
    renderizarDetalleCliente();
    mostrarToast('⚙️ Escala de Monotributo actualizada');
}

// ==========================================
// MÓDULO LIQUIDACIÓN EMPLEADA DOMÉSTICA
// ==========================================
function toggleCategoriaMono() {
    const iva = document.getElementById('cliIva').value;
    const grupo = document.getElementById('grupoCategoriaMono');
    if (grupo) {
        grupo.style.display = (iva === 'Monotributo') ? 'flex' : 'none';
    }
}

function getDatosDomestica(cli, periodo) {
    if (!cli.domesticaData) cli.domesticaData = {};
    if (!cli.domesticaData[periodo]) {
        cli.domesticaData[periodo] = {
            modo: 'estandar',
            horas: 16,
            valorHora: 4170.52,
            antiguedadPct: 3,
            bono: 0,
            sac: 0,
            viaticos: 0,
            montoVep: 0,
            valorHoraPactado: 8200,
            valorBoleto: 1807.70,
            viajesPorDia: 4,
            bonoJornadas: 0,
            montoVepJornadas: 0,
            dias: [
                { fecha: 'Semana 1', trabajadas: 0, liquidadas: 0, asistio: true },
                { fecha: 'Semana 2', trabajadas: 0, liquidadas: 0, asistio: true },
                { fecha: 'Semana 3', trabajadas: 0, liquidadas: 0, asistio: true },
                { fecha: 'Semana 4', trabajadas: 0, liquidadas: 0, asistio: true }
            ]
        };
    }
    return cli.domesticaData[periodo];
}

function renderizarBloqueDomestica(cli, periodo) {
    if (!(cli.modulos || []).includes('domestica')) return '';
    const d = getDatosDomestica(cli, periodo);

    if (d.modo === 'estandar') {
        const basico = (Number(d.horas) || 0) * (Number(d.valorHora) || 0);
        const antiguedad = basico * ((Number(d.antiguedadPct) || 0) / 100);
        const total = basico + antiguedad + (Number(d.bono) || 0) + (Number(d.sac) || 0) + (Number(d.viaticos) || 0);

        return `
            <div class="arca-card">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
                    <div>
                        <h3 style="font-size:16px;">🏠 Liquidación Empleada Doméstica (${formatearMesCorto(periodo)})</h3>
                        <small class="card-meta">Modalidad: Por Hora / Escala con Antigüedad</small>
                    </div>
                    <div style="display:flex; gap:8px;">
                        <button class="btn btn-sm btn-outline" onclick="copiarMesAnteriorDomestica('${cli.id}')">📋 Copiar mes anterior</button>
                        <select onchange="cambiarModoDomestica('${cli.id}', this.value)" style="padding:6px 10px; border-radius:6px; border:1px solid var(--border); font-size:12px; font-weight:600;">
                            <option value="estandar" selected>Modo: Estándar / Escala</option>
                            <option value="jornadas">Modo: Jornadas + Viáticos</option>
                        </select>
                    </div>
                </div>
                <div class="dom-grid-2">
                    <table class="dom-table">
                        <tr><th>Horas Trabajadas</th><td><input type="number" step="0.5" value="${d.horas}" onchange="updDom('${cli.id}', 'horas', this.value)"></td></tr>
                        <tr><th>Valor Hora ($)</th><td><input type="number" step="0.01" value="${d.valorHora}" onchange="updDom('${cli.id}', 'valorHora', this.value)"></td></tr>
                        <tr><th>Antigüedad (%)</th><td><input type="number" step="0.5" value="${d.antiguedadPct}" onchange="updDom('${cli.id}', 'antiguedadPct', this.value)"></td></tr>
                        <tr><th>Monto VEP / Cargas ($)</th><td><input type="number" step="0.01" value="${d.montoVep}" onchange="updDom('${cli.id}', 'montoVep', this.value)"></td></tr>
                    </table>
                    <table class="dom-table">
                        <tr><td>Básico (${d.horas} hs)</td><td style="text-align:right; font-weight:600;">${formatearMonedaDecimales(basico)}</td></tr>
                        <tr><td>Antigüedad (${d.antiguedadPct}%)</td><td style="text-align:right; font-weight:600;">${formatearMonedaDecimales(antiguedad)}</td></tr>
                        <tr><td>Bono ($)</td><td><input type="number" step="0.01" value="${d.bono}" onchange="updDom('${cli.id}', 'bono', this.value)"></td></tr>
                        <tr><td>SAC ($)</td><td><input type="number" step="0.01" value="${d.sac}" onchange="updDom('${cli.id}', 'sac', this.value)"></td></tr>
                        <tr><td>Viáticos ($)</td><td><input type="number" step="0.01" value="${d.viaticos}" onchange="updDom('${cli.id}', 'viaticos', this.value)"></td></tr>
                    </table>
                </div>
                <div class="dom-total-box">
                    <div>
                        <span style="font-size:12px; color:var(--muted); font-weight:700;">TOTAL RECIBO A PAGAR</span>
                        <div style="font-size:24px; font-weight:800; color:var(--primary);">${formatearMonedaDecimales(total)}</div>
                    </div>
                    <div style="text-align:right;">
                        <span style="font-size:12px; color:var(--muted);">VEP Cargas: <strong>${formatearMonedaDecimales(d.montoVep)}</strong></span><br>
                        <button class="btn btn-sm btn-primary" style="margin-top:6px;" onclick="copiarResumenDomestica('${cli.id}')">📋 Copiar Resumen WhatsApp</button>
                    </div>
                </div>
            </div>
        `;
    }
    // MODO JORNADAS + VIÁTICOS POR DÍA ASISTIDO
    let totTrab = 0, totLiq = 0, diasAsistidos = 0;
    const filasDias = (d.dias || []).map((dia, i) => {
        totTrab += Number(dia.trabajadas) || 0;
        totLiq += Number(dia.liquidadas) || 0;
        if (dia.asistio) diasAsistidos++;
        return `
            <tr>
                <td><input type="text" class="txt-left" value="${dia.fecha}" onchange="updDomDia('${cli.id}', ${i}, 'fecha', this.value)"></td>
                <td><input type="number" step="0.5" value="${dia.trabajadas}" onchange="updDomDia('${cli.id}', ${i}, 'trabajadas', this.value)"></td>
                <td><input type="number" step="0.5" value="${dia.liquidadas}" onchange="updDomDia('${cli.id}', ${i}, 'liquidadas', this.value)"></td>
                <td style="text-align:center;">
                    <input type="checkbox" ${dia.asistio ? 'checked' : ''} onchange="updDomDia('${cli.id}', ${i}, 'asistio', this.checked)" style="width:auto;">
                </td>
                <td style="text-align:center;">
                    <button class="btn-danger-ghost" onclick="eliminarDiaDom('${cli.id}', ${i})">&times;</button>
                </td>
            </tr>
        `;
    }).join('');

    const sueldo = totLiq * (Number(d.valorHoraPactado) || 0);
    const totalMicros = diasAsistidos * (Number(d.viajesPorDia) || 0);
    const importeMicro = totalMicros * (Number(d.valorBoleto) || 0);
    const totalGeneral = sueldo + importeMicro + (Number(d.bonoJornadas) || 0);

    return `
        <div class="arca-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
                <div>
                    <h3 style="font-size:16px;">🏠 Liquidación Empleada Doméstica (${formatearMesCorto(periodo)})</h3>
                    <small class="card-meta">Modalidad: Control de Jornadas + Viáticos / Boleto</small>
                </div>
                <div style="display:flex; gap:8px;">
                    <button class="btn btn-sm btn-outline" onclick="copiarMesAnteriorDomestica('${cli.id}')">📋 Copiar mes anterior</button>
                    <select onchange="cambiarModoDomestica('${cli.id}', this.value)" style="padding:6px 10px; border-radius:6px; border:1px solid var(--border); font-size:12px; font-weight:600;">
                        <option value="estandar">Modo: Estándar / Escala</option>
                        <option value="jornadas" selected>Modo: Jornadas + Viáticos</option>
                    </select>
                </div>
            </div>

            <div class="dom-grid-2">
                <div>
                    <table class="dom-table">
                        <thead>
                            <tr>
                                <th>Día / Fecha</th>
                                <th style="width:85px;">Trabajadas</th>
                                <th style="width:85px;">Liquidadas</th>
                                <th style="width:65px;">Asistió</th>
                                <th style="width:35px;"></th>
                            </tr>
                        </thead>
                        <tbody>${filasDias}</tbody>
                        <tfoot>
                            <tr style="background:#f8fafc; font-weight:700;">
                                <td>TOTAL HORAS</td>
                                <td style="text-align:right;">${totTrab}</td>
                                <td style="text-align:right;">${totLiq}</td>
                                <td style="text-align:center;">${diasAsistidos} d</td>
                                <td></td>
                            </tr>
                        </tfoot>
                    </table>
                    <button class="btn btn-sm btn-outline" style="margin-top:8px;" onclick="agregarDiaDom('${cli.id}')">+ Agregar Jornada</button>
                </div>

                <table class="dom-table">
                    <tr><th>Valor Hora Pactado ($)</th><td><input type="number" step="0.01" value="${d.valorHoraPactado}" onchange="updDom('${cli.id}', 'valorHoraPactado', this.value)"></td></tr>
                    <tr><th>Valor Boleto / Micro ($)</th><td><input type="number" step="0.01" value="${d.valorBoleto}" onchange="updDom('${cli.id}', 'valorBoleto', this.value)"></td></tr>
                    <tr><th>Viajes por día asistido</th><td><input type="number" step="1" value="${d.viajesPorDia}" onchange="updDom('${cli.id}', 'viajesPorDia', this.value)"></td></tr>
                    <tr><td>Sueldo (${totLiq} hs)</td><td style="text-align:right; font-weight:600;">${formatearMonedaDecimales(sueldo)}</td></tr>
                    <tr><td>Viáticos (${totalMicros} viajes)</td><td style="text-align:right; font-weight:600;">${formatearMonedaDecimales(importeMicro)}</td></tr>
                    <tr><td>Bono ($)</td><td><input type="number" step="0.01" value="${d.bonoJornadas}" onchange="updDom('${cli.id}', 'bonoJornadas', this.value)"></td></tr>
                    <tr><td>VEP / Cargas ($)</td><td><input type="number" step="0.01" value="${d.montoVepJornadas}" onchange="updDom('${cli.id}', 'montoVepJornadas', this.value)"></td></tr>
                </table>
            </div>

            <div class="dom-total-box">
                <div>
                    <span style="font-size:12px; color:var(--muted); font-weight:700;">TOTAL A TRANSFERIR (SUELDO + VIÁTICOS + BONO)</span>
                    <div style="font-size:24px; font-weight:800; color:var(--primary);">${formatearMonedaDecimales(totalGeneral)}</div>
                </div>
                <div style="text-align:right;">
                    <span style="font-size:12px; color:var(--muted);">VEP Cargas: <strong>${formatearMonedaDecimales(d.montoVepJornadas)}</strong></span><br>
                    <button class="btn btn-sm btn-primary" style="margin-top:6px;" onclick="copiarResumenDomestica('${cli.id}')">📋 Copiar Resumen WhatsApp</button>
                </div>
            </div>
        </div>
    `;
}
function cambiarModoDomestica(clienteId, modo) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const d = getDatosDomestica(cli, getPeriodoActivo());
    d.modo = modo;
    guardarDatos();
    renderizarDetalleCliente();
}

function updDom(clienteId, campo, valor) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const d = getDatosDomestica(cli, getPeriodoActivo());
    d[campo] = parseFloat(valor) || 0;
    guardarDatos();
    renderizarDetalleCliente();
}

function updDomDia(clienteId, idx, campo, valor) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const d = getDatosDomestica(cli, getPeriodoActivo());
    d.dias[idx][campo] = (campo === 'fecha' || campo === 'asistio') ? valor : (parseFloat(valor) || 0);
    guardarDatos();
    renderizarDetalleCliente();
}

function agregarDiaDom(clienteId) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const d = getDatosDomestica(cli, getPeriodoActivo());
    d.dias.push({ fecha: 'Día ' + (d.dias.length + 1), trabajadas: 0, liquidadas: 0, asistio: true });
    guardarDatos();
    renderizarDetalleCliente();
}

function eliminarDiaDom(clienteId, idx) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const d = getDatosDomestica(cli, getPeriodoActivo());
    d.dias.splice(idx, 1);
    guardarDatos();
    renderizarDetalleCliente();
}

function copiarMesAnteriorDomestica(clienteId) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const periodo = getPeriodoActivo();
    const [anioStr, mesStr] = periodo.split('-');
    let anio = parseInt(anioStr, 10);
    let mes = parseInt(mesStr, 10) - 1;
    if (mes === 0) { mes = 12; anio--; }
    const mesAnt = `${anio}-${String(mes).padStart(2, '0')}`;

    if (!cli.domesticaData || !cli.domesticaData[mesAnt]) {
        alert('No hay datos cargados en el mes anterior (' + formatearMesCorto(mesAnt) + ') para copiar.');
        return;
    }
    cli.domesticaData[periodo] = JSON.parse(JSON.stringify(cli.domesticaData[mesAnt]));
    guardarDatos();
    renderizarDetalleCliente();
    mostrarToast('📋 Datos copiados de ' + formatearMesCorto(mesAnt));
}

function copiarResumenDomestica(clienteId) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const periodo = getPeriodoActivo();
    const d = getDatosDomestica(cli, periodo);
    let texto = '';

    if (d.modo === 'estandar') {
        const basico = (Number(d.horas) || 0) * (Number(d.valorHora) || 0);
        const ant = basico * ((Number(d.antiguedadPct) || 0) / 100);
        const total = basico + ant + (Number(d.bono) || 0) + (Number(d.sac) || 0) + (Number(d.viaticos) || 0);
        texto = `Hola! Te paso la liquidación de Empleada Doméstica (${formatearMesCorto(periodo)}):\n` +
                `• Horas: ${d.horas} hs ($${d.valorHora})\n` +
                `• Básico: ${formatearMonedaDecimales(basico)}\n` +
                `• Antigüedad (${d.antiguedadPct}%): ${formatearMonedaDecimales(ant)}\n` +
                (Number(d.bono) ? `• Bono: ${formatearMonedaDecimales(d.bono)}\n` : '') +
                (Number(d.sac) ? `• SAC: ${formatearMonedaDecimales(d.sac)}\n` : '') +
                (Number(d.viaticos) ? `• Viáticos: ${formatearMonedaDecimales(d.viaticos)}\n` : '') +
                `👉 *Total Recibo: ${formatearMonedaDecimales(total)}*\n` +
                `👉 *VEP Cargas Sociales: ${formatearMonedaDecimales(d.montoVep)}*`;
    } else {
        const totLiq = (d.dias || []).reduce((a, b) => a + (Number(b.liquidadas) || 0), 0);
        const diasAsist = (d.dias || []).filter(x => x.asistio).length;
        const sueldo = totLiq * (Number(d.valorHoraPactado) || 0);
        const viajes = diasAsist * (Number(d.viajesPorDia) || 0);
        const viaticos = viajes * (Number(d.valorBoleto) || 0);
        const total = sueldo + viaticos + (Number(d.bonoJornadas) || 0);
        texto = `Hola! Te paso el detalle de Empleada Doméstica (${formatearMesCorto(periodo)}):\n` +
                `• Horas liquidadas: ${totLiq} hs (${formatearMonedaDecimales(sueldo)})\n` +
                `• Viáticos (${viajes} viajes): ${formatearMonedaDecimales(viaticos)}\n` +
                (Number(d.bonoJornadas) ? `• Bono: ${formatearMonedaDecimales(d.bonoJornadas)}\n` : '') +
                `👉 *Total a transferir: ${formatearMonedaDecimales(total)}*\n` +
                `👉 *VEP Cargas Sociales: ${formatearMonedaDecimales(d.montoVepJornadas)}*`;
    }
    copiarTexto(texto);
}
// ==========================================
// SINCRONIZACIÓN EN NUBE (GITHUB GIST PRIVADO)
// ==========================================
const GH_TOKEN_KEY = 'estudio_gh_token';
const GH_GIST_KEY = 'estudio_gh_gist_id';

function configurarGitHubSync() {
    const tokenActual = localStorage.getItem(GH_TOKEN_KEY) || '';
    const gistActual = localStorage.getItem(GH_GIST_KEY) || '';

    const nuevoToken = prompt('1) Pegá tu GitHub Token (ghp_...):', tokenActual);
    if (nuevoToken === null) return;
    localStorage.setItem(GH_TOKEN_KEY, nuevoToken.trim());

    const nuevoGist = prompt('2) Pegá el Gist ID (si es tu primera compu dejalo vacío y se crea solo al apretar "Grabar"):', gistActual);
    if (nuevoGist !== null) {
        localStorage.setItem(GH_GIST_KEY, nuevoGist.trim());
    }
    mostrarToast('🔑 Configuración de Sync guardada en esta compu');
}

const GH_API_URL = 'https://api.github.com/gists';

async function guardarEnGitHub() {
    const token = localStorage.getItem(GH_TOKEN_KEY);
    if (!token) {
        alert('Primero configurá tu Token haciendo clic en "🔑 Sync".');
        configurarGitHubSync();
        return;
    }

    let gistId = localStorage.getItem(GH_GIST_KEY);
    mostrarToast('⏳ Grabando en GitHub...');

    db.ultimaActualizacion = new Date().toISOString();

    const payload = {
        description: 'Base de Datos Estudio Contable (Privado)',
        public: false,
        files: {
            'estudio_db.json': {
                content: JSON.stringify(db, null, 2)
            }
        }
    };

    try {
        const url = gistId ? `${GH_API_URL}/${gistId}` : GH_API_URL;
        const method = gistId ? 'PATCH' : 'POST';

        const res = await fetch(url, {
            method,
            headers: {
                'Authorization': `Bearer ${token}`,
                'Accept': 'application/vnd.github+json',
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload)
        });

        if (res.status === 409) {
            mostrarToast('☁️ La nube ya tenía estos mismos datos al día');
            return;
        }

        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.message || ('HTTP ' + res.status));
        }
        const data = await res.json();

        if (!gistId && data.id) {
            localStorage.setItem(GH_GIST_KEY, data.id);
            alert(`✅ ¡Base creada en GitHub!\n\nTu Gist ID es:\n${data.id}\n\nCopialo y pegalo en tu otra computadora junto con tu Token para vincularlas.`);
        } else {
            mostrarToast('☁️ ¡Grabado en la nube con éxito!');
        }
    } catch (err) {
        console.error(err);
        alert('❌ Error de GitHub: ' + err.message);
    }
}


async function cargarDesdeGitHub(manual = false) {
    const token = localStorage.getItem(GH_TOKEN_KEY);
    const gistId = localStorage.getItem(GH_GIST_KEY);

    if (!token || !gistId) {
        if (manual) alert('Para leer desde la nube necesitás cargar tu Token y tu Gist ID en "🔑 Sync".');
        return;
    }

    if (manual) mostrarToast('🔄 Sincronizando desde GitHub...');

    try {
        const res = await fetch(`${GH_API_URL}/${gistId}?t=${Date.now()}`, {
            headers: {
                'Authorization': `Bearer ${token}`,
                'Accept': 'application/vnd.github+json'
            }
        });

        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.message || ('HTTP ' + res.status));
        }
        const data = await res.json();
        const contenido = data.files['estudio_db.json']?.content;

        if (contenido) {
            const parsed = JSON.parse(contenido);
            if (parsed && Array.isArray(parsed.clientes) && parsed.periodos) {
                db = parsed;
                guardarDatos();
                renderizarTodo();
                if (manual) mostrarToast('✅ Datos actualizados desde la nube');
            }
        }
    } catch (err) {
        console.error(err);
        if (manual) alert('❌ Error al leer de GitHub: ' + err.message);
    }
}
