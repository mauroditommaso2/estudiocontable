const STORAGE_KEY = 'estudio_contable_v1';

const PLANTILLAS_TAREAS = {
    monotributo: ['Control Facturación / Tope Mono', 'Verificar Débito / Enviar VEP Mono'],
    iva: ['Cargar Compras/Ventas y Liquidar IVA', 'Presentar DDJJ IVA y Enviar VEP'],
    autonomos: ['Verificar Débito / Generar VEP Autónomos'],
    iibb_local: ['Liquidar y Presentar DDJJ IIBB Local', 'Enviar VEP / Volante IIBB'],
    cm: ['Liquidar Coeficientes / SIFERE CM', 'Presentar DDJJ CM y Enviar VEP'],
    tasa_muni: ['Controlar / Enviar Tasa Municipal - APR'],
    domestica: ['Liquidar Recibo Empleada Doméstica', 'Generar y Enviar VEP Doméstica'],
    sueldos: ['Liquidar Recibos de Sueldo', 'Presentar F.931 y Enviar VEP'],
    facturar: ['Hacer facturas antes del 10'],
    plan_pago: ['Avisar Plan de Pago (15) / Controlar Débito (16)'],
    anticipo_ganancias: ['Controlar / Generar VEP Anticipo Ganancias (Vence 10)']

};

let db = { clientes: [], periodos: {} };
let clienteDetalleId = null;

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
        try { db = JSON.parse(raw); } catch (e) { console.error(e); }
    }
}

function guardarDatos() {
    db.localDirty = true;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    if (typeof actualizarBadgeSync === 'function') actualizarBadgeSync();
}


function getPeriodoActivo() {
    return document.getElementById('periodoActivo').value;
}

function parsearNumeroAR(val) {
    if (typeof val === 'number') return isNaN(val) ? 0 : val;
    if (!val) return 0;
    let s = String(val).trim().replace(/\$/g, '').replace(/\s/g, '');
    // Si tiene punto y coma (ej: 1.234.567,89) -> quitar puntos de miles y cambiar coma por punto
    if (s.includes(',') && s.includes('.')) {
        s = s.replace(/\./g, '').replace(',', '.');
    } else if (s.includes(',')) {
        // Solo tiene coma (ej: 1234,56)
        s = s.replace(',', '.');
    } else {
        // Solo tiene puntos: si hay más de un punto (1.234.567) o 3 dígitos exactos tras el punto (1.500), son miles
        const partes = s.split('.');
        if (partes.length > 2 || (partes.length === 2 && partes[1].length === 3)) {
            s = s.replace(/\./g, '');
        }
    }
    const num = parseFloat(s);
    return isNaN(num) ? 0 : num;
}

function formatearCifra(num, siempre2Decimales = false) {
    const n = Number(num) || 0;
    return n.toLocaleString('es-AR', {
        minimumFractionDigits: siempre2Decimales ? 2 : 0,
        maximumFractionDigits: 2
    });
}

function formatearMoneda(num) {
    return '$ ' + formatearCifra(num, false);
}

function formatearMonedaDecimales(num) {
    return '$ ' + formatearCifra(num, true);
}

// Helpers para inputs editables de cifras con formato 1.234.567,89
function alEnfocarCifra(input) {
    const num = parsearNumeroAR(input.value);
    input.value = num === 0 ? '' : String(num).replace('.', ',');
    input.select();
}

function alSalirCifra(input, siempreDec = false) {
    const num = parsearNumeroAR(input.value);
    input.value = num === 0 ? '' : formatearCifra(num, siempreDec);
}


function mostrarToast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 2500);
}

function copiarTexto(texto) {
    navigator.clipboard.writeText(texto);
    mostrarToast('📋 Copiado: ' + texto);
}

function asegurarPeriodo(periodo) {
    if (!db.periodos[periodo]) {
        db.periodos[periodo] = { clientes: {} };
    }
    const pData = db.periodos[periodo].clientes;
    const mesAnt = getPeriodoAnterior(periodo);
    const pAntData = db.periodos[mesAnt]?.clientes || {};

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
        } else if (correspondeCobro) {
            // Si el período ya existía, aseguramos que tenga las obligaciones nuevas tildadas
            const titulosActuales = pData[cli.id].tareas.map(t => t.titulo.replace(/^↪️\s*/, ''));
            generarTareasBase(cli.modulos, cli, periodo).forEach(tBase => {
                if (!titulosActuales.includes(tBase.titulo)) {
                    pData[cli.id].tareas.push(tBase);
                }
            });
        }

        // Arrastrar tareas MANUALES pendientes del mes anterior (incluso si el período ya existía)
        const regAnt = pAntData[cli.id];
        if (regAnt && Array.isArray(regAnt.tareas)) {
            const titulosEnEsteMes = pData[cli.id].tareas.map(t => t.titulo.replace(/^↪️\s*/, ''));
            regAnt.tareas.forEach(tAnt => {
                if (tAnt.automatica === false && tAnt.estado !== 'hecho') {
                    const tituloLimpio = tAnt.titulo.replace(/^↪️\s*/, '');
                    if (!titulosEnEsteMes.includes(tituloLimpio)) {
                        pData[cli.id].tareas.push({
                            id: 't_' + Math.random().toString(36).substr(2, 9),
                            titulo: '↪️ ' + tituloLimpio,
                            estado: tAnt.estado,
                            automatica: false
                        });
                        titulosEnEsteMes.push(tituloLimpio);
                    }
                }
            });
        }
    });
    guardarDatos();
}

function generarTareasBase(modulos = [], cli = null, periodo = '') {
    const lista = [];
    modulos.forEach(mod => {
        if (PLANTILLAS_TAREAS[mod]) {
            PLANTILLAS_TAREAS[mod].forEach(titulo => {
                lista.push({
                    id: 't_' + Math.random().toString(36).substr(2, 9),
                    titulo,
                    estado: 'pendiente',
                    automatica: true
                });
            });
        }
    });

    // Tareas Anuales automáticas según mes de gestión
    const mes = periodo ? periodo.split('-')[1] : '';
    if (mes === '04' && modulos.includes('iibb_local')) {
        lista.push({
            id: 't_' + Math.random().toString(36).substr(2, 9),
            titulo: '📅 Presentar DDJJ Anual IIBB ARBA',
            estado: 'pendiente',
            automatica: true
        });
    }
    if (mes === '06') {
        if (modulos.includes('cm')) {
            lista.push({
                id: 't_' + Math.random().toString(36).substr(2, 9),
                titulo: '📅 Presentar DDJJ Anual CM05 (Convenio)',
                estado: 'pendiente',
                automatica: true
            });
        }
        if (cli && cli.iva === 'Responsable Inscripto') {
            lista.push({
                id: 't_' + Math.random().toString(36).substr(2, 9),
                titulo: '📅 Presentar DDJJ Anual Impuesto a las Ganancias',
                estado: 'pendiente',
                automatica: true
            });
        }
    }

    return lista;
}

function cambiarVista(vistaId, btn) {
    document.querySelectorAll('.vista').forEach(v => v.classList.remove('active'));
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.getElementById('vista-' + vistaId).classList.add('active');
    if (btn) btn.classList.add('active');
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
    if (typeof renderizarAumentos === 'function') renderizarAumentos();
    if (typeof aplicarFormatoCifrasEnInputs === 'function') aplicarFormatoCifrasEnInputs();
}


function actualizarKPIs(periodo) {
    const pClientes = db.periodos[periodo]?.clientes || {};
    let tareasPend = 0, totalCobrado = 0, totalPendiente = 0;

    db.clientes.forEach(cli => {
        const reg = pClientes[cli.id];
        if (!reg) return;
        reg.tareas.forEach(t => { if (t.estado !== 'hecho') tareasPend++; });
        const pactado = Number(reg.cobro.pactado) || 0;
        const pagado = Number(reg.cobro.pagado) || 0;
        totalCobrado += pagado;
        if (pactado > pagado) totalPendiente += (pactado - pagado);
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
    const filtroEtapa = document.getElementById('filtroEtapaVencimiento')?.value || 'todas';
    const pClientes = db.periodos[periodo]?.clientes || {};
    contenedor.innerHTML = '';

    // Preparar y ordenar clientes por el vencimiento pendiente más cercano
    const listaProcesada = [];

    db.clientes.forEach(cli => {
        const reg = pClientes[cli.id];
        if (!reg) return;
        const coincide = cli.nombre.toLowerCase().includes(filtroTexto) || cli.cuit.toLowerCase().includes(filtroTexto) || (cli.fantasia || '').toLowerCase().includes(filtroTexto);
        if (!coincide) return;

        const tareasConVenc = reg.tareas.map(t => ({
            ...t,
            venc: calcularVencimientoTarea(t.titulo, cli, periodo, t.automatica !== false)
        }));

        // Ordenar tareas internas: pendientes con fecha más cercana arriba, hechas al final
        tareasConVenc.sort((a, b) => {
            if (a.estado === 'hecho' && b.estado !== 'hecho') return 1;
            if (a.estado !== 'hecho' && b.estado === 'hecho') return -1;
            const fa = a.venc.fecha ? a.venc.fecha.getTime() : 9999999999999;
            const fb = b.venc.fecha ? b.venc.fecha.getTime() : 9999999999999;
            return fa - fb;
        });

        if (filtroEtapa !== 'todas') {
            const tieneEtapa = tareasConVenc.some(t => t.venc.etapa === filtroEtapa);
            if (!tieneEtapa) return;
        }

        const pendientes = tareasConVenc.filter(t => t.estado !== 'hecho');
        if (filtroEstado === 'pendientes' && pendientes.length === 0) return;
        if (filtroEstado === 'completos' && pendientes.length > 0) return;

        // Fecha mínima pendiente para ordenar las tarjetas entre sí
        let minFechaPend = 9999999999999;
        pendientes.forEach(p => {
            if (p.venc.fecha && p.venc.fecha.getTime() < minFechaPend) {
                minFechaPend = p.venc.fecha.getTime();
            }
        });

        listaProcesada.push({ cli, reg, tareasConVenc, minFechaPend, cantPend: pendientes.length });
    });

    // Ordenar tarjetas: primero quienes tienen vencimientos más próximos; al final los 100% completados
    listaProcesada.sort((a, b) => {
        if (a.cantPend === 0 && b.cantPend > 0) return 1;
        if (a.cantPend > 0 && b.cantPend === 0) return -1;
        if (a.minFechaPend !== b.minFechaPend) return a.minFechaPend - b.minFechaPend;
        return a.cli.nombre.localeCompare(b.cli.nombre);
    });

    listaProcesada.forEach(({ cli, reg, tareasConVenc }) => {
 
        const badgeClass = cli.iva === 'Monotributo' ? 'badge-mono' : (cli.iva === 'Responsable Inscripto' ? 'badge-ri' : 'badge-otro');
        const saldo = (Number(reg.cobro.pactado) || 0) - (Number(reg.cobro.pagado) || 0);

        const tareasHTML = tareasConVenc.map(t => {
            const stClass = t.estado === 'hecho' ? 'st-hecho' : (t.estado === 'proceso' ? 'st-proceso' : 'st-pendiente');
            const stLabel = t.estado === 'hecho' ? '✔ Hecho' : (t.estado === 'proceso' ? '⏳ En proceso' : 'Pendiente');
            const badgeVenc = (t.venc.texto && t.estado !== 'hecho')
                ? `<span class="badge ${t.venc.clase}" style="font-size:10px; margin-left:4px;">${t.venc.texto}</span>`
                : '';

            return `<li class="task-item ${t.estado === 'hecho' ? 'done' : ''}">
                <span class="task-left" onclick="rotarEstadoTarea('${cli.id}', '${t.id}')">
                    <span>${t.titulo}${badgeVenc}</span>
                </span>
                <div style="display:flex; align-items:center; gap:4px;">
                    <button class="task-status-btn ${stClass}" onclick="rotarEstadoTarea('${cli.id}', '${t.id}')">${stLabel}</button>
                    <button class="btn-danger-ghost" onclick="eliminarTarea('${cli.id}', '${t.id}')">&times;</button>
                </div>
            </li>`;
        }).join('');

        const card = document.createElement('div');
        card.className = 'client-task-card';
        card.innerHTML = `
            <div>
                <div class="card-top">
                    <div>
                        <h3 class="client-link" onclick="abrirDetalleCliente('${cli.id}')">${cli.nombre}</h3>
                        <div class="card-meta">CUIT: ${cli.cuit} ${cli.fantasia ? '• ' + cli.fantasia : ''}</div>
                    </div>
                    <span class="badge ${badgeClass}">${cli.iva === 'Monotributo' ? 'Mono Cat. ' + (cli.categoriaMono || 'A') : cli.iva}</span>
                </div>
                <ul class="task-list">${tareasHTML || '<li class="card-meta">Sin tareas asignadas este mes.</li>'}</ul>
                <div class="add-custom-task">
                    <input type="text" id="nuevaTarea_${cli.id}" placeholder="+ Tarea puntual..." onkeydown="if(event.key==='Enter') agregarTareaPuntual('${cli.id}')">
                    <button class="btn btn-sm btn-outline" onclick="agregarTareaPuntual('${cli.id}')">Agregar</button>
                </div>
            </div>
            <div class="card-footer">
                <span>Honorario: <strong>${saldo <= 0 ? '✅ Al día' : '⚠️ Debe ' + formatearMoneda(saldo)}</strong></span>
                <button class="btn btn-sm btn-outline" onclick="abrirModalCobro('${cli.id}')">💰 Cobrar</button>
            </div>`;
        contenedor.appendChild(card);
    });
}

function rotarEstadoTarea(clienteId, tareaId) {
    const periodo = getPeriodoActivo();
    const tarea = db.periodos[periodo].clientes[clienteId].tareas.find(t => t.id === tareaId);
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
    db.periodos[getPeriodoActivo()].clientes[clienteId].tareas.push({
        id: 't_' + Math.random().toString(36).substr(2, 9), titulo, estado: 'pendiente', automatica: false
    });
    input.value = '';
    guardarDatos();
    renderizarTodo();
}

function eliminarTarea(clienteId, tareaId) {
    const reg = db.periodos[getPeriodoActivo()].clientes[clienteId];
    reg.tareas = reg.tareas.filter(t => t.id !== tareaId);
    guardarDatos();
    renderizarTodo();
}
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
                    <span class="copy-chip" onclick="copiarTexto('${c.usuario}')">${c.usuario || '-'}</span>
                    <span class="copy-chip" onclick="copiarTexto('${c.clave}')">🔑 ${c.clave || '-'}</span>
                </div>
            </div>`).join('');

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
            </div>`;
        contenedor.appendChild(card);
    });
}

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
    const lblMod = document.getElementById('lblValorModulo');
    if (lblMod) lblMod.textContent = formatearMoneda(getValorModulo());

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
        const deudaAnt = calcularDeudaAnterior(cli, periodo);
        const saldoMensualTotal = (pactado - pagado) + deudaAnt;

        const esRI = cli.iva === 'Responsable Inscripto';
        const gan = esRI ? getEstadoModulosGanancias(cli) : { pactados: 0, pagados: 0, pendientes: 0, pesosPendientes: 0 };
        const tieneAlgunaDeuda = saldoMensualTotal > 0 || gan.pendientes > 0;

        if (filtroPago === 'deuda' && !tieneAlgunaDeuda) return;
        if (filtroPago === 'pagado' && tieneAlgunaDeuda) return;

        const badgeGanHTML = esRI
            ? (gan.pendientes > 0
                ? `<div style="margin-top:4px; font-size:11px; color:#7e22ce; background:#f3e8ff; padding:3px 7px; border-radius:5px; display:inline-block;">
                     📐 Ganancias: Debe <strong>${gan.pendientes} mód.</strong> (${formatearMoneda(gan.pesosPendientes)})
                   </div>`
                : (gan.pactados > 0
                    ? `<div style="margin-top:4px; font-size:11px; color:var(--success);">📐 Ganancias: Saldado (${gan.pactados} mód.)</div>`
                    : ''))
            : '';

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>
                <strong class="client-link" onclick="abrirDetalleCliente('${cli.id}')">${cli.nombre}</strong><br>
                <small style="color:var(--muted)">${cli.cuit}</small>
                ${badgeGanHTML}
            </td>
            <td>${cli.iva}</td>
            <td>${formatearMoneda(pactado)}</td>
            <td style="color:var(--success); font-weight:600;">${formatearMoneda(pagado)}</td>
            <td style="color:${saldoMensualTotal > 0 ? 'var(--danger)' : 'var(--muted)'}; font-weight:700;">
                ${saldoMensualTotal > 0 ? formatearMoneda(saldoMensualTotal) : '✅ Saldado'}
                ${deudaAnt > 0 ? `<br><small style="font-weight:500;">(Incl. ${formatearMoneda(deudaAnt)} anterior)</small>` : ''}
            </td>
            <td>${reg.cobro.medio || 'Pendiente'}</td>
            <td>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    <button class="btn btn-sm btn-primary" onclick="abrirModalCobro('${cli.id}')">Abono Mes</button>
                    ${esRI ? `<button class="btn btn-sm btn-outline" onclick="abrirModalGananciasMod('${cli.id}')">📐 Ganancias</button>` : ''}
                </div>
            </td>`;
        tbody.appendChild(tr);
    });
}

function abrirModalCobro(clienteId) {
    const periodo = getPeriodoActivo();
    asegurarPeriodo(periodo);
    const cli = db.clientes.find(c => c.id === clienteId);
    const reg = db.periodos[periodo]?.clientes[clienteId];
    if (!cli || !reg) return;

    const deudaAnt = calcularDeudaAnterior(cli, periodo);
    document.getElementById('modalCobroTitulo').textContent = `Cobro: ${cli.nombre}`;
    document.getElementById('cobroClienteId').value = clienteId;
    document.getElementById('cobroPactado').value = reg.cobro.pactado;
    document.getElementById('cobroPagado').value = reg.cobro.pagado;
    document.getElementById('cobroMedio').value = reg.cobro.medio || 'Pendiente';

    const boxInfo = document.getElementById('infoDeudaAnteriorModal');
    const grupoAnt = document.getElementById('grupoPagoDeudaAnt');
    const inputAnt = document.getElementById('cobroDeudaAnt');

    if (boxInfo && grupoAnt && inputAnt) {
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

    let abonoAnt = Number(document.getElementById('cobroDeudaAnt')?.value) || 0;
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
    const porc = prompt('Ingresá el porcentaje de aumento a aplicar (ej: 15):');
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

function abrirModalCliente() {
    document.getElementById('modalClienteTitulo').textContent = 'Nuevo Cliente';
    document.getElementById('formCliente').reset();
    document.getElementById('clienteId').value = '';
    document.getElementById('cliFechaInicio').value = getPeriodoActivo();
    document.getElementById('cliDeudaInicial').value = 0;
    document.getElementById('contenedorClaves').innerHTML = '';
    agregarFilaClave('ARCA');
    toggleCategoriaMono();
    document.getElementById('modalCliente').classList.add('open');
}
function editarCliente(id) {
    const cli = db.clientes.find(c => c.id === id);
    if (!cli) return;

    document.getElementById('modalClienteTitulo').textContent = 'Editar Cliente';
    document.getElementById('clienteId').value = cli.id;
    document.getElementById('cliNombre').value = cli.nombre;
    document.getElementById('cliFantasia').value = cli.fantasia || '';
    document.getElementById('cliCuit').value = cli.cuit;
    document.getElementById('cliIva').value = cli.iva;
    document.getElementById('cliCategoriaMono').value = cli.categoriaMono || 'A';
    document.getElementById('cliTelefono').value = cli.telefono || '';
    document.getElementById('cliEmail').value = cli.email || '';
    document.getElementById('cliHonorario').value = cli.honorario || 0;
    document.getElementById('cliFechaInicio').value = cli.fechaInicio || getPeriodoActivo();
    document.getElementById('cliDeudaInicial').value = cli.deudaInicial || 0;
    document.getElementById('cliNotas').value = cli.notas || '';

    document.querySelectorAll('#modulosCheckboxes input').forEach(chk => {
        chk.checked = (cli.modulos || []).includes(chk.value);
    });

    const contClaves = document.getElementById('contenedorClaves');
    contClaves.innerHTML = '';
    (cli.claves || []).forEach(c => agregarFilaClave(c.ente, c.usuario, c.clave));

    toggleCategoriaMono();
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
        if (ente || usuario || clave) claves.push({ ente, usuario, clave });
    });

    const previo = id ? (db.clientes.find(c => c.id === id) || {}) : {};

    const datosCliente = {
        ...previo, // Conserva facturacionMensual, domesticaData, riData, monoCmData, aprData, gananciasModulos, etc.
        id: id || 'cli_' + Date.now(),
        nombre: document.getElementById('cliNombre').value.trim(),
        fantasia: document.getElementById('cliFantasia').value.trim(),
        cuit: document.getElementById('cliCuit').value.trim(),
        iva: document.getElementById('cliIva').value,
        categoriaMono: document.getElementById('cliCategoriaMono').value,
        telefono: document.getElementById('cliTelefono').value.trim(),
        email: document.getElementById('cliEmail').value.trim(),
        honorario: Number(document.getElementById('cliHonorario').value) || 0,
        fechaInicio: document.getElementById('cliFechaInicio').value || getPeriodoActivo(),
        deudaInicial: Number(document.getElementById('cliDeudaInicial').value) || 0,
        modulos,
        claves,
        notas: document.getElementById('cliNotas').value.trim()
    };

    if (id) {
        const idx = db.clientes.findIndex(c => c.id === id);
        if (idx !== -1) db.clientes[idx] = datosCliente;
    } else {
        db.clientes.push(datosCliente);
    }

    const periodo = getPeriodoActivo();
    asegurarPeriodo(periodo);

    // Solo ajustar el honorario pactado en meses anteriores al inicio si nunca se pagó (SIN tocar tareas)
    Object.keys(db.periodos).forEach(per => {
        const reg = db.periodos[per]?.clientes[datosCliente.id];
        if (reg && per < datosCliente.fechaInicio && (Number(reg.cobro.pagado) || 0) === 0) {
            reg.cobro.pactado = 0;
            reg.cobro.medio = 'No activo';
        }
    });

    if (db.periodos[periodo]?.clientes[datosCliente.id] && !id && periodo >= datosCliente.fechaInicio) {
        db.periodos[periodo].clientes[datosCliente.id].cobro.pactado = datosCliente.honorario;
    }

    guardarDatos();
    cerrarModal('modalCliente');
    renderizarTodo();
    mostrarToast('✅ Cliente guardado correctamente');
}

function eliminarCliente(id) {
    if (!confirm('¿Seguro que querés eliminar este cliente del padrón?')) return;
    db.clientes = db.clientes.filter(c => c.id !== id);
    Object.keys(db.periodos).forEach(per => { delete db.periodos[per].clientes[id]; });
    if (clienteDetalleId === id) clienteDetalleId = null;
    guardarDatos();
    renderizarTodo();
    mostrarToast('🗑️ Cliente eliminado');
}

function cerrarModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.remove('open');
}

function exportarDatos() {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `respaldo_estudio_${new Date().toISOString().slice(0, 10)}.json`;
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
                alert('El archivo JSON no tiene el formato válido.');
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
        if (total12Meses <= (Number(escala[c]) || 0)) return c;
    }
    return 'EXCEDIDO';
}

function generar4TandasSemestrales(periodoBase) {
    const [anioStr, mesStr] = periodoBase.split('-');
    const anio = parseInt(anioStr, 10);
    const mes = parseInt(mesStr, 10);

    // Semestre actual: 0 = Ene-Jun, 1 = Jul-Dic
    const semActual = mes <= 6 ? 0 : 1;

    // Queremos 4 tandas: 2 anteriores al semestre actual, el semestre actual, y 1 futuro
    // Índices relativos respecto al semestre actual: -2, -1, 0, +1
    const tandas = [];
    for (let offset = -2; offset <= 1; offset++) {
        const totalSem = (anio * 2 + semActual) + offset;
        const a = Math.floor(totalSem / 2);
        const s = totalSem % 2; // 0 = Ene-Jun, 1 = Jul-Dic
        const mesInicio = s === 0 ? 1 : 7;
        const meses = [];
        for (let m = mesInicio; m < mesInicio + 6; m++) {
            meses.push(`${a}-${String(m).padStart(2, '0')}`);
        }
        tandas.push({
            titulo: s === 0 ? `1.er Semestre ${a} (Ene – Jun)` : `2.º Semestre ${a} (Jul – Dic)`,
            anio: a,
            semestre: s + 1,
            meses
        });
    }
    return tandas; // [Tanda -2, Tanda -1, Tanda Actual, Tanda Siguiente]
}

function generarUltimos12Moviles(periodoBase) {
    const [anioStr, mesStr] = periodoBase.split('-');
    let anio = parseInt(anioStr, 10);
    let mes = parseInt(mesStr, 10);
    const meses = [];
    for (let i = 0; i < 12; i++) {
        meses.unshift(`${anio}-${String(mes).padStart(2, '0')}`);
        mes--;
        if (mes === 0) { mes = 12; anio--; }
    }
    return meses;
}


function formatearMesCorto(ym) {
    const nombres = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const [a, m] = ym.split('-');
    return `${nombres[parseInt(m, 10) - 1]} ${a}`;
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
    const monto = parsearNumeroAR(valor);
    cli.facturacionMensual[ym] = monto;

    if (cli.iva === 'Monotributo' && (cli.modulos || []).includes('iibb_local') && cli.riData?.[ym]?.iibbLocal?.length === 1) {
        cli.riData[ym].iibbLocal[0].monto = monto;
    }

    guardarDatos();
    renderizarDetalleCliente();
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
function renderizarDetalleCliente() {
    const cont = document.getElementById('contenido-detalle');
    const cli = db.clientes.find(c => c.id === clienteDetalleId);
    if (!cli) {
        cont.innerHTML = '<div class="arca-card"><p class="card-meta">Seleccioná un cliente arriba o hacé clic sobre su nombre en el Tablero/Padrón.</p></div>';
        return;
    }

    if (!cli.facturacionMensual) cli.facturacionMensual = {};
    const periodoGestion = getPeriodoActivo();
    const periodoActivo = getPeriodoLiquidado();

    const ultimos12 = generarUltimos12Moviles(periodoActivo);
    const tandas = generar4TandasSemestrales(periodoActivo);
    // tandas[0] = Sem -2 | tandas[1] = Sem -1 | tandas[2] = Sem Actual | tandas[3] = Sem +1

    const sumarMeses = (lista) => lista.reduce((acc, ym) => acc + (Number(cli.facturacionMensual[ym]) || 0), 0);

    const total12Movil = sumarMeses(ultimos12);
    const sumT0 = sumarMeses(tandas[0].meses);
    const sumT1 = sumarMeses(tandas[1].meses);
    const sumT2 = sumarMeses(tandas[2].meses);

    // Dos ventanas anuales de recategorización (Tanda 0 + Tanda 1) y (Tanda 1 + Tanda 2)
    const totalVentanaAnt = sumT0 + sumT1;
    const totalVentanaAct = sumT1 + sumT2;

    const escala = getEscalaMono();
    const catActual = cli.categoriaMono || 'A';
    const topeActual = Number(escala[catActual]) || 0;
    const pctConsumido = topeActual > 0 ? (total12Movil / topeActual) * 100 : 0;
    const saldoDisponible = topeActual - total12Movil;
    const progClass = pctConsumido > 100 ? 'prog-danger' : (pctConsumido >= 80 ? 'prog-warn' : 'prog-ok');

    const catVentanaAnt = calcularCategoriaCorrespondiente(totalVentanaAnt);
    const catVentanaAct = calcularCategoriaCorrespondiente(totalVentanaAct);

    let bloqueArcaHTML = '';
    if (cli.iva === 'Monotributo') {
        bloqueArcaHTML = `
            <div class="arca-card">
                <div class="arca-header">
                    <div>
                        <div class="arca-subtitle">FACTURACIÓN ÚLTIMOS 12 MESES MÓVILES (${formatearMesCorto(ultimos12[0])} - ${formatearMesCorto(ultimos12[11])})</div>
                        <div class="arca-big-number">
                            ${formatearMonedaDecimales(total12Movil)}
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
                            📅 RECATEGORIZACIÓN ANTERIOR (${formatearMesCorto(tandas[0].meses[0])} – ${formatearMesCorto(tandas[1].meses[5])})
                        </div>
                        <div class="semestre-row"><span>${tandas[0].titulo}</span><span>${formatearMonedaDecimales(sumT0)}</span></div>
                        <div class="semestre-row"><span>${tandas[1].titulo}</span><span>${formatearMonedaDecimales(sumT1)}</span></div>
                        <div class="semestre-row"><span>TOTAL ANUAL</span><span>${formatearMonedaDecimales(totalVentanaAnt)} &nbsp;<span class="cat-pill">Cat. ${catVentanaAnt}</span></span></div>
                    </div>
                    <div class="semestre-box">
                        <div style="padding:10px 16px; background:#eff6ff; font-size:12px; font-weight:700; color:var(--primary);">
                            📅 RECATEGORIZACIÓN ACTUAL (${formatearMesCorto(tandas[1].meses[0])} – ${formatearMesCorto(tandas[2].meses[5])})
                        </div>
                        <div class="semestre-row"><span>${tandas[1].titulo}</span><span>${formatearMonedaDecimales(sumT1)}</span></div>
                        <div class="semestre-row"><span>${tandas[2].titulo}</span><span>${formatearMonedaDecimales(sumT2)}</span></div>
                        <div class="semestre-row"><span>TOTAL ANUAL</span><span>${formatearMonedaDecimales(totalVentanaAct)} &nbsp;<span class="cat-pill">Cat. ${catVentanaAct}</span></span></div>
                    </div>
                </div>
            </div>`;
    }

    let bloqueRIHTML = cli.iva === 'Responsable Inscripto' ? renderizarBloqueRI(cli, periodoActivo) : '';
    let bloqueMonoCMHTML = (cli.iva === 'Monotributo' && (cli.modulos || []).includes('cm')) ? renderizarBloqueMonoCM(cli, periodoActivo) : '';

    let bloque24MesesHTML = '';
    if (cli.iva === 'Monotributo') {
        const tandasHTML = tandas.map((tanda, tIdx) => {
            const subtotalTanda = sumarMeses(tanda.meses);
            const esActual = tIdx === 2;
            const inputsTanda = tanda.meses.map(ym => {
                const val = cli.facturacionMensual[ym] || '';
                const esMesLiquidado = ym === periodoActivo;
                return `
                    <div class="mes-input-card" style="${esMesLiquidado ? 'border: 2px solid var(--primary); background:#eff6ff;' : ''}">
                        <label>
                            <span>${formatearMesCorto(ym)}</span>
                            ${esMesLiquidado ? '<small style="color:var(--primary); font-weight:700;">Liquidando</small>' : ''}
                        </label>
                        <input type="number" step="0.01" placeholder="0,00" value="${val}"
                            onchange="actualizarFacturacionMes('${cli.id}', '${ym}', this.value)">
                    </div>`;
            }).join('');

            return `
                <div style="border: 1px solid ${esActual ? 'var(--primary)' : 'var(--border)'}; border-radius: 10px; padding: 14px; margin-bottom: 14px; background: ${esActual ? '#f8fafc' : 'white'};">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                        <strong style="font-size:14px; color:${esActual ? 'var(--primary)' : 'var(--text)'};">${tanda.titulo} ${esActual ? '(Semestre en curso)' : ''}</strong>
                        <span class="cat-pill">Subtotal: ${formatearMonedaDecimales(subtotalTanda)}</span>
                    </div>
                    <div class="grid-24-meses" style="margin-top:0;">${inputsTanda}</div>
                </div>`;
        }).join('');

        bloque24MesesHTML = `
            <div class="arca-card">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
                    <h3 style="font-size:16px;">📊 Facturación por Tandas Semestrales (4 Semestres)</h3>
                    <small style="color:var(--muted);">Se desplazan automáticamente por semestre calendario (Ene-Jun / Jul-Dic)</small>
                </div>
                ${tandasHTML}
            </div>`;
    }

    cont.innerHTML = `
        <div class="arca-card" style="padding:18px 24px;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                <div>
                    <h2 style="font-size:20px;">${cli.nombre}</h2>
                    <div class="card-meta">
                        CUIT: ${cli.cuit} • ${cli.iva}${cli.iva === 'Monotributo' ? ' • Categoría ' + catActual : ''}
                        • <span class="badge badge-mono">Liquidando: ${formatearMesCorto(periodoActivo)} (Gestión ${formatearMesCorto(periodoGestion)})</span>
                    </div>
                </div>
                <button class="btn btn-sm btn-outline" onclick="editarCliente('${cli.id}')">✏️ Editar Ficha / Obligaciones</button>
            </div>
        </div>
        <div class="arca-card" style="padding:14px 24px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                <strong style="font-size:13px; color:#334155;">📝 Notas / Leyendas para Facturación</strong>
                <button class="btn btn-sm btn-outline" onclick="copiarTexto(document.getElementById('notasDetalle_${cli.id}').value)">📋 Copiar Nota</button>
            </div>
            <textarea id="notasDetalle_${cli.id}" rows="2" placeholder="Escribí acá leyendas para facturas, datos de obras sociales, CBU o recordatorios..."
                oninput="autoAjustarAltura(this)"
                onchange="updNotasDetalleCliente('${cli.id}', this.value)"
                style="width:100%; padding:8px 10px; border:1px solid var(--border); border-radius:8px; font-size:13px; overflow:hidden; resize:none;">${cli.notas || ''}</textarea>
        </div>

        ${bloqueRIHTML}
        ${bloqueMonoCMHTML}
        ${renderizarBloqueIIBBLocal(cli, periodoActivo)}
        ${renderizarBloqueAPR(cli, periodoActivo)}
        ${bloqueArcaHTML}
        ${renderizarBloqueDomestica(cli, periodoActivo)}
        ${bloque24MesesHTML}
    `;
        autoAjustarAltura(document.getElementById(`notasDetalle_${cli.id}`));
        if (typeof aplicarFormatoCifrasEnInputs === 'function') aplicarFormatoCifrasEnInputs();

}

function toggleCategoriaMono() {
    const iva = document.getElementById('cliIva').value;
    const grupo = document.getElementById('grupoCategoriaMono');
    if (grupo) grupo.style.display = (iva === 'Monotributo') ? 'flex' : 'none';
}

function getDatosDomestica(cli, periodo) {
    if (!cli.domesticaData) cli.domesticaData = {};
    if (!cli.domesticaData[periodo]) {
        cli.domesticaData[periodo] = {
            modo: 'estandar',
            aumentoPct: 0,
            horas: 16, valorHora: 4170.52, antiguedadPct: 3,
            bono: 0, sac: 0, viaticos: 0, montoVep: 0,
            aumentoPctJornadas: 0,
            valorHoraPactado: 8200, antiguedadPctJornadas: 0,
            valorBoleto: 1807.70, viajesPorDia: 4,
            bonoJornadas: 0, sacJornadas: 0, montoVepJornadas: 0,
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

function aplicarAumentoDomestica(clienteId, modo, pctValor) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const periodo = getPeriodoActivo();
    const d = getDatosDomestica(cli, periodo);
    const pct = parseFloat(pctValor) || 0;

    // Buscar valor hora del mes anterior como base; si no existe, usa el actual
    const [anioStr, mesStr] = periodo.split('-');
    let anio = parseInt(anioStr, 10);
    let mes = parseInt(mesStr, 10) - 1;
    if (mes === 0) { mes = 12; anio--; }
    const mesAnt = `${anio}-${String(mes).padStart(2, '0')}`;
    const dAnt = cli.domesticaData?.[mesAnt];

    if (modo === 'estandar') {
        d.aumentoPct = pct;
        const base = dAnt ? (Number(dAnt.valorHora) || Number(d.valorHora) || 0) : (Number(d.valorHora) || 0);
        d.valorHora = Number((base * (1 + pct / 100)).toFixed(2));
    } else {
        d.aumentoPctJornadas = pct;
        const base = dAnt ? (Number(dAnt.valorHoraPactado) || Number(d.valorHoraPactado) || 0) : (Number(d.valorHoraPactado) || 0);
        d.valorHoraPactado = Number((base * (1 + pct / 100)).toFixed(2));
    }

    guardarDatos();
    renderizarDetalleCliente();
    mostrarToast(`📈 Aumento del ${pct}% aplicado al valor hora`);
}


function cambiarModoDomestica(clienteId, modo) {
    const cli = db.clientes.find(c => c.id === clienteId);
    getDatosDomestica(cli, getPeriodoLiquidado()).modo = modo;
    guardarDatos();
    renderizarDetalleCliente();
}

function updDom(clienteId, campo, valor) {
    const cli = db.clientes.find(c => c.id === clienteId);
    getDatosDomestica(cli, getPeriodoLiquidado())[campo] = parsearNumeroAR(valor);
    guardarDatos();
    renderizarDetalleCliente();
}

function updDomDia(clienteId, idx, campo, valor) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const d = getDatosDomestica(cli, getPeriodoLiquidado());
    d.dias[idx][campo] = (campo === 'fecha' || campo === 'asistio') ? valor : (parseFloat(valor) || 0);
    guardarDatos();
    renderizarDetalleCliente();
}

function agregarDiaDom(clienteId) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const d = getDatosDomestica(cli, getPeriodoLiquidado());
    d.dias.push({ fecha: 'Día ' + (d.dias.length + 1), trabajadas: 0, liquidadas: 0, asistio: true });
    guardarDatos();
    renderizarDetalleCliente();
}

function eliminarDiaDom(clienteId, idx) {
    const cli = db.clientes.find(c => c.id === clienteId);
    getDatosDomestica(cli, getPeriodoLiquidado()).dias.splice(idx, 1);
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
        alert('No hay datos en el mes anterior (' + formatearMesCorto(mesAnt) + ').');
        return;
    }
    cli.domesticaData[periodo] = JSON.parse(JSON.stringify(cli.domesticaData[mesAnt]));
    guardarDatos();
    renderizarDetalleCliente();
    mostrarToast('📋 Copiado de ' + formatearMesCorto(mesAnt));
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
        texto = `Hola! Liquidación Doméstica (${formatearMesCorto(periodo)}):\n• Horas: ${d.horas} hs ($${d.valorHora}) | Básico: ${formatearMonedaDecimales(basico)}\n• Antigüedad (${d.antiguedadPct}%): ${formatearMonedaDecimales(ant)}\n` +
                (Number(d.bono) ? `• Bono: ${formatearMonedaDecimales(d.bono)}\n` : '') +
                (Number(d.sac) ? `• SAC: ${formatearMonedaDecimales(d.sac)}\n` : '') +
                (Number(d.viaticos) ? `• Viáticos: ${formatearMonedaDecimales(d.viaticos)}\n` : '') +
                `👉 *Total Recibo: ${formatearMonedaDecimales(total)}*\n👉 *VEP Cargas: ${formatearMonedaDecimales(d.montoVep)}*`;
    } else {
        const totLiq = (d.dias || []).reduce((a, b) => a + (Number(b.liquidadas) || 0), 0);
        const diasAsist = (d.dias || []).filter(x => x.asistio).length;
        const sueldo = totLiq * (Number(d.valorHoraPactado) || 0);
        const ant = sueldo * ((Number(d.antiguedadPctJornadas) || 0) / 100);
        const viajes = diasAsist * (Number(d.viajesPorDia) || 0);
        const viaticos = viajes * (Number(d.valorBoleto) || 0);
        const total = sueldo + ant + viaticos + (Number(d.bonoJornadas) || 0) + (Number(d.sacJornadas) || 0);
        texto = `Hola! Detalle Doméstica (${formatearMesCorto(periodo)}):\n• Horas: ${totLiq} hs ($${d.valorHoraPactado}) = ${formatearMonedaDecimales(sueldo)}\n` +
                (Number(d.antiguedadPctJornadas) ? `• Antigüedad (${d.antiguedadPctJornadas}%): ${formatearMonedaDecimales(ant)}\n` : '') +
                `• Viáticos (${viajes} viajes): ${formatearMonedaDecimales(viaticos)}\n` +
                (Number(d.bonoJornadas) ? `• Bono: ${formatearMonedaDecimales(d.bonoJornadas)}\n` : '') +
                (Number(d.sacJornadas) ? `• SAC: ${formatearMonedaDecimales(d.sacJornadas)}\n` : '') +
                `👉 *Total a transferir: ${formatearMonedaDecimales(total)}*\n👉 *VEP Cargas: ${formatearMonedaDecimales(d.montoVepJornadas)}*`;
    }
    copiarTexto(texto);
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
                        <tr><th>% Aumento (s/ mes ant.)</th><td><input type="number" step="0.1" value="${d.aumentoPct || 0}" onchange="aplicarAumentoDomestica('${cli.id}', 'estandar', this.value)"></td></tr>
                        <tr><th>Valor Hora ($) (Editable)</th><td><input type="number" step="0.01" value="${d.valorHora}" onchange="updDom('${cli.id}', 'valorHora', this.value)"></td></tr>
                        <tr><th>Horas Trabajadas</th><td><input type="number" step="0.5" value="${d.horas}" onchange="updDom('${cli.id}', 'horas', this.value)"></td></tr>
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
            </div>`;
    }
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
                <td style="text-align:center;"><input type="checkbox" ${dia.asistio ? 'checked' : ''} onchange="updDomDia('${cli.id}', ${i}, 'asistio', this.checked)" style="width:auto;"></td>
                <td style="text-align:center;"><button class="btn-danger-ghost" onclick="eliminarDiaDom('${cli.id}', ${i})">&times;</button></td>
            </tr>`;
    }).join('');

    const sueldo = totLiq * (Number(d.valorHoraPactado) || 0);
    const antJornadas = sueldo * ((Number(d.antiguedadPctJornadas) || 0) / 100);
    const totalMicros = diasAsistidos * (Number(d.viajesPorDia) || 0);
    const importeMicro = totalMicros * (Number(d.valorBoleto) || 0);
    const totalGeneral = sueldo + antJornadas + importeMicro + (Number(d.bonoJornadas) || 0) + (Number(d.sacJornadas) || 0);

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
                        <thead><tr><th>Día / Fecha</th><th style="width:85px;">Trabajadas</th><th style="width:85px;">Liquidadas</th><th style="width:65px;">Asistió</th><th style="width:35px;"></th></tr></thead>
                        <tbody>${filasDias}</tbody>
                        <tfoot><tr style="background:#f8fafc; font-weight:700;"><td>TOTAL HORAS</td><td style="text-align:right;">${totTrab}</td><td style="text-align:right;">${totLiq}</td><td style="text-align:center;">${diasAsistidos} d</td><td></td></tr></tfoot>
                    </table>
                    <button class="btn btn-sm btn-outline" style="margin-top:8px;" onclick="agregarDiaDom('${cli.id}')">+ Agregar Jornada</button>
                </div>
                <table class="dom-table">
                    <tr><th>% Aumento (s/ mes ant.)</th><td><input type="number" step="0.1" value="${d.aumentoPctJornadas || 0}" onchange="aplicarAumentoDomestica('${cli.id}', 'jornadas', this.value)"></td></tr>
                    <tr><th>Valor Hora Pactado ($)</th><td><input type="number" step="0.01" value="${d.valorHoraPactado}" onchange="updDom('${cli.id}', 'valorHoraPactado', this.value)"></td></tr>
                    <tr><th>Antigüedad (%)</th><td><input type="number" step="0.5" value="${d.antiguedadPctJornadas || 0}" onchange="updDom('${cli.id}', 'antiguedadPctJornadas', this.value)"></td></tr>
                    <tr><th>Valor Boleto / Micro ($)</th><td><input type="number" step="0.01" value="${d.valorBoleto}" onchange="updDom('${cli.id}', 'valorBoleto', this.value)"></td></tr>
                    <tr><th>Viajes por día asistido</th><td><input type="number" step="1" value="${d.viajesPorDia}" onchange="updDom('${cli.id}', 'viajesPorDia', this.value)"></td></tr>
                    <tr><td>Sueldo (${totLiq} hs)</td><td style="text-align:right; font-weight:600;">${formatearMonedaDecimales(sueldo)}</td></tr>
                    <tr><td>Antigüedad (${d.antiguedadPctJornadas || 0}%)</td><td style="text-align:right; font-weight:600;">${formatearMonedaDecimales(antJornadas)}</td></tr>
                    <tr><td>Viáticos (${totalMicros} viajes)</td><td style="text-align:right; font-weight:600;">${formatearMonedaDecimales(importeMicro)}</td></tr>
                    <tr><td>Bono ($)</td><td><input type="number" step="0.01" value="${d.bonoJornadas}" onchange="updDom('${cli.id}', 'bonoJornadas', this.value)"></td></tr>
                    <tr><td>SAC ($)</td><td><input type="number" step="0.01" value="${d.sacJornadas || 0}" onchange="updDom('${cli.id}', 'sacJornadas', this.value)"></td></tr>
                    <tr><td>VEP / Cargas ($)</td><td><input type="number" step="0.01" value="${d.montoVepJornadas}" onchange="updDom('${cli.id}', 'montoVepJornadas', this.value)"></td></tr>
                </table>
            </div>
            <div class="dom-total-box">
                <div>
                    <span style="font-size:12px; color:var(--muted); font-weight:700;">TOTAL A TRANSFERIR</span>
                    <div style="font-size:24px; font-weight:800; color:var(--primary);">${formatearMonedaDecimales(totalGeneral)}</div>
                </div>
                <div style="text-align:right;">
                    <span style="font-size:12px; color:var(--muted);">VEP Cargas: <strong>${formatearMonedaDecimales(d.montoVepJornadas)}</strong></span><br>
                    <button class="btn btn-sm btn-primary" style="margin-top:6px;" onclick="copiarResumenDomestica('${cli.id}')">📋 Copiar Resumen WhatsApp</button>
                </div>
            </div>
        </div>`;
}


// ==========================================
// SINCRONIZACIÓN EN NUBE (GITHUB GIST PRIVADO + PROTECCIÓN)
// ==========================================
const GH_TOKEN_KEY = 'estudio_gh_token';
const GH_GIST_KEY = 'estudio_gh_gist_id';
const GH_API_URL = 'https://' + 'api' + '.github' + '.com/gists';

function formatearFechaHoraCorta(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return '';
    const dia = String(d.getDate()).padStart(2, '0');
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    const hs = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${dia}/${mes} ${hs}:${min}`;
}

function actualizarBadgeSync() {
    const badge = document.getElementById('estadoSyncBadge');
    if (!badge) return;

    const token = localStorage.getItem(GH_TOKEN_KEY);
    const gistId = localStorage.getItem(GH_GIST_KEY);

    if (!token || !gistId) {
        badge.style.background = '#1e293b';
        badge.style.color = '#94a3b8';
        badge.style.borderColor = '#334155';
        badge.textContent = '☁️ Nube sin vincular';
        return;
    }

    const fechaTxt = formatearFechaHoraCorta(db.ultimaActualizacion);
    if (db.localDirty) {
        badge.style.background = '#78350f';
        badge.style.color = '#fef3c7';
        badge.style.borderColor = '#f59e0b';
        badge.textContent = '⚠️ Cambios sin grabar';
    } else {
        badge.style.background = '#064e3b';
        badge.style.color = '#d1fae5';
        badge.style.borderColor = '#10b981';
        badge.textContent = fechaTxt ? `✅ Nube: ${fechaTxt}` : '✅ Sincronizado';
    }
}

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
    actualizarBadgeSync();
    mostrarToast('🔑 Configuración de Sync guardada en esta compu');
}

async function guardarEnGitHub() {
    const token = localStorage.getItem(GH_TOKEN_KEY);
    if (!token) {
        alert('Primero configurá tu Token haciendo clic en "🔑 Sync".');
        configurarGitHubSync();
        return;
    }

    let gistId = localStorage.getItem(GH_GIST_KEY);
    mostrarToast('⏳ Verificando nube...');

    try {
        // 1. Verificar antes de pisar si la nube tiene una versión más nueva
        if (gistId) {
            const checkRes = await fetch(`${GH_API_URL}/${gistId}?t=${Date.now()}`, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/vnd.github+json'
                }
            });
            if (checkRes.ok) {
                const checkData = await checkRes.json();
                const remotoRaw = checkData.files['estudio_db.json']?.content;
                if (remotoRaw) {
                    const remotoDb = JSON.parse(remotoRaw);
                    const fechaRemota = remotoDb.ultimaActualizacion ? new Date(remotoDb.ultimaActualizacion).getTime() : 0;
                    const fechaLocal = db.ultimaActualizacion ? new Date(db.ultimaActualizacion).getTime() : 0;

                    if (fechaRemota > fechaLocal) {
                        const confirmarPisar = confirm(
                            `⚠️ ¡ATENCIÓN! CONFLICTO DE SINCRONIZACIÓN\n\n` +
                            `La nube tiene cambios más recientes (${formatearFechaHoraCorta(remotoDb.ultimaActualizacion)}) que esta computadora (${formatearFechaHoraCorta(db.ultimaActualizacion) || 'sin fecha'}).\n\n` +
                            `• Apretá CANCELAR para no perder esos datos (y luego apretá "🔄 Leer" para traerlos).\n` +
                            `• Apretá ACEPTAR solo si estás seguro de querer sobrescribir la nube con lo de esta compu.`
                        );
                        if (!confirmarPisar) {
                            mostrarToast('🛑 Grabación cancelada para proteger datos');
                            return;
                        }
                    }
                }
            }
        }

        // 2. Grabar versión actual
        db.ultimaActualizacion = new Date().toISOString();
        db.localDirty = false;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(db));

        const payload = {
            description: 'Base de Datos Estudio Contable (Privado)',
            public: false,
            files: {
                'estudio_db.json': { content: JSON.stringify(db, null, 2) }
            }
        };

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

        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.message || ('HTTP ' + res.status));
        }

        const data = await res.json();
        if (!gistId && data.id) {
            localStorage.setItem(GH_GIST_KEY, data.id);
            alert(`✅ ¡Base creada en GitHub!\n\nTu Gist ID es:\n${data.id}\n\nCopialo y pegalo en tu otra computadora junto con tu Token.`);
        } else {
            mostrarToast('☁️ ¡Grabado en la nube con éxito!');
        }
        actualizarBadgeSync();
    } catch (err) {
        console.error(err);
        db.localDirty = true;
        actualizarBadgeSync();
        alert('❌ Error de GitHub: ' + err.message);
    }
}

async function cargarDesdeGitHub(manual = false) {
    const token = localStorage.getItem(GH_TOKEN_KEY);
    const gistId = localStorage.getItem(GH_GIST_KEY);
    actualizarBadgeSync();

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
                const fechaRemota = parsed.ultimaActualizacion ? new Date(parsed.ultimaActualizacion).getTime() : 0;
                const fechaLocal = db.ultimaActualizacion ? new Date(db.ultimaActualizacion).getTime() : 0;

                // Si es automático (al abrir la página) y tenías cambios locales sin grabar, avisar antes de pisar
                if (!manual && db.localDirty && fechaRemota > fechaLocal) {
                    const usarNube = confirm(
                        `☁️ Hay cambios más nuevos en la nube (${formatearFechaHoraCorta(parsed.ultimaActualizacion)}), pero también tenés ediciones locales sin grabar.\n\n` +
                        `¿Querés descargar la versión de la nube (Aceptar) o conservar tus cambios locales (Cancelar)?`
                    );
                    if (!usarNube) {
                        actualizarBadgeSync();
                        return;
                    }
                }

                db = parsed;
                db.localDirty = false;
                localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
                renderizarTodo();
                actualizarBadgeSync();
                if (manual || fechaRemota > fechaLocal) {
                    mostrarToast('✅ Datos sincronizados desde la nube');
                }
            }
        }
    } catch (err) {
        console.error(err);
        if (manual) alert('❌ Error al leer de GitHub: ' + err.message);
    }
}

// ==========================================
// MÓDULO IMPOSITIVO: RESPONSABLES INSCRIPTOS (IVA + IIBB / CM)
// ==========================================
function getPeriodoAnterior(periodo) {
    const [anioStr, mesStr] = periodo.split('-');
    let anio = parseInt(anioStr, 10);
    let mes = parseInt(mesStr, 10) - 1;
    if (mes === 0) { mes = 12; anio--; }
    return `${anio}-${String(mes).padStart(2, '0')}`;
}

function getPeriodoLiquidado() {
    return getPeriodoAnterior(getPeriodoActivo());
}


function getDatosRI(cli, periodo) {
    if (!cli.riData) cli.riData = {};
    if (!cli.riData[periodo]) {
        const mesAnt = getPeriodoAnterior(periodo);
        const ant = cli.riData[mesAnt];
        let saldoTecAnt = 0;
        let saldoLdAnt = 0;

        if (ant) {
            const calcAnt = calcularLiquidacionIVA(ant);
            saldoTecAnt = calcAnt.nuevoSaldoTecnicoFavor;
            saldoLdAnt = calcAnt.nuevoSaldoLdFavor;
        }

        cli.riData[periodo] = {
            // Ventas Netas
            vta_ri_21: 0, vta_cf_21: 0,
            vta_ri_105: 0, vta_cf_105: 0,
            vta_exento: 0,
            // Compras Netas
            cmp_27: 0, cmp_21: 0, cmp_105: 0,
            cmp_exento: 0, cmp_nograv: 0,
            // Saldos y Retenciones IVA
            reduccionIvaPct: 0,
            saldoTecAnterior: saldoTecAnt,
            retencionesIva: 0,
            saldoLdAnterior: saldoLdAnt,
            usoSld: 0,
            // IIBB Local (por actividad)
            iibbLocal: ant?.iibbLocal
                ? ant.iibbLocal.map(a => ({
                    actividad: a.actividad, monto: 0, alicuota: a.alicuota,
                    saldoFavorAnt: calcularFilaIibbLocal(a).nuevoSaldoFavor,
                    retenciones: 0, percepciones: 0, bancarias: 0
                }))
                : [{ actividad: 'Principal', monto: 0, alicuota: 1.5, saldoFavorAnt: 0, retenciones: 0, percepciones: 0, bancarias: 0 }],
            // Convenio Multilateral (por jurisdicción)
            cmJuris: ant?.cmJuris
                ? ant.cmJuris.map(j => ({
                    jurisdiccion: j.jurisdiccion, coeficiente: j.coeficiente, alicuota: j.alicuota,
                    saldoFavorAnt: calcularFilaCM(j, calcularLiquidacionIVA(ant).totalNetoVentas).nuevoSaldoFavor,
                    deducciones: 0
                }))
                : [
                    { jurisdiccion: 'Buenos Aires', coeficiente: 0.80, alicuota: 3.5, saldoFavorAnt: 0, deducciones: 0 },
                    { jurisdiccion: 'Capital Federal', coeficiente: 0.20, alicuota: 3.0, saldoFavorAnt: 0, deducciones: 0 }
                ]
        };
    }
    return cli.riData[periodo];
}

function calcularLiquidacionIVA(d) {
    const iva_ri_21 = (Number(d.vta_ri_21) || 0) * 0.21;
    const iva_cf_21 = (Number(d.vta_cf_21) || 0) * 0.21;
    const iva_ri_105 = (Number(d.vta_ri_105) || 0) * 0.105;
    const iva_cf_105 = (Number(d.vta_cf_105) || 0) * 0.105;
    const vta_ex = Number(d.vta_exento) || 0;

    const totalNetoVentas = (Number(d.vta_ri_21) || 0) + (Number(d.vta_cf_21) || 0) +
                            (Number(d.vta_ri_105) || 0) + (Number(d.vta_cf_105) || 0) + vta_ex;
    const debitoFiscal = iva_ri_21 + iva_cf_21 + iva_ri_105 + iva_cf_105;
    const totalVentas = totalNetoVentas + debitoFiscal;

    const iva_cmp_27 = (Number(d.cmp_27) || 0) * 0.27;
    const iva_cmp_21 = (Number(d.cmp_21) || 0) * 0.21;
    const iva_cmp_105 = (Number(d.cmp_105) || 0) * 0.105;
    const totalNetoCompras = (Number(d.cmp_27) || 0) + (Number(d.cmp_21) || 0) + (Number(d.cmp_105) || 0) +
                             (Number(d.cmp_exento) || 0) + (Number(d.cmp_nograv) || 0);
    const creditoFiscal = iva_cmp_27 + iva_cmp_21 + iva_cmp_105;
    const totalCompras = totalNetoCompras + creditoFiscal;


    const beneficioRed = (debitoFiscal - creditoFiscal) * ((Number(d.reduccionIvaPct) || 0) / 100);
    const subtotalTecnico = debitoFiscal - creditoFiscal - beneficioRed;
    const saldoTecnicoFinal = subtotalTecnico - (Number(d.saldoTecAnterior) || 0);

    const nuevoSaldoTecnicoFavor = saldoTecnicoFinal < 0 ? Math.abs(saldoTecnicoFinal) : 0;
    const tecnicoAPagar = saldoTecnicoFinal > 0 ? saldoTecnicoFinal : 0;

    const subtotalLd = (Number(d.retencionesIva) || 0) + (Number(d.saldoLdAnterior) || 0) - (Number(d.usoSld) || 0);
    const resultadoFinalIva = tecnicoAPagar - subtotalLd;

    const totalAPagarIva = resultadoFinalIva > 0 ? resultadoFinalIva : 0;
    const nuevoSaldoLdFavor = resultadoFinalIva < 0 ? Math.abs(resultadoFinalIva) : 0;

    return {
        iva_ri_21, iva_cf_21, iva_ri_105, iva_cf_105,
        totalNetoVentas, debitoFiscal, totalVentas,
        iva_cmp_27, iva_cmp_21, iva_cmp_105, totalNetoCompras, creditoFiscal, totalCompras,
        beneficioRed, subtotalTecnico, saldoTecnicoFinal,
        nuevoSaldoTecnicoFavor, tecnicoAPagar,
        subtotalLd, totalAPagarIva, nuevoSaldoLdFavor
    };
}
function calcularFilaIibbLocal(item, montoAuto = null) {
    const base = montoAuto !== null ? montoAuto : (Number(item.monto) || 0);
    const impuesto = base * ((Number(item.alicuota) || 0) / 100);
    const totalRet = (Number(item.retenciones) || 0) + (Number(item.percepciones) || 0) + (Number(item.bancarias) || 0);
    const diff = impuesto - (Number(item.saldoFavorAnt) || 0) - totalRet;
    return {
        base,
        impuesto,
        totalRet,
        aPagar: diff > 0 ? diff : 0,
        nuevoSaldoFavor: diff < 0 ? Math.abs(diff) : 0
    };
}

function calcularFilaCM(item, totalNeto) {
    const baseJuris = (Number(totalNeto) || 0) * (Number(item.coeficiente) || 0);
    const impuesto = baseJuris * ((Number(item.alicuota) || 0) / 100);
    const diff = impuesto - (Number(item.saldoFavorAnt) || 0) - (Number(item.deducciones) || 0);
    return {
        baseJuris,
        impuesto,
        aPagar: diff > 0 ? diff : 0,
        nuevoSaldoFavor: diff < 0 ? Math.abs(diff) : 0
    };
}

function updRI(clienteId, campo, valor) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const periodo = getPeriodoLiquidado();
    const d = getDatosRI(cli, periodo);
    d[campo] = parsearNumeroAR(valor);

    const calc = calcularLiquidacionIVA(d);
    if (d.iibbLocal && d.iibbLocal.length === 1) {
        d.iibbLocal[0].monto = calc.totalNetoVentas;
    }

    guardarDatos();
    renderizarDetalleCliente();
}

function renderizarBloqueRI(cli, periodo) {
    const d = getDatosRI(cli, periodo);
    const c = calcularLiquidacionIVA(d);
    const tieneLocal = (cli.modulos || []).includes('iibb_local');
    const tieneCM = (cli.modulos || []).includes('cm');

    const ivaHTML = `
        <div class="arca-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
                <div>
                    <h3 style="font-size:16px;">🧾 Papel de Trabajo IVA (${formatearMesCorto(periodo)})</h3>
                    <small class="card-meta">Cargá los importes Netos (celdas celestes) y el sistema calcula IVA y saldos</small>
                </div>
                <div style="display:flex; align-items:center; gap:8px;">
                    <label style="font-size:12px; font-weight:600;">Reducción IVA (%):</label>
                    <input type="number" step="0.1" value="${d.reduccionIvaPct || 0}" onchange="updRI('${cli.id}', 'reduccionIvaPct', this.value)"
                        style="width:70px; padding:5px; border:1px solid #cbd5e1; border-radius:6px; text-align:right; font-weight:600;">
                </div>
            </div>

            <div class="tax-grid-3">
                <!-- INGRESOS / VENTAS -->
                <table class="tax-table">
                    <thead>
                        <tr><th>Ingresos (Ventas)</th><th class="num">Neto</th><th class="num">IVA</th><th class="num">Total</th></tr>
                    </thead>
                    <tbody>
                        <tr><td>RI 21%</td><td><input type="number" step="0.01" value="${d.vta_ri_21 || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'vta_ri_21', this.value)"></td><td class="num">${formatearMonedaDecimales(c.iva_ri_21)}</td><td class="num">${formatearMonedaDecimales((Number(d.vta_ri_21)||0) + c.iva_ri_21)}</td></tr>
                        <tr><td>CF 21%</td><td><input type="number" step="0.01" value="${d.vta_cf_21 || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'vta_cf_21', this.value)"></td><td class="num">${formatearMonedaDecimales(c.iva_cf_21)}</td><td class="num">${formatearMonedaDecimales((Number(d.vta_cf_21)||0) + c.iva_cf_21)}</td></tr>
                        <tr><td>RI 10,5%</td><td><input type="number" step="0.01" value="${d.vta_ri_105 || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'vta_ri_105', this.value)"></td><td class="num">${formatearMonedaDecimales(c.iva_ri_105)}</td><td class="num">${formatearMonedaDecimales((Number(d.vta_ri_105)||0) + c.iva_ri_105)}</td></tr>
                        <tr><td>CF 10,5%</td><td><input type="number" step="0.01" value="${d.vta_cf_105 || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'vta_cf_105', this.value)"></td><td class="num">${formatearMonedaDecimales(c.iva_cf_105)}</td><td class="num">${formatearMonedaDecimales((Number(d.vta_cf_105)||0) + c.iva_cf_105)}</td></tr>
                        <tr><td>Exento</td><td><input type="number" step="0.01" value="${d.vta_exento || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'vta_exento', this.value)"></td><td class="num">$ 0,00</td><td class="num">${formatearMonedaDecimales(d.vta_exento)}</td></tr>
                        <tr class="tax-row-total"><td>Total Ventas</td><td class="num">${formatearMonedaDecimales(c.totalNetoVentas)}</td><td class="num">${formatearMonedaDecimales(c.debitoFiscal)}</td><td class="num">${formatearMonedaDecimales(c.totalVentas)}</td></tr>
                    </tbody>
                </table>

                <!-- COMPRAS -->
                <table class="tax-table">
                    <thead>
                        <tr><th>Compras</th><th class="num">Neto</th><th class="num">IVA</th><th class="num">Total</th></tr>
                    </thead>
                    <tbody>
                        <tr><td>27%</td><td><input type="number" step="0.01" value="${d.cmp_27 || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'cmp_27', this.value)"></td><td class="num">${formatearMonedaDecimales(c.iva_cmp_27)}</td><td class="num">${formatearMonedaDecimales((Number(d.cmp_27)||0) + c.iva_cmp_27)}</td></tr>
                        <tr><td>21%</td><td><input type="number" step="0.01" value="${d.cmp_21 || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'cmp_21', this.value)"></td><td class="num">${formatearMonedaDecimales(c.iva_cmp_21)}</td><td class="num">${formatearMonedaDecimales((Number(d.cmp_21)||0) + c.iva_cmp_21)}</td></tr>
                        <tr><td>10,50%</td><td><input type="number" step="0.01" value="${d.cmp_105 || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'cmp_105', this.value)"></td><td class="num">${formatearMonedaDecimales(c.iva_cmp_105)}</td><td class="num">${formatearMonedaDecimales((Number(d.cmp_105)||0) + c.iva_cmp_105)}</td></tr>
                        <tr><td>Exento</td><td><input type="number" step="0.01" value="${d.cmp_exento || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'cmp_exento', this.value)"></td><td class="num">$ 0,00</td><td class="num">${formatearMonedaDecimales(d.cmp_exento)}</td></tr>
                        <tr><td>No Gravado</td><td><input type="number" step="0.01" value="${d.cmp_nograv || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'cmp_nograv', this.value)"></td><td class="num">$ 0,00</td><td class="num">${formatearMonedaDecimales(d.cmp_nograv)}</td></tr>
                        <tr class="tax-row-total"><td>Total Compras</td><td class="num">${formatearMonedaDecimales(c.totalNetoCompras)}</td><td class="num">${formatearMonedaDecimales(c.creditoFiscal)}</td><td class="num">${formatearMonedaDecimales(c.totalCompras)}</td></tr>
                    </tbody>

                </table>

                <!-- LIQUIDACIÓN SALDO TÉCNICO Y LD -->
                <table class="tax-table">
                    <thead><tr><th colspan="2">Determinación IVA</th></tr></thead>
                    <tbody>
                        <tr><td>Total Débito Fiscal</td><td class="num">${formatearMonedaDecimales(c.debitoFiscal)}</td></tr>
                        <tr><td>Total Crédito Fiscal</td><td class="num">${formatearMonedaDecimales(c.creditoFiscal)}</td></tr>
                        ${c.beneficioRed > 0 ? `<tr><td>Beneficio Reducción</td><td class="num">-${formatearMonedaDecimales(c.beneficioRed)}</td></tr>` : ''}
                        <tr class="tax-row-total"><td>Subtotal Saldo Técnico</td><td class="num">${formatearMonedaDecimales(c.subtotalTecnico)}</td></tr>
                        <tr><td>Saldo Técnico DDJJ ant.</td><td><input type="number" step="0.01" value="${d.saldoTecAnterior || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'saldoTecAnterior', this.value)"></td></tr>
                        <tr class="tax-row-highlight"><td>Saldo Técnico Final</td><td class="num">${formatearMonedaDecimales(c.saldoTecnicoFinal)}</td></tr>
                        <tr><td>Retenciones y Perc.</td><td><input type="number" step="0.01" value="${d.retencionesIva || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'retencionesIva', this.value)"></td></tr>
                        <tr><td>Saldo LD anterior</td><td><input type="number" step="0.01" value="${d.saldoLdAnterior || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'saldoLdAnterior', this.value)"></td></tr>
                        <tr><td>Uso de SLD</td><td><input type="number" step="0.01" value="${d.usoSld || ''}" placeholder="0,00" onchange="updRI('${cli.id}', 'usoSld', this.value)"></td></tr>
                        <tr class="${c.totalAPagarIva > 0 ? 'tax-row-danger' : 'tax-row-success'}">
                            <td>${c.totalAPagarIva > 0 ? 'TOTAL IVA A PAGAR' : 'SALDO A FAVOR LD'}</td>
                            <td class="num">${formatearMonedaDecimales(c.totalAPagarIva > 0 ? c.totalAPagarIva : c.nuevoSaldoLdFavor)}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>
    `;

    return ivaHTML +
           renderizarSubBloqueIIBB_RI(cli, periodo, d, c.totalNetoVentas, false, tieneCM) +
           renderizarResumenAnualRI(cli, periodo);
}

function renderizarSubBloqueIIBB_RI(cli, periodo, d, totalNetoVentas, tieneLocal, tieneCM) {
    let html = '';

    // 1) IIBB LOCAL (POR ACTIVIDAD - FOTO 1)
    if (tieneLocal) {
        let totMonto = 0, totImp = 0, totRet = 0, totPagar = 0, totFavor = 0;
        const filas = (d.iibbLocal || []).map((item, i) => {
            const calc = calcularFilaIibbLocal(item);
            totMonto += calc.base;
            totImp += calc.impuesto;
            totRet += calc.totalRet;
            totPagar += calc.aPagar;
            totFavor += calc.nuevoSaldoFavor;
            return `
                <tr>
                    <td><input type="text" class="txt-left" value="${item.actividad}" onchange="updIibbLoc('${cli.id}', ${i}, 'actividad', this.value)"></td>
                    <td><input type="number" step="0.01" value="${item.monto || ''}" placeholder="0,00" onchange="updIibbLoc('${cli.id}', ${i}, 'monto', this.value)"></td>
                    <td><input type="number" step="0.01" value="${item.alicuota}" style="width:65px;" onchange="updIibbLoc('${cli.id}', ${i}, 'alicuota', this.value)"></td>
                    <td class="num">${formatearMonedaDecimales(calc.impuesto)}</td>
                    <td><input type="number" step="0.01" value="${item.saldoFavorAnt || ''}" placeholder="0,00" onchange="updIibbLoc('${cli.id}', ${i}, 'saldoFavorAnt', this.value)"></td>
                    <td><input type="number" step="0.01" value="${item.retenciones || ''}" placeholder="0,00" onchange="updIibbLoc('${cli.id}', ${i}, 'retenciones', this.value)"></td>
                    <td><input type="number" step="0.01" value="${item.percepciones || ''}" placeholder="0,00" onchange="updIibbLoc('${cli.id}', ${i}, 'percepciones', this.value)"></td>
                    <td><input type="number" step="0.01" value="${item.bancarias || ''}" placeholder="0,00" onchange="updIibbLoc('${cli.id}', ${i}, 'bancarias', this.value)"></td>
                    <td class="num">${formatearMonedaDecimales(calc.totalRet)}</td>
                    <td class="num" style="color:var(--danger); font-weight:700;">${calc.aPagar > 0 ? formatearMonedaDecimales(calc.aPagar) : '-'}</td>
                    <td class="num" style="color:var(--success); font-weight:700;">${calc.nuevoSaldoFavor > 0 ? formatearMonedaDecimales(calc.nuevoSaldoFavor) : '-'}</td>
                    <td style="text-align:center;"><button class="btn-danger-ghost" onclick="delIibbLoc('${cli.id}', ${i})">&times;</button></td>
                </tr>`;
        }).join('');

        html += `
            <div class="arca-card">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                    <h3 style="font-size:16px;">🏛️ Ingresos Brutos Local (${formatearMesCorto(periodo)})</h3>
                    <button class="btn btn-sm btn-outline" onclick="addIibbLoc('${cli.id}')">+ Agregar Actividad</button>
                </div>
                <div style="overflow-x:auto;">
                    <table class="tax-table">
                        <thead>
                            <tr>
                                <th>Actividad</th><th class="num">Monto Neto</th><th class="num">Alíc. %</th><th class="num">Impuesto</th>
                                <th class="num">Saldo Favor Ant.</th><th class="num">Retenciones</th><th class="num">Percepciones</th>
                                <th class="num">Bancarias</th><th class="num">Tot. Deducc.</th><th class="num">Total a Pagar</th><th class="num">Saldo a Favor</th><th></th>
                            </tr>
                        </thead>
                        <tbody>${filas}</tbody>
                        <tfoot>
                            <tr class="tax-row-total">
                                <td>Total</td><td class="num">${formatearMonedaDecimales(totMonto)}</td><td></td>
                                <td class="num">${formatearMonedaDecimales(totImp)}</td><td></td><td></td><td></td><td></td>
                                <td class="num">${formatearMonedaDecimales(totRet)}</td>
                                <td class="num" style="color:var(--danger);">${formatearMonedaDecimales(totPagar)}</td>
                                <td class="num" style="color:var(--success);">${formatearMonedaDecimales(totFavor)}</td><td></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </div>`;
    }

    // 2) CONVENIO MULTILATERAL RI (POR JURISDICCIÓN - FOTO 2)
    if (tieneCM) {
        let totBase = 0, totImp = 0, totPagar = 0, totFavor = 0;
        const filasCM = (d.cmJuris || []).map((j, i) => {
            const calc = calcularFilaCM(j, totalNetoVentas);
            totBase += calc.baseJuris;
            totImp += calc.impuesto;
            totPagar += calc.aPagar;
            totFavor += calc.nuevoSaldoFavor;
            return `
                <tr>
                    <td><input type="text" class="txt-left" value="${j.jurisdiccion}" onchange="updCM_RI('${cli.id}', ${i}, 'jurisdiccion', this.value)"></td>
                    <td class="num">${formatearMonedaDecimales(totalNetoVentas)}</td>
                    <td><input type="number" step="0.0001" value="${j.coeficiente}" style="width:75px;" onchange="updCM_RI('${cli.id}', ${i}, 'coeficiente', this.value)"></td>
                    <td class="num">${formatearMonedaDecimales(calc.baseJuris)}</td>
                    <td><input type="number" step="0.01" value="${j.alicuota}" style="width:65px;" onchange="updCM_RI('${cli.id}', ${i}, 'alicuota', this.value)"></td>
                    <td class="num">${formatearMonedaDecimales(calc.impuesto)}</td>
                    <td><input type="number" step="0.01" value="${j.saldoFavorAnt || ''}" placeholder="0,00" onchange="updCM_RI('${cli.id}', ${i}, 'saldoFavorAnt', this.value)"></td>
                    <td><input type="number" step="0.01" value="${j.deducciones || ''}" placeholder="0,00" onchange="updCM_RI('${cli.id}', ${i}, 'deducciones', this.value)"></td>
                    <td class="num" style="color:var(--danger); font-weight:700;">${calc.aPagar > 0 ? formatearMonedaDecimales(calc.aPagar) : '-'}</td>
                    <td class="num" style="color:var(--success); font-weight:700;">${calc.nuevoSaldoFavor > 0 ? formatearMonedaDecimales(calc.nuevoSaldoFavor) : '-'}</td>
                    <td style="text-align:center;"><button class="btn-danger-ghost" onclick="delCM_RI('${cli.id}', ${i})">&times;</button></td>
                </tr>`;
        }).join('');

        html += `
            <div class="arca-card">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                    <h3 style="font-size:16px;">🗺️ Convenio Multilateral RI (${formatearMesCorto(periodo)})</h3>
                    <button class="btn btn-sm btn-outline" onclick="addCM_RI('${cli.id}')">+ Agregar Jurisdicción</button>
                </div>
                <div style="overflow-x:auto;">
                    <table class="tax-table">
                        <thead>
                            <tr>
                                <th>Jurisdicción</th><th class="num">Neto Total</th><th class="num">Coeficiente</th><th class="num">Base Jurisd.</th>
                                <th class="num">Alíc. %</th><th class="num">Impuesto</th><th class="num">Saldo Favor Ant.</th><th class="num">Deducciones</th>
                                <th class="num">Total a Pagar</th><th class="num">Total a Favor</th><th></th>
                            </tr>
                        </thead>
                        <tbody>${filasCM}</tbody>
                        <tfoot>
                            <tr class="tax-row-total">
                                <td>Total</td><td></td><td></td><td class="num">${formatearMonedaDecimales(totBase)}</td><td></td>
                                <td class="num">${formatearMonedaDecimales(totImp)}</td><td></td><td></td>
                                <td class="num" style="color:var(--danger);">${formatearMonedaDecimales(totPagar)}</td>
                                <td class="num" style="color:var(--success);">${formatearMonedaDecimales(totFavor)}</td><td></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </div>`;
    }
    return html;
}
// Acciones IIBB Local RI
function updIibbLoc(clienteId, idx, campo, val) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const lista = getListaIibbLocal(cli, getPeriodoLiquidado());
    lista[idx][campo] = campo === 'actividad' ? val : parsearNumeroAR(val);
    guardarDatos();
    renderizarDetalleCliente();
}
function addIibbLoc(clienteId) {
    const d = getDatosRI(db.clientes.find(c => c.id === clienteId), getPeriodoLiquidado());
    d.iibbLocal.push({ actividad: 'Nueva Act.', monto: 0, alicuota: 3.5, saldoFavorAnt: 0, retenciones: 0, percepciones: 0, bancarias: 0 });
    guardarDatos();
    renderizarDetalleCliente();
}
function delIibbLoc(clienteId, idx) {
    const d = getDatosRI(db.clientes.find(c => c.id === clienteId), getPeriodoLiquidado());
    d.iibbLocal.splice(idx, 1);
    guardarDatos();
    renderizarDetalleCliente();
}

// Acciones Convenio Multilateral RI
function updCM_RI(clienteId, idx, campo, val) {
    const d = getDatosRI(db.clientes.find(c => c.id === clienteId), getPeriodoLiquidado());
    d.cmJuris[idx][campo] = campo === 'jurisdiccion' ? val : parsearNumeroAR(val);
    guardarDatos();
    renderizarDetalleCliente();
}
function addCM_RI(clienteId) {
    const d = getDatosRI(db.clientes.find(c => c.id === clienteId), getPeriodoLiquidado());
    d.cmJuris.push({ jurisdiccion: 'Nueva Jurisd.', coeficiente: 0, alicuota: 3.5, saldoFavorAnt: 0, deducciones: 0 });
    guardarDatos();
    renderizarDetalleCliente();
}
function delCM_RI(clienteId, idx) {
    const d = getDatosRI(db.clientes.find(c => c.id === clienteId), getPeriodoLiquidado());
    d.cmJuris.splice(idx, 1);
    guardarDatos();
    renderizarDetalleCliente();
}

// ==========================================
// CONVENIO MULTILATERAL MONOTRIBUTO (ALIMENTA 24 MESES)
// ==========================================
function getDatosMonoCM(cli, periodo) {
    if (!cli.monoCmData) cli.monoCmData = {};
    if (!cli.monoCmData[periodo]) {
        const mesAnt = getPeriodoAnterior(periodo);
        const ant = cli.monoCmData[mesAnt];
        const montoInicial = Number(cli.facturacionMensual?.[periodo]) || 0;

        cli.monoCmData[periodo] = {
            montoTotal: montoInicial,
            juris: ant?.juris
                ? ant.juris.map(j => ({
                    jurisdiccion: j.jurisdiccion,
                    coeficiente: j.coeficiente,
                    alicuota: j.alicuota,
                    saldoFavorAnt: calcularFilaCM(j, ant.montoTotal).nuevoSaldoFavor,
                    deducciones: 0
                }))
                : [
                    { jurisdiccion: 'Bs As', coeficiente: 0.80, alicuota: 3.5, saldoFavorAnt: 0, deducciones: 0 },
                    { jurisdiccion: 'Capital', coeficiente: 0.20, alicuota: 3.0, saldoFavorAnt: 0, deducciones: 0 }
                ]
        };
    }
    return cli.monoCmData[periodo];
}

function updMonoCM_Total(clienteId, valor) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const periodo = getPeriodoLiquidado();
    const d = getDatosMonoCM(cli, periodo);
    const monto = parsearNumeroAR(valor);

    d.montoTotal = monto;
    if (!cli.facturacionMensual) cli.facturacionMensual = {};
    cli.facturacionMensual[periodo] = monto;

    guardarDatos();
    renderizarDetalleCliente();
}

function updMonoCM_Fila(clienteId, idx, campo, val) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const d = getDatosMonoCM(cli, getPeriodoLiquidado());
    d.juris[idx][campo] = campo === 'jurisdiccion' ? val : parsearNumeroAR(val);
    guardarDatos();
    renderizarDetalleCliente();
}

function addMonoCM_Fila(clienteId) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const d = getDatosMonoCM(cli, getPeriodoLiquidado());
    d.juris.push({ jurisdiccion: 'Nueva Jurisd.', coeficiente: 0, alicuota: 3.5, saldoFavorAnt: 0, deducciones: 0 });
    guardarDatos();
    renderizarDetalleCliente();
}

function delMonoCM_Fila(clienteId, idx) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const d = getDatosMonoCM(cli, getPeriodoLiquidado());
    d.juris.splice(idx, 1);
    guardarDatos();
    renderizarDetalleCliente();
}

function renderizarBloqueMonoCM(cli, periodo) {
    const d = getDatosMonoCM(cli, periodo);
    const montoTotal = Number(d.montoTotal) || 0;
    let totBase = 0, totImp = 0, totPagar = 0, totFavor = 0;

    const filas = (d.juris || []).map((j, i) => {
        const calc = calcularFilaCM(j, montoTotal);
        totBase += calc.baseJuris;
        totImp += calc.impuesto;
        totPagar += calc.aPagar;
        totFavor += calc.nuevoSaldoFavor;
        return `
            <tr>
                <td><input type="text" class="txt-left" value="${j.jurisdiccion}" onchange="updMonoCM_Fila('${cli.id}', ${i}, 'jurisdiccion', this.value)"></td>
                <td class="num">${formatearMonedaDecimales(montoTotal)}</td>
                <td><input type="number" step="0.0001" value="${j.coeficiente}" style="width:75px;" onchange="updMonoCM_Fila('${cli.id}', ${i}, 'coeficiente', this.value)"></td>
                <td class="num">${formatearMonedaDecimales(calc.baseJuris)}</td>
                <td><input type="number" step="0.01" value="${j.alicuota}" style="width:65px;" onchange="updMonoCM_Fila('${cli.id}', ${i}, 'alicuota', this.value)"></td>
                <td class="num">${formatearMonedaDecimales(calc.impuesto)}</td>
                <td><input type="number" step="0.01" value="${j.saldoFavorAnt || ''}" placeholder="0,00" onchange="updMonoCM_Fila('${cli.id}', ${i}, 'saldoFavorAnt', this.value)"></td>
                <td><input type="number" step="0.01" value="${j.deducciones || ''}" placeholder="0,00" onchange="updMonoCM_Fila('${cli.id}', ${i}, 'deducciones', this.value)"></td>
                <td class="num" style="color:var(--danger); font-weight:700;">${calc.aPagar > 0 ? formatearMonedaDecimales(calc.aPagar) : '-'}</td>
                <td class="num" style="color:var(--success); font-weight:700;">${calc.nuevoSaldoFavor > 0 ? formatearMonedaDecimales(calc.nuevoSaldoFavor) : '-'}</td>
                <td style="text-align:center;"><button class="btn-danger-ghost" onclick="delMonoCM_Fila('${cli.id}', ${i})">&times;</button></td>
            </tr>`;
    }).join('');

    return `
        <div class="arca-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
                <div>
                    <h3 style="font-size:16px;">🗺️ Convenio Multilateral Monotributo (${formatearMesCorto(periodo)})</h3>
                    <small class="card-meta">El monto facturado que cargues acá actualiza automáticamente los 24 meses</small>
                </div>
                <div style="display:flex; align-items:center; gap:10px;">
                    <label style="font-size:12px; font-weight:700;">Facturación del Mes ($):</label>
                    <input type="number" step="0.01" value="${montoTotal || ''}" placeholder="0,00" onchange="updMonoCM_Total('${cli.id}', this.value)"
                        style="width:150px; padding:6px 10px; border:1px solid var(--primary); border-radius:6px; text-align:right; font-weight:700; background:#eff6ff;">
                    <button class="btn btn-sm btn-outline" onclick="addMonoCM_Fila('${cli.id}')">+ Jurisdicción</button>
                </div>
            </div>
            <div style="overflow-x:auto;">
                <table class="tax-table">
                    <thead>
                        <tr>
                            <th>Jurisdicción</th><th class="num">Monto Total</th><th class="num">Coeficiente</th><th class="num">Base Jurisd.</th>
                            <th class="num">Alíc. %</th><th class="num">Impuesto</th><th class="num">Saldo Favor Ant.</th><th class="num">Deducciones</th>
                            <th class="num">Total a Pagar</th><th class="num">Total a Favor</th><th></th>
                        </tr>
                    </thead>
                    <tbody>${filas}</tbody>
                    <tfoot>
                        <tr class="tax-row-total">
                            <td>Total</td><td class="num">${formatearMonedaDecimales(montoTotal)}</td><td></td><td class="num">${formatearMonedaDecimales(totBase)}</td><td></td>
                            <td class="num">${formatearMonedaDecimales(totImp)}</td><td></td><td></td>
                            <td class="num" style="color:var(--danger);">${formatearMonedaDecimales(totPagar)}</td>
                            <td class="num" style="color:var(--success);">${formatearMonedaDecimales(totFavor)}</td><td></td>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </div>`;
}
// ==========================================
// RESUMEN ANUAL RI (PROYECCIÓN GANANCIAS NOV / DIC)
// ==========================================
function updComprasNoComputablesRI(clienteId, anio, valor) {
    const cli = db.clientes.find(c => c.id === clienteId);
    if (!cli) return;
    if (!cli.comprasNoComputables) cli.comprasNoComputables = {};
    cli.comprasNoComputables[anio] = parsearNumeroAR(valor);
    guardarDatos();
    renderizarDetalleCliente();
}

function renderizarResumenAnualRI(cli, periodo) {
    const [anio, mes] = periodo.split('-');
    // Mostrar únicamente cuando el período liquidado es Noviembre ('11') o Diciembre ('12')
    if (mes !== '11' && mes !== '12') return '';

    const mesLimite = parseInt(mes, 10);
    let ingNeto = 0, ingIva = 0, ingTotal = 0;
    let cmpNeto = 0, cmpIva = 0, cmpTotal = 0;
    let iibbPagadosAnio = 0;

    for (let m = 1; m <= mesLimite; m++) {
        const ym = `${anio}-${String(m).padStart(2, '0')}`;
        const dMes = cli.riData?.[ym];
        if (!dMes) continue;

        const c = calcularLiquidacionIVA(dMes);
        ingNeto += c.totalNetoVentas;
        ingIva += c.debitoFiscal;
        ingTotal += c.totalVentas;

        cmpNeto += c.totalNetoCompras;
        cmpIva += c.creditoFiscal;
        cmpTotal += c.totalCompras;

        if ((cli.modulos || []).includes('iibb_local')) {
            (dMes.iibbLocal || []).forEach(item => {
                iibbPagadosAnio += calcularFilaIibbLocal(item).aPagar;
            });
        }
        if ((cli.modulos || []).includes('cm')) {
            (dMes.cmJuris || []).forEach(j => {
                iibbPagadosAnio += calcularFilaCM(j, c.totalNetoVentas).aPagar;
            });
        }
    }

    const noComputables = Number(cli.comprasNoComputables?.[anio]) || 0;
    const cmpNetoDeducible = cmpNeto - noComputables;
    const resultadoAntesGanancias = ingNeto - cmpNetoDeducible - iibbPagadosAnio;

    return `
        <div class="arca-card" style="border-top: 4px solid var(--primary);">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
                <div>
                    <h3 style="font-size:16px;">📈 Resumen Anual ${anio} — Proyección Ganancias (Acumulado Ene - ${formatearMesCorto(periodo)})</h3>
                    <small class="card-meta">Suma automática de los meses cargados en ${anio}</small>
                </div>
                <div style="display:flex; align-items:center; gap:8px; background:#fef3c7; padding:6px 12px; border-radius:8px;">
                    <label style="font-size:12px; font-weight:700; color:#92400e;">Compras no tenidas en cuenta ($):</label>
                    <input type="number" step="0.01" value="${noComputables || ''}" placeholder="0,00"
                        onchange="updComprasNoComputablesRI('${cli.id}', '${anio}', this.value)"
                        style="width:140px; padding:5px 8px; border:1px solid #f59e0b; border-radius:6px; text-align:right; font-weight:700;">
                </div>
            </div>

            <div class="dom-grid-2">
                <table class="tax-table">
                    <thead>
                        <tr><th>Concepto</th><th class="num">Neto / Base</th><th class="num">IVA</th><th class="num">Total</th></tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td><strong>Ingresos Acumulados</strong></td>
                            <td class="num">${formatearMonedaDecimales(ingNeto)}</td>
                            <td class="num">${formatearMonedaDecimales(ingIva)}</td>
                            <td class="num"><strong>${formatearMonedaDecimales(ingTotal)}</strong></td>
                        </tr>
                        <tr>
                            <td><strong>Compras (Neto + No Gr. + Ex.)</strong></td>
                            <td class="num">${formatearMonedaDecimales(cmpNeto)}</td>
                            <td class="num">${formatearMonedaDecimales(cmpIva)}</td>
                            <td class="num">${formatearMonedaDecimales(cmpTotal)}</td>
                        </tr>
                        ${noComputables > 0 ? `
                        <tr>
                            <td style="color:var(--warning);">(-) Compras no tenidas en cuenta</td>
                            <td class="num" style="color:var(--warning);">-${formatearMonedaDecimales(noComputables)}</td>
                            <td class="num">-</td>
                            <td class="num">-</td>
                        </tr>
                        <tr class="tax-row-total">
                            <td>Compras Netas Computables</td>
                            <td class="num">${formatearMonedaDecimales(cmpNetoDeducible)}</td>
                            <td class="num">${formatearMonedaDecimales(cmpIva)}</td>
                            <td class="num">${formatearMonedaDecimales(cmpTotal - noComputables)}</td>
                        </tr>` : ''}
                    </tbody>
                </table>

                <table class="tax-table">
                    <thead><tr><th colspan="2">Indicadores Clave para Ganancias</th></tr></thead>
                    <tbody>
                        <tr>
                            <td>Ingresos Netos Acumulados</td>
                            <td class="num">${formatearMonedaDecimales(ingNeto)}</td>
                        </tr>
                        <tr>
                            <td>(-) Compras Netas Computables</td>
                            <td class="num">-${formatearMonedaDecimales(cmpNetoDeducible)}</td>
                        </tr>
                        <tr>
                            <td>(-) Ingresos Brutos Pagados (${anio})</td>
                            <td class="num">-${formatearMonedaDecimales(iibbPagadosAnio)}</td>
                        </tr>
                        <tr class="${resultadoAntesGanancias > 0 ? 'tax-row-highlight' : 'tax-row-success'}">
                            <td><strong>Diferencia Bruta (Ventas - Compras - IIBB)</strong></td>
                            <td class="num"><strong>${formatearMonedaDecimales(resultadoAntesGanancias)}</strong></td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>
    `;
}
// ==========================================
// MÓDULO TASA MUNICIPAL / APR (LA PLATA)
// ==========================================
function getDatosAPR(cli, periodo) {
    if (!cli.aprData) cli.aprData = {};
    if (!cli.aprData[periodo]) {
        const mesAnt = getPeriodoAnterior(periodo);
        const ant = cli.aprData[mesAnt];
        cli.aprData[periodo] = {
            tipo: ant?.tipo || 'monotasa', // 'monotasa' | 'ddjj'
            baseImponible: null, // null = toma automático de IVA o Monotributo
            alicuotaPct: ant?.alicuotaPct ?? 0.6, // Ej: 0.6% (6 por mil)
            minimoObligatorio: ant?.minimoObligatorio ?? 0,
            publicidadPropaganda: ant?.publicidadPropaganda ?? 0,
            retencionesApr: 0,
            saldoFavorAnt: ant ? calcularAPR(cli, mesAnt, ant).nuevoSaldoFavor : 0
        };
    }
    return cli.aprData[periodo];
}

function getBaseAutomaticaAPR(cli, periodo) {
    if (cli.iva === 'Responsable Inscripto') {
        const dRi = cli.riData?.[periodo];
        return dRi ? calcularLiquidacionIVA(dRi).totalNetoVentas : 0;
    }
    if (cli.iva === 'Monotributo') {
        return Number(cli.facturacionMensual?.[periodo]) || 0;
    }
    return 0;
}

function calcularAPR(cli, periodo, d) {
    const baseAuto = getBaseAutomaticaAPR(cli, periodo);
    const base = (d.baseImponible !== null && d.baseImponible !== '') ? Number(d.baseImponible) : baseAuto;
    const impCalculado = base * ((Number(d.alicuotaPct) || 0) / 100);
    const minimo = Number(d.minimoObligatorio) || 0;
    const segHigiene = Math.max(impCalculado, minimo);
    const aplicoMinimo = minimo > impCalculado && minimo > 0;
    const publicidad = Number(d.publicidadPropaganda) || 0;

    const diffSegHig = segHigiene - (Number(d.saldoFavorAnt) || 0) - (Number(d.retencionesApr) || 0);
    const aPagarSegHig = diffSegHig > 0 ? diffSegHig : 0;
    const nuevoSaldoFavor = diffSegHig < 0 ? Math.abs(diffSegHig) : 0;
    const totalPagarAPR = aPagarSegHig + publicidad;

    return { base, impCalculado, segHigiene, aplicoMinimo, publicidad, aPagarSegHig, nuevoSaldoFavor, totalPagarAPR };
}

function updAPR(clienteId, campo, valor) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const d = getDatosAPR(cli, getPeriodoLiquidado());
    if (campo === 'tipo') {
        d.tipo = valor;
    } else if (campo === 'baseImponible' && String(valor).trim() === '') {
        d.baseImponible = null;
    } else {
        d[campo] = parsearNumeroAR(valor);
    }
    guardarDatos();
    renderizarDetalleCliente();
}

function renderizarBloqueAPR(cli, periodo) {
    if (!(cli.modulos || []).includes('tasa_muni')) return '';
    const d = getDatosAPR(cli, periodo);

    if (d.tipo === 'monotasa') {
        return `
            <div class="arca-card" style="padding:16px 24px;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                    <div>
                        <h3 style="font-size:15px;">🏛️ Tasa Municipal / APR (${formatearMesCorto(periodo)})</h3>
                        <small class="card-meta">Modalidad: <strong>Monotasa (Importe fijo)</strong> — Se controla directo desde la tarea del Tablero Mensual.</small>
                    </div>
                    <select onchange="updAPR('${cli.id}', 'tipo', this.value)" style="padding:6px 10px; border-radius:6px; border:1px solid var(--border); font-size:12px; font-weight:600;">
                        <option value="monotasa" selected>Modo: Monotasa (Fijo)</option>
                        <option value="ddjj">Modo: DDJJ Seg. e Higiene + Publicidad</option>
                    </select>
                </div>
            </div>`;
    }

    const c = calcularAPR(cli, periodo, d);
    return `
        <div class="arca-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
                <div>
                    <h3 style="font-size:16px;">🏛️ APR — Seguridad e Higiene + Publicidad (${formatearMesCorto(periodo)})</h3>
                    <small class="card-meta">La base toma automático la facturación del mes (podés editarla si corresponde)</small>
                </div>
                <select onchange="updAPR('${cli.id}', 'tipo', this.value)" style="padding:6px 10px; border-radius:6px; border:1px solid var(--border); font-size:12px; font-weight:600;">
                    <option value="monotasa">Modo: Monotasa (Fijo)</option>
                    <option value="ddjj" selected>Modo: DDJJ Seg. e Higiene + Publicidad</option>
                </select>
            </div>

            <div class="dom-grid-2">
                <table class="tax-table">
                    <tr><th>Base Imponible ($)</th><td><input type="number" step="0.01" value="${c.base || ''}" placeholder="0,00" onchange="updAPR('${cli.id}', 'baseImponible', this.value)"></td></tr>
                    <tr><th>Alícuota Seg. e Higiene (%)</th><td><input type="number" step="0.01" value="${d.alicuotaPct}" onchange="updAPR('${cli.id}', 'alicuotaPct', this.value)"></td></tr>
                    <tr><th>Mínimo Obligatorio ($)</th><td><input type="number" step="0.01" value="${d.minimoObligatorio || ''}" placeholder="0,00" onchange="updAPR('${cli.id}', 'minimoObligatorio', this.value)"></td></tr>
                    <tr><th>Saldo a Favor Anterior ($)</th><td><input type="number" step="0.01" value="${d.saldoFavorAnt || ''}" placeholder="0,00" onchange="updAPR('${cli.id}', 'saldoFavorAnt', this.value)"></td></tr>
                    <tr><th>Retenciones / Percepciones ($)</th><td><input type="number" step="0.01" value="${d.retencionesApr || ''}" placeholder="0,00" onchange="updAPR('${cli.id}', 'retencionesApr', this.value)"></td></tr>
                    <tr><th>Publicidad y Propaganda (Fijo $)</th><td><input type="number" step="0.01" value="${d.publicidadPropaganda || ''}" placeholder="0,00" onchange="updAPR('${cli.id}', 'publicidadPropaganda', this.value)"></td></tr>
                </table>

                <table class="tax-table">
                    <thead><tr><th colspan="2">Determinación APR</th></tr></thead>
                    <tbody>
                        <tr><td>Impuesto por Alícuota (${d.alicuotaPct}%)</td><td class="num">${formatearMonedaDecimales(c.impCalculado)}</td></tr>
                        <tr>
                            <td>Tasa Seg. e Higiene Determinada ${c.aplicoMinimo ? '<span class="badge badge-otro">Aplica Mínimo</span>' : ''}</td>
                            <td class="num"><strong>${formatearMonedaDecimales(c.segHigiene)}</strong></td>
                        </tr>
                        <tr><td>(-) Saldo Favor / Retenciones</td><td class="num">-${formatearMonedaDecimales((Number(d.saldoFavorAnt)||0) + (Number(d.retencionesApr)||0))}</td></tr>
                        <tr><td>Neto Seg. e Higiene a Pagar</td><td class="num">${formatearMonedaDecimales(c.aPagarSegHig)}</td></tr>
                        <tr><td>(+) Publicidad y Propaganda</td><td class="num">${formatearMonedaDecimales(c.publicidad)}</td></tr>
                        <tr class="tax-row-danger">
                            <td><strong>TOTAL A PAGAR APR</strong></td>
                            <td class="num"><strong>${formatearMonedaDecimales(c.totalPagarAPR)}</strong></td>
                        </tr>
                        ${c.nuevoSaldoFavor > 0 ? `<tr class="tax-row-success"><td>Nuevo Saldo a Favor</td><td class="num">${formatearMonedaDecimales(c.nuevoSaldoFavor)}</td></tr>` : ''}
                    </tbody>
                </table>
            </div>
        </div>`;
}
// ==========================================
// HONORARIOS DDJJ GANANCIAS (EN MÓDULOS CPCE)
// ==========================================
function getValorModulo() {
    return Number(db.valorModuloCPCE) || 0;
}

function configurarValorModulo() {
    const actual = getValorModulo();
    const nuevo = prompt('Ingresá el valor actual del Módulo del Consejo de Ciencias Económicas ($):', actual);
    if (nuevo === null) return;
    db.valorModuloCPCE = parseFloat(nuevo) || 0;
    guardarDatos();
    renderizarTodo();
    mostrarToast('📐 Valor del Módulo actualizado a ' + formatearMoneda(db.valorModuloCPCE));
}

function getEstadoModulosGanancias(cli) {
    const pactados = Number(cli.gananciasModulosPactados) || 0;
    const pagados = Number(cli.gananciasModulosPagados) || 0;
    const pendientes = Math.max(0, pactados - pagados);
    const pesosPendientes = pendientes * getValorModulo();
    return { pactados, pagados, pendientes, pesosPendientes };
}

function abrirModalGananciasMod(clienteId) {
    const cli = db.clientes.find(c => c.id === clienteId);
    if (!cli) return;
    const est = getEstadoModulosGanancias(cli);
    const valMod = getValorModulo();

    document.getElementById('modalGanTitulo').textContent = `Ganancias (Módulos): ${cli.nombre}`;
    document.getElementById('ganClienteId').value = clienteId;
    document.getElementById('ganModulosPactados').value = est.pactados;
    document.getElementById('ganModulosPagados').value = est.pagados;
    document.getElementById('ganSumarPagoMod').value = 0;

    document.getElementById('infoGananciasResumen').innerHTML =
        `Valor Módulo vigente: <strong>${formatearMoneda(valMod)}</strong><br>` +
        `Saldo actual: <strong>${est.pendientes} módulos</strong> (${formatearMoneda(est.pesosPendientes)})`;

    document.getElementById('modalGananciasMod').classList.add('open');
}

function guardarModulosGanancias(e) {
    e.preventDefault();
    const clienteId = document.getElementById('ganClienteId').value;
    const cli = db.clientes.find(c => c.id === clienteId);
    if (!cli) return;

    const pactados = parseFloat(document.getElementById('ganModulosPactados').value) || 0;
    const pagadosBase = parseFloat(document.getElementById('ganModulosPagados').value) || 0;
    const pagoHoy = parseFloat(document.getElementById('ganSumarPagoMod').value) || 0;

    cli.gananciasModulosPactados = pactados;
    cli.gananciasModulosPagados = pagadosBase + pagoHoy;

    guardarDatos();
    cerrarModal('modalGananciasMod');
    renderizarTodo();
    mostrarToast('📐 Módulos de Ganancias actualizados');
}
function updNotasDetalleCliente(clienteId, texto) {
    const cli = db.clientes.find(c => c.id === clienteId);
    if (!cli) return;
    cli.notas = texto;
    guardarDatos();
    renderizarPadron();
    mostrarToast('📝 Notas guardadas');
}
function autoAjustarAltura(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
}
// ==========================================
// MÓDULO INGRESOS BRUTOS LOCAL (PARA TODOS LOS CLIENTES)
// ==========================================
function getListaIibbLocal(cli, periodo) {
    // Usamos cli.riData[periodo].iibbLocal para conservar todo lo que ya tengas cargado
    if (!cli.riData) cli.riData = {};
    if (!cli.riData[periodo]) {
        getDatosRI(cli, periodo);
    }
    if (!cli.riData[periodo].iibbLocal) {
        cli.riData[periodo].iibbLocal = [
            { actividad: 'Principal', monto: 0, alicuota: 3.5, saldoFavorAnt: 0, retenciones: 0, percepciones: 0, bancarias: 0 }
        ];
    }
    // Si es Monotributo y la única actividad está en 0, precargar con la facturación del mes
    const lista = cli.riData[periodo].iibbLocal;
    if (cli.iva === 'Monotributo' && lista.length === 1 && !lista[0].monto) {
        lista[0].monto = Number(cli.facturacionMensual?.[periodo]) || 0;
    }
    return lista;
}

function updIibbLoc(clienteId, idx, campo, val) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const lista = getListaIibbLocal(cli, getPeriodoLiquidado());
    lista[idx][campo] = campo === 'actividad' ? val : (parseFloat(val) || 0);
    guardarDatos();
    renderizarDetalleCliente();
}

function addIibbLoc(clienteId) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const lista = getListaIibbLocal(cli, getPeriodoLiquidado());
    lista.push({ actividad: 'Nueva Act.', monto: 0, alicuota: 3.5, saldoFavorAnt: 0, retenciones: 0, percepciones: 0, bancarias: 0 });
    guardarDatos();
    renderizarDetalleCliente();
}

function delIibbLoc(clienteId, idx) {
    const cli = db.clientes.find(c => c.id === clienteId);
    const lista = getListaIibbLocal(cli, getPeriodoLiquidado());
    lista.splice(idx, 1);
    guardarDatos();
    renderizarDetalleCliente();
}

function renderizarBloqueIIBBLocal(cli, periodo) {
    if (!(cli.modulos || []).includes('iibb_local')) return '';
    const lista = getListaIibbLocal(cli, periodo);

    let totMonto = 0, totImp = 0, totRet = 0, totPagar = 0, totFavor = 0;
    const filas = lista.map((item, i) => {
        const calc = calcularFilaIibbLocal(item);
        totMonto += calc.base;
        totImp += calc.impuesto;
        totRet += calc.totalRet;
        totPagar += calc.aPagar;
        totFavor += calc.nuevoSaldoFavor;
        return `
            <tr>
                <td><input type="text" class="txt-left" value="${item.actividad}" onchange="updIibbLoc('${cli.id}', ${i}, 'actividad', this.value)"></td>
                <td><input type="number" step="0.01" value="${item.monto || ''}" placeholder="0,00" onchange="updIibbLoc('${cli.id}', ${i}, 'monto', this.value)"></td>
                <td><input type="number" step="0.01" value="${item.alicuota}" style="width:65px;" onchange="updIibbLoc('${cli.id}', ${i}, 'alicuota', this.value)"></td>
                <td class="num">${formatearMonedaDecimales(calc.impuesto)}</td>
                <td><input type="number" step="0.01" value="${item.saldoFavorAnt || ''}" placeholder="0,00" onchange="updIibbLoc('${cli.id}', ${i}, 'saldoFavorAnt', this.value)"></td>
                <td><input type="number" step="0.01" value="${item.retenciones || ''}" placeholder="0,00" onchange="updIibbLoc('${cli.id}', ${i}, 'retenciones', this.value)"></td>
                <td><input type="number" step="0.01" value="${item.percepciones || ''}" placeholder="0,00" onchange="updIibbLoc('${cli.id}', ${i}, 'percepciones', this.value)"></td>
                <td><input type="number" step="0.01" value="${item.bancarias || ''}" placeholder="0,00" onchange="updIibbLoc('${cli.id}', ${i}, 'bancarias', this.value)"></td>
                <td class="num">${formatearMonedaDecimales(calc.totalRet)}</td>
                <td class="num" style="color:var(--danger); font-weight:700;">${calc.aPagar > 0 ? formatearMonedaDecimales(calc.aPagar) : '-'}</td>
                <td class="num" style="color:var(--success); font-weight:700;">${calc.nuevoSaldoFavor > 0 ? formatearMonedaDecimales(calc.nuevoSaldoFavor) : '-'}</td>
                <td style="text-align:center;"><button class="btn-danger-ghost" onclick="delIibbLoc('${cli.id}', ${i})">&times;</button></td>
            </tr>`;
    }).join('');

    return `
        <div class="arca-card">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                <h3 style="font-size:16px;">🏛️ Ingresos Brutos Local (${formatearMesCorto(periodo)})</h3>
                <button class="btn btn-sm btn-outline" onclick="addIibbLoc('${cli.id}')">+ Agregar Actividad</button>
            </div>
            <div style="overflow-x:auto;">
                <table class="tax-table">
                    <thead>
                        <tr>
                            <th>Actividad</th><th class="num">Monto Neto</th><th class="num">Alíc. %</th><th class="num">Impuesto</th>
                            <th class="num">Saldo Favor Ant.</th><th class="num">Retenciones</th><th class="num">Percepciones</th>
                            <th class="num">Bancarias</th><th class="num">Tot. Deducc.</th><th class="num">Total a Pagar</th><th class="num">Saldo a Favor</th><th></th>
                        </tr>
                    </thead>
                    <tbody>${filas}</tbody>
                    <tfoot>
                        <tr class="tax-row-total">
                            <td>Total</td><td class="num">${formatearMonedaDecimales(totMonto)}</td><td></td>
                            <td class="num">${formatearMonedaDecimales(totImp)}</td><td></td><td></td><td></td><td></td>
                            <td class="num">${formatearMonedaDecimales(totRet)}</td>
                            <td class="num" style="color:var(--danger);">${formatearMonedaDecimales(totPagar)}</td>
                            <td class="num" style="color:var(--success);">${formatearMonedaDecimales(totFavor)}</td><td></td>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </div>`;
}

// ==========================================
// SOLAPA 5: SIMULADOR Y GESTIÓN DE AUMENTOS
// ==========================================
let subAumentoActivo = 'clientes'; // 'clientes' | 'lucas' | 'lujan' | 'alquiler'
let borradorAumentosClientes = {}; // Guarda los ajustes temporales antes de aplicar

function cambiarSubAumento(sub) {
    subAumentoActivo = sub;
    ['clientes', 'lucas', 'lujan', 'alquiler'].forEach(k => {
        const btn = document.getElementById('btnSubAum_' + k);
        if (btn) {
            btn.className = (k === sub) ? 'btn btn-primary' : 'btn btn-outline';
        }
    });
    renderizarAumentos();
}

function renderizarAumentos() {
    const cont = document.getElementById('contenido-aumentos');
    if (!cont) return;

    if (subAumentoActivo === 'clientes') {
        renderizarAumentoClientes(cont);
    } else if (subAumentoActivo === 'lucas') {
        renderizarAumentoLucas(cont);
    } else if (subAumentoActivo === 'lujan') {
        renderizarAumentoLujan(cont);
    } else if (subAumentoActivo === 'alquiler') {
        renderizarAumentoAlquiler(cont);
    }
    if (typeof aplicarFormatoCifrasEnInputs === 'function') aplicarFormatoCifrasEnInputs();
}


// ------------------------------------------
// 1) HONORARIOS CLIENTES (POR % O IMPORTE REDONDEADO)
// ------------------------------------------
function renderizarAumentoClientes(cont) {
    const periodo = getPeriodoActivo();
    asegurarPeriodo(periodo);
    const pClientes = db.periodos[periodo]?.clientes || {};

    let totalActual = 0;
    let totalNuevo = 0;

    const filas = db.clientes.map(cli => {
        const reg = pClientes[cli.id];
        const actual = reg ? (Number(reg.cobro.pactado) || Number(cli.honorario) || 0) : (Number(cli.honorario) || 0);
        if (borradorAumentosClientes[cli.id] === undefined) {
            borradorAumentosClientes[cli.id] = actual;
        }
        const nuevo = Number(borradorAumentosClientes[cli.id]) || 0;
        const pctReal = actual > 0 ? (((nuevo - actual) / actual) * 100) : 0;

        totalActual += actual;
        totalNuevo += nuevo;

        return `
            <tr>
                <td>
                    <strong>${cli.nombre}</strong><br>
                    <small style="color:var(--muted)">${cli.iva}${cli.iva === 'Monotributo' ? ' Cat. ' + (cli.categoriaMono || 'A') : ''}</small>
                </td>
                <td class="num">${formatearMoneda(actual)}</td>
                <td style="width:120px;">
                    <input type="number" step="0.5" value="${pctReal !== 0 ? pctReal.toFixed(1) : ''}" placeholder="0 %"
                        onchange="simularPctCliente('${cli.id}', ${actual}, this.value)">
                </td>
                <td style="width:160px;">
                    <input type="number" step="100" value="${nuevo}"
                        onchange="simularMontoCliente('${cli.id}', this.value)">
                </td>
                <td class="num" style="font-weight:700; color:${nuevo > actual ? 'var(--success)' : 'var(--muted)'};">
                    ${nuevo > actual ? '+' + formatearMoneda(nuevo - actual) : '$ 0'}
                </td>
            </tr>`;
    }).join('');

    const diffTotal = totalNuevo - totalActual;
    const pctGlobal = totalActual > 0 ? ((diffTotal / totalActual) * 100).toFixed(1) : '0.0';

    cont.innerHTML = `
        <div class="arca-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
                <div>
                    <h3 style="font-size:16px;">💼 Ajuste Individual de Honorarios — Período ${formatearMesCorto(periodo)}</h3>
                    <small class="card-meta">Podés ingresar un % de suba o escribir directo el nuevo importe redondeado en la columna celeste</small>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    <button class="btn btn-sm btn-outline" onclick="aplicarPctTodosBorrador()">⚡ Aplicar % a todos</button>
                    <button class="btn btn-sm btn-outline" onclick="reiniciarBorradorClientes()">↺ Resetear</button>
                    <button class="btn btn-sm btn-primary" onclick="confirmarAumentosClientes()">✅ Confirmar y Guardar en ${formatearMesCorto(periodo)}</button>
                </div>
            </div>

            <div style="overflow-x:auto;">
                <table class="tax-table">
                    <thead>
                        <tr>
                            <th>Cliente</th>
                            <th class="num">Honorario Actual (${formatearMesCorto(periodo)})</th>
                            <th class="num">% Aumento</th>
                            <th class="num">Nuevo Honorario ($)</th>
                            <th class="num">Diferencia</th>
                        </tr>
                    </thead>
                    <tbody>${filas}</tbody>
                    <tfoot>
                        <tr class="tax-row-total">
                            <td>TOTAL CARTERA (${db.clientes.length} clientes)</td>
                            <td class="num">${formatearMoneda(totalActual)}</td>
                            <td class="num">+${pctGlobal}%</td>
                            <td class="num" style="color:var(--primary);">${formatearMoneda(totalNuevo)}</td>
                            <td class="num" style="color:var(--success);">+${formatearMoneda(diffTotal)}</td>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </div>`;
}

function simularPctCliente(clienteId, actual, pctStr) {
    const pct = parseFloat(pctStr) || 0;
    const calc = Math.round((actual * (1 + pct / 100)) / 100) * 100;
    borradorAumentosClientes[clienteId] = calc;
    renderizarAumentos();
}

function simularMontoCliente(clienteId, montoStr) {
    borradorAumentosClientes[clienteId] = parsearNumeroAR(montoStr);
    renderizarAumentos();
}

function aplicarPctTodosBorrador() {
    const pctStr = prompt('Ingresá el % de aumento para simular en todos los clientes (luego podés redondear cada uno):');
    if (!pctStr || isNaN(pctStr)) return;
    const pct = parseFloat(pctStr);
    const periodo = getPeriodoActivo();
    const pClientes = db.periodos[periodo]?.clientes || {};

    db.clientes.forEach(cli => {
        const actual = pClientes[cli.id]?.cobro.pactado ?? cli.honorario ?? 0;
        borradorAumentosClientes[cli.id] = Math.round((Number(actual) * (1 + pct / 100)) / 100) * 100;
    });
    renderizarAumentos();
}

function reiniciarBorradorClientes() {
    borradorAumentosClientes = {};
    renderizarAumentos();
}

function confirmarAumentosClientes() {
    const periodo = getPeriodoActivo();
    if (!confirm(`¿Confirmás actualizar los honorarios pactados en ${formatearMesCorto(periodo)} y como abono base de cada cliente?`)) return;

    db.clientes.forEach(cli => {
        if (borradorAumentosClientes[cli.id] !== undefined) {
            const nuevo = Number(borradorAumentosClientes[cli.id]) || 0;
            cli.honorario = nuevo;
            if (db.periodos[periodo]?.clientes[cli.id]) {
                db.periodos[periodo].clientes[cli.id].cobro.pactado = nuevo;
            }
        }
    });
    borradorAumentosClientes = {};
    guardarDatos();
    renderizarTodo();
    mostrarToast(`✅ Honorarios actualizados en ${formatearMesCorto(periodo)}`);
}
// ------------------------------------------
// 2) LUCAS GONZALO (GIMNASIO: INFLACIÓN + ALQUILER + COMPETENCIA)
// ------------------------------------------
function getDatosLucas() {
    if (!db.aumentosLucas) {
        db.aumentosLucas = {
            alquilerAnterior: 800000,
            alquilerActual: 1000000,
            mesesInflacion: [
                { mes: 'Mes 1', pct: 1.9 },
                { mes: 'Mes 2', pct: 2.1 },
                { mes: 'Mes 3', pct: 2.3 },
                { mes: 'Mes 4', pct: 2.5 }
            ],
            planes: [
                { nombre: '2 veces por semana', actual: 26000, competencia: 32000, nuevoRedondeado: 28000 },
                { nombre: '3 veces por semana', actual: 30000, competencia: 38000, nuevoRedondeado: 33000 }
            ]
        };
    }
    return db.aumentosLucas;
}

function renderizarAumentoLucas(cont) {
    const d = getDatosLucas();

    // Cálculo factor inflación compuesta
    let factorInf = 1;
    (d.mesesInflacion || []).forEach(m => {
        factorInf *= (1 + ((Number(m.pct) || 0) / 100));
    });
    const pctInfAcum = (factorInf - 1) * 100;

    // Cálculo variación alquiler
    const alqAnt = Number(d.alquilerAnterior) || 0;
    const alqAct = Number(d.alquilerActual) || 0;
    const factorAlq = alqAnt > 0 ? (alqAct / alqAnt) : 1;
    const pctAlq = (factorAlq - 1) * 100;

    const filasInf = (d.mesesInflacion || []).map((m, i) => `
        <tr>
            <td><input type="text" class="txt-left" value="${m.mes}" onchange="updLucasInf(${i}, 'mes', this.value)"></td>
            <td><input type="number" step="0.1" value="${m.pct}" onchange="updLucasInf(${i}, 'pct', this.value)"></td>
            <td style="width:32px; text-align:center;"><button class="btn-danger-ghost" onclick="delLucasInf(${i})">&times;</button></td>
        </tr>`).join('');

    const filasPlanes = (d.planes || []).map((p, i) => {
        const act = Number(p.actual) || 0;
        const sugInf = act * factorInf;
        const sugAlq = act * factorAlq;
        const nuevo = Number(p.nuevoRedondeado) || 0;
        const pctFinal = act > 0 ? (((nuevo - act) / act) * 100) : 0;

        return `
            <tr>
                <td><input type="text" class="txt-left" value="${p.nombre}" onchange="updLucasPlan(${i}, 'nombre', this.value)"></td>
                <td><input type="number" step="100" value="${act}" onchange="updLucasPlan(${i}, 'actual', this.value)"></td>
                <td class="num" style="background:#f8fafc;">${formatearMoneda(sugInf)}</td>
                <td class="num" style="background:#f8fafc;">${formatearMoneda(sugAlq)}</td>
                <td><input type="number" step="100" value="${p.competencia || 0}" onchange="updLucasPlan(${i}, 'competencia', this.value)"></td>
                <td><input type="number" step="100" value="${nuevo}" style="border-color:var(--primary);" onchange="updLucasPlan(${i}, 'nuevoRedondeado', this.value)"></td>
                <td class="num" style="font-weight:700; color:var(--primary);">+${pctFinal.toFixed(1)}%</td>
                <td style="text-align:center;"><button class="btn-danger-ghost" onclick="delLucasPlan(${i})">&times;</button></td>
            </tr>`;
    }).join('');

    cont.innerHTML = `
        <div class="arca-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
                <div>
                    <h3 style="font-size:16px;">🏋️ Lucas Gonzalo — Simulador de Cuotas Gimnasio</h3>
                    <small class="card-meta">Cruza Inflación Compuesta, Variación del Alquiler del Local y Precios de Competencia</small>
                </div>
                <button class="btn btn-sm btn-primary" onclick="consolidarPreciosLucas()">✅ Aplicar Nuevos Precios como Base</button>
            </div>

            <div class="dom-grid-2" style="margin-bottom:18px;">
                <div style="border:1px solid var(--border); border-radius:10px; padding:12px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                        <strong style="font-size:13px;">1. Inflación del Período</strong>
                        <button class="btn btn-sm btn-outline" onclick="addLucasInf()">+ Mes</button>
                    </div>
                    <table class="tax-table">
                        <thead><tr><th>Mes</th><th class="num">Inflación (%)</th><th></th></tr></thead>
                        <tbody>${filasInf}</tbody>
                        <tfoot>
                            <tr class="tax-row-highlight">
                                <td>Inflación Compuesta Acumulada</td>
                                <td class="num">+${pctInfAcum.toFixed(2)}%</td>
                                <td></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>

                <div style="border:1px solid var(--border); border-radius:10px; padding:12px;">
                    <strong style="font-size:13px; display:block; margin-bottom:8px;">2. Variación Alquiler del Local</strong>
                    <table class="tax-table">
                        <tr><th>Alquiler Anterior ($)</th><td><input type="number" step="1000" value="${alqAnt}" onchange="updLucasCampo('alquilerAnterior', this.value)"></td></tr>
                        <tr><th>Alquiler Actual ($)</th><td><input type="number" step="1000" value="${alqAct}" onchange="updLucasCampo('alquilerActual', this.value)"></td></tr>
                        <tr class="tax-row-highlight">
                            <td>Variación Alquiler</td>
                            <td class="num">${pctAlq >= 0 ? '+' : ''}${pctAlq.toFixed(2)}%</td>
                        </tr>
                    </table>
                </div>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                <strong style="font-size:14px;">3. Comparativa de Planes y Definición de Tarifas</strong>
                <button class="btn btn-sm btn-outline" onclick="addLucasPlan()">+ Agregar Plan</button>
            </div>
            <div style="overflow-x:auto;">
                <table class="tax-table">
                    <thead>
                        <tr>
                            <th>Plan / Actividad</th>
                            <th class="num">Precio Actual</th>
                            <th class="num">Sug. Inflación (+${pctInfAcum.toFixed(1)}%)</th>
                            <th class="num">Sug. Alquiler (+${pctAlq.toFixed(1)}%)</th>
                            <th class="num">Competencia</th>
                            <th class="num">Nuevo Precio Final ($)</th>
                            <th class="num">% Suba Real</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody>${filasPlanes}</tbody>
                </table>
            </div>
        </div>`;
}

function updLucasCampo(campo, val) {
    getDatosLucas()[campo] = parsearNumeroAR(val);
    guardarDatos();
    renderizarAumentos();
}
function updLucasInf(i, campo, val) {
    getDatosLucas().mesesInflacion[i][campo] = campo === 'mes' ? val : (parseFloat(val) || 0);
    guardarDatos();
    renderizarAumentos();
}
function addLucasInf() {
    const d = getDatosLucas();
    d.mesesInflacion.push({ mes: 'Mes ' + (d.mesesInflacion.length + 1), pct: 0 });
    guardarDatos();
    renderizarAumentos();
}
function delLucasInf(i) {
    getDatosLucas().mesesInflacion.splice(i, 1);
    guardarDatos();
    renderizarAumentos();
}
function updLucasPlan(i, campo, val) {
    getDatosLucas().planes[i][campo] = campo === 'nombre' ? val : parsearNumeroAR(val);
    guardarDatos();
    renderizarAumentos();
}
function addLucasPlan() {
    getDatosLucas().planes.push({ nombre: 'Nuevo Plan', actual: 0, competencia: 0, nuevoRedondeado: 0 });
    guardarDatos();
    renderizarAumentos();
}
function delLucasPlan(i) {
    getDatosLucas().planes.splice(i, 1);
    guardarDatos();
    renderizarAumentos();
}
function consolidarPreciosLucas() {
    if (!confirm('¿Pasar los "Nuevos Precios Finales" como Precio Actual base para el próximo aumento?')) return;
    getDatosLucas().planes.forEach(p => { p.actual = Number(p.nuevoRedondeado) || 0; });
    guardarDatos();
    renderizarAumentos();
    mostrarToast('✅ Tarifas de Lucas Gonzalo actualizadas como base');
}
// ------------------------------------------
// 3) LUJÁN CEREZO (GYM / RUNNING + HORA PROFE POR INFLACIÓN)
// ------------------------------------------
function getDatosLujan() {
    if (!db.aumentosLujan) {
        db.aumentosLujan = {
            mesesInflacion: [
                { mes: 'Junio', pct: 1.6 },
                { mes: 'Julio', pct: 1.9 },
                { mes: 'Agosto', pct: 1.9 },
                { mes: 'Septiembre', pct: 2.1 }
            ],
            actividades: [
                { nombre: '2 veces por semana', actual: 26000, redondeado: 28000 },
                { nombre: '3 veces por semana', actual: 30000, redondeado: 32500 },
                { nombre: 'Running', actual: 16500, redondeado: 18000 }
            ],
            horaProfeActual: 6200,
            horaProfeRedondeada: 6700
        };
    }
    return db.aumentosLujan;
}

function renderizarAumentoLujan(cont) {
    const d = getDatosLujan();

    let factorInf = 1;
    (d.mesesInflacion || []).forEach(m => {
        factorInf *= (1 + ((Number(m.pct) || 0) / 100));
    });
    const pctInfAcum = (factorInf - 1) * 100;

    const filasInf = (d.mesesInflacion || []).map((m, i) => `
        <tr>
            <td><input type="text" class="txt-left" value="${m.mes}" onchange="updLujanInf(${i}, 'mes', this.value)"></td>
            <td><input type="number" step="0.1" value="${m.pct}" onchange="updLujanInf(${i}, 'pct', this.value)"></td>
            <td style="width:32px; text-align:center;"><button class="btn-danger-ghost" onclick="delLujanInf(${i})">&times;</button></td>
        </tr>`).join('');

    const filasAct = (d.actividades || []).map((a, i) => {
        const act = Number(a.actual) || 0;
        const exacto = act * factorInf;
        const red = Number(a.redondeado) || 0;
        const pctReal = act > 0 ? (((red - act) / act) * 100) : 0;

        return `
            <tr>
                <td><input type="text" class="txt-left" value="${a.nombre}" onchange="updLujanAct(${i}, 'nombre', this.value)"></td>
                <td><input type="number" step="100" value="${act}" onchange="updLujanAct(${i}, 'actual', this.value)"></td>
                <td class="num" style="background:#f8fafc;">${formatearMonedaDecimales(exacto)}</td>
                <td><input type="number" step="100" value="${red}" style="border-color:var(--primary);" onchange="updLujanAct(${i}, 'redondeado', this.value)"></td>
                <td class="num" style="font-weight:700; color:var(--primary);">+${pctReal.toFixed(1)}%</td>
                <td style="text-align:center;"><button class="btn-danger-ghost" onclick="delLujanAct(${i})">&times;</button></td>
            </tr>`;
    }).join('');

    const hpAct = Number(d.horaProfeActual) || 0;
    const hpExacta = hpAct * factorInf;
    const hpRed = Number(d.horaProfeRedondeada) || 0;
    const hpPctReal = hpAct > 0 ? (((hpRed - hpAct) / hpAct) * 100) : 0;

    cont.innerHTML = `
        <div class="arca-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
                <div>
                    <h3 style="font-size:16px;">🏃‍♀️ Luján Cerezo — Cuotas Alumnos y Valor Hora Profe</h3>
                    <small class="card-meta">Ajuste por inflación compuesta del cuatrimestre tanto en cuotas como en honorarios de profes</small>
                </div>
                <button class="btn btn-sm btn-primary" onclick="consolidarPreciosLujan()">✅ Aplicar Nuevos Valores como Base</button>
            </div>

            <div class="dom-grid-2" style="margin-bottom:18px;">
                <div style="border:1px solid var(--border); border-radius:10px; padding:12px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                        <strong style="font-size:13px;">1. Inflación Acumulada (4 Meses)</strong>
                        <button class="btn btn-sm btn-outline" onclick="addLujanInf()">+ Mes</button>
                    </div>
                    <table class="tax-table">
                        <thead><tr><th>Mes</th><th class="num">Inflación (%)</th><th></th></tr></thead>
                        <tbody>${filasInf}</tbody>
                        <tfoot>
                            <tr class="tax-row-highlight">
                                <td>Inflación Compuesta Acumulada</td>
                                <td class="num">+${pctInfAcum.toFixed(2)}%</td>
                                <td></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>

                <div style="border:1px solid var(--border); border-radius:10px; padding:12px;">
                    <strong style="font-size:13px; display:block; margin-bottom:8px;">2. Valor Hora Profe (Sueldos / Colaboradores)</strong>
                    <table class="tax-table">
                        <tr><th>Valor Hora Actual ($)</th><td><input type="number" step="50" value="${hpAct}" onchange="updLujanCampo('horaProfeActual', this.value)"></td></tr>
                        <tr><th>Exacto c/ Inflación (+${pctInfAcum.toFixed(2)}%)</th><td class="num" style="background:#f8fafc;"><strong>${formatearMonedaDecimales(hpExacta)}</strong></td></tr>
                        <tr><th>Nuevo Valor Hora Redondeado ($)</th><td><input type="number" step="50" value="${hpRed}" style="border-color:var(--primary);" onchange="updLujanCampo('horaProfeRedondeada', this.value)"></td></tr>
                        <tr class="tax-row-highlight">
                            <td>Suba Real Hora Profe</td>
                            <td class="num">+${hpPctReal.toFixed(1)}%</td>
                        </tr>
                    </table>
                </div>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                <strong style="font-size:14px;">3. Cuotas Alumnos (Gym y Running)</strong>
                <button class="btn btn-sm btn-outline" onclick="addLujanAct()">+ Agregar Actividad</button>
            </div>
            <div style="overflow-x:auto;">
                <table class="tax-table">
                    <thead>
                        <tr>
                            <th>Actividad</th>
                            <th class="num">Cuota Actual</th>
                            <th class="num">Exacto c/ Inflación (+${pctInfAcum.toFixed(2)}%)</th>
                            <th class="num">Nueva Cuota Redondeada ($)</th>
                            <th class="num">% Suba Real</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody>${filasAct}</tbody>
                </table>
            </div>
        </div>`;
}

function updLujanCampo(campo, val) {
    getDatosLujan()[campo] = parsearNumeroAR(val);
    guardarDatos();
    renderizarAumentos();
}
function updLujanInf(i, campo, val) {
    getDatosLujan().mesesInflacion[i][campo] = campo === 'mes' ? val : (parseFloat(val) || 0);
    guardarDatos();
    renderizarAumentos();
}
function addLujanInf() {
    const d = getDatosLujan();
    d.mesesInflacion.push({ mes: 'Mes ' + (d.mesesInflacion.length + 1), pct: 0 });
    guardarDatos();
    renderizarAumentos();
}
function delLujanInf(i) {
    getDatosLujan().mesesInflacion.splice(i, 1);
    guardarDatos();
    renderizarAumentos();
}
function updLujanAct(i, campo, val) {
    getDatosLujan().actividades[i][campo] = campo === 'nombre' ? val : parsearNumeroAR(val);
    guardarDatos();
    renderizarAumentos();
}
function addLujanAct() {
    getDatosLujan().actividades.push({ nombre: 'Nueva Actividad', actual: 0, redondeado: 0 });
    guardarDatos();
    renderizarAumentos();
}
function delLujanAct(i) {
    getDatosLujan().actividades.splice(i, 1);
    guardarDatos();
    renderizarAumentos();
}
function consolidarPreciosLujan() {
    if (!confirm('¿Pasar los nuevos valores redondeados (cuotas y hora profe) como base actual para el próximo período?')) return;
    const d = getDatosLujan();
    d.actividades.forEach(a => { a.actual = Number(a.redondeado) || 0; });
    d.horaProfeActual = Number(d.horaProfeRedondeada) || 0;
    guardarDatos();
    renderizarAumentos();
    mostrarToast('✅ Valores de Luján Cerezo actualizados como base');
}

// ------------------------------------------
// 4) ALQUILER DEPARTAMENTO (TRAMOS CUATRIMESTRALES POR INFLACIÓN)
// ------------------------------------------
function getDatosAlquiler() {
    if (!db.aumentosAlquiler) {
        db.aumentosAlquiler = {
            tramos: [
                {
                    titulo: 'Tramo 1 (Jun – Sep -> Oct)',
                    montoBase: 800000,
                    meses: [
                        { mes: 'Junio', pct: 1.6 },
                        { mes: 'Julio', pct: 1.9 },
                        { mes: 'Agosto', pct: 1.9 },
                        { mes: 'Septiembre', pct: 2.1 }
                    ],
                    montoRedondeado: 862000
                }
            ]
        };
    }
    return db.aumentosAlquiler;
}

function renderizarAumentoAlquiler(cont) {
    const d = getDatosAlquiler();

    const tramosHTML = (d.tramos || []).map((t, tIdx) => {
        let factor = 1;
        const filasMeses = (t.meses || []).map((m, mIdx) => {
            factor *= (1 + ((Number(m.pct) || 0) / 100));
            return `
                <tr>
                    <td><input type="text" class="txt-left" value="${m.mes}" onchange="updAlqMes(${tIdx}, ${mIdx}, 'mes', this.value)"></td>
                    <td><input type="number" step="0.1" value="${m.pct}" onchange="updAlqMes(${tIdx}, ${mIdx}, 'pct', this.value)"></td>
                </tr>`;
        }).join('');

        const pctAcum = (factor - 1) * 100;
        const base = Number(t.montoBase) || 0;
        const exacto = base * factor;
        const redondeado = Number(t.montoRedondeado) || 0;

        return `
            <div style="border:1px solid var(--border); border-radius:12px; padding:16px; margin-bottom:16px; background:white;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
                    <input type="text" value="${t.titulo}" onchange="updAlqTramo(${tIdx}, 'titulo', this.value)"
                        style="font-size:15px; font-weight:700; border:1px solid var(--border); border-radius:6px; padding:5px 10px; min-width:260px;">
                    <button class="btn btn-sm btn-danger-ghost" onclick="delAlqTramo(${tIdx})">🗑️ Eliminar Tramo</button>
                </div>

                <div class="dom-grid-2">
                    <table class="tax-table">
                        <thead><tr><th>Mes del Cuatrimestre</th><th class="num">Inflación (%)</th></tr></thead>
                        <tbody>${filasMeses}</tbody>
                        <tfoot>
                            <tr class="tax-row-highlight">
                                <td>Inflación Compuesta Acumulada</td>
                                <td class="num">+${pctAcum.toFixed(2)}%</td>
                            </tr>
                        </tfoot>
                    </table>

                    <table class="tax-table">
                        <tr><th>Alquiler Base del Tramo ($)</th><td><input type="number" step="100" value="${base}" onchange="updAlqTramo(${tIdx}, 'montoBase', this.value)"></td></tr>
                        <tr><th>Nuevo Alquiler Exacto</th><td class="num" style="background:#f8fafc;"><strong>${formatearMonedaDecimales(exacto)}</strong></td></tr>
                        <tr><th>Nuevo Alquiler Redondeado ($)</th><td><input type="number" step="500" value="${redondeado}" style="border-color:var(--primary);" onchange="updAlqTramo(${tIdx}, 'montoRedondeado', this.value)"></td></tr>
                        <tr class="tax-row-success">
                            <td>Diferencia Mensual</td>
                            <td class="num">+${formatearMoneda(redondeado - base)}</td>
                        </tr>
                    </table>
                </div>
            </div>`;
    }).join('');

    cont.innerHTML = `
        <div class="arca-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
                <div>
                    <h3 style="font-size:16px;">🏢 Alquiler Departamento — Actualización cada 4 Meses</h3>
                    <small class="card-meta">Calcula la inflación compuesta del cuatrimestre y arrastra el monto redondeado al tramo siguiente</small>
                </div>
                <button class="btn btn-sm btn-primary" onclick="agregarSiguienteTramoAlquiler()">+ Crear Siguiente Cuatrimestre</button>
            </div>
            ${tramosHTML}
        </div>`;
}

function updAlqTramo(tIdx, campo, val) {
    getDatosAlquiler().tramos[tIdx][campo] = campo === 'titulo' ? val : parsearNumeroAR(val);
    guardarDatos();
    renderizarAumentos();
}
function updAlqMes(tIdx, mIdx, campo, val) {
    getDatosAlquiler().tramos[tIdx].meses[mIdx][campo] = campo === 'mes' ? val : (parseFloat(val) || 0);
    guardarDatos();
    renderizarAumentos();
}
function delAlqTramo(tIdx) {
    if (!confirm('¿Eliminar este tramo del historial?')) return;
    getDatosAlquiler().tramos.splice(tIdx, 1);
    guardarDatos();
    renderizarAumentos();
}
function agregarSiguienteTramoAlquiler() {
    const d = getDatosAlquiler();
    const ultimo = d.tramos[d.tramos.length - 1];
    const nuevaBase = ultimo ? (Number(ultimo.montoRedondeado) || Number(ultimo.montoBase) || 0) : 0;

    d.tramos.push({
        titulo: `Tramo ${d.tramos.length + 1} (Siguiente Cuatrimestre)`,
        montoBase: nuevaBase,
        meses: [
            { mes: 'Mes 1', pct: 0 },
            { mes: 'Mes 2', pct: 0 },
            { mes: 'Mes 3', pct: 0 },
            { mes: 'Mes 4', pct: 0 }
        ],
        montoRedondeado: nuevaBase
    });
    guardarDatos();
    renderizarAumentos();
    mostrarToast('🏢 Nuevo tramo creado tomando el último valor redondeado');
}
// ==========================================
// MOTOR DE VENCIMIENTOS POR REGLAS, CUIT Y ANUALES
// ==========================================
const FERIADOS_AR = [
    '2026-01-01', '2026-02-16', '2026-02-17', '2026-03-24', '2026-04-02', '2026-04-03',
    '2026-05-01', '2026-05-25', '2026-06-15', '2026-06-20', '2026-07-09', '2026-08-17',
    '2026-10-12', '2026-11-23', '2026-12-08', '2026-12-25',
    '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-24', '2027-03-26', '2027-04-02',
    '2027-05-01', '2027-05-25', '2027-06-20', '2027-06-21', '2027-07-09', '2027-08-16',
    '2027-10-11', '2027-11-22', '2027-12-08', '2027-12-25'
];

function esDiaHabil(fecha) {
    const diaSem = fecha.getDay();
    if (diaSem === 0 || diaSem === 6) return false;
    const iso = `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`;
    return !FERIADOS_AR.includes(iso);
}

function siguienteDiaHabil(anio, mes1a12, dia) {
    const d = new Date(anio, mes1a12 - 1, dia);
    while (!esDiaHabil(d)) {
        d.setDate(d.getDate() + 1);
    }
    return d;
}

function sumarDiasHabiles(fechaBase, cantidad) {
    const d = new Date(fechaBase.getTime());
    let sumados = 0;
    while (sumados < cantidad) {
        d.setDate(d.getDate() + 1);
        if (esDiaHabil(d)) sumados++;
    }
    return d;
}

function getEnesimoDiaHabil(anio, mes1a12, n) {
    const d = new Date(anio, mes1a12 - 1, 1);
    let cont = 0;
    while (true) {
        if (esDiaHabil(d)) {
            cont++;
            if (cont === n) return d;
        }
        d.setDate(d.getDate() + 1);
    }
}

function getTerminacionCuit(cuitStr) {
    const digitos = (cuitStr || '').replace(/\D/g, '');
    if (!digitos) return 0;
    return parseInt(digitos[digitos.length - 1], 10);
}

function getGrupoCuitCM(term) {
    // 0-2 -> 0 | 3-5 -> 1 | 6-7 -> 2 | 8-9 -> 3
    if (term <= 2) return 0;
    if (term <= 5) return 1;
    if (term <= 7) return 2;
    return 3;
}

function calcularVencimientoTarea(tituloTarea, cli, periodo, esAutomatica = true) {
    if (!esAutomatica) return { fecha: null, etapa: 'otros', texto: '', clase: '' };

    const [anioStr, mesStr] = periodo.split('-');
    const anio = parseInt(anioStr, 10);
    const mes = parseInt(mesStr, 10);
    const t = tituloTarea.toLowerCase();
    const term = getTerminacionCuit(cli.cuit);

    let fechaVenc = null;
    let etapa = 'otros';
    let nota = '';

    if (t.includes('anual')) {
        etapa = 'anuales';
        if (t.includes('cm05')) {
            fechaVenc = siguienteDiaHabil(anio, 6, 30);
            nota = 'Anual CM05';
        } else if (t.includes('ganancias')) {
            const baseGan = siguienteDiaHabil(anio, 6, 11);
            fechaVenc = sumarDiasHabiles(baseGan, Math.floor(term / 2));
            nota = `Anual Gan. Term. ${term}`;
        } else {
            const baseArba = siguienteDiaHabil(anio, 4, 20);
            fechaVenc = sumarDiasHabiles(baseArba, Math.floor(term / 2));
            nota = `Anual ARBA Term. ${term}`;
        }
    } else if (t.includes('doméstica') || t.includes('domestica') || t.includes('sueldo') || t.includes('f.931')) {
        fechaVenc = getEnesimoDiaHabil(anio, mes, 3);
        etapa = 'semana1';
        nota = '3.º día hábil';
    } else if (t.includes('autónomo') || t.includes('autonomo')) {
        fechaVenc = siguienteDiaHabil(anio, mes, 3);
        etapa = 'semana1';
        nota = 'Día 3 o hábil sig.';
    } else if (t.includes('mono') || t.includes('apr') || t.includes('tasa municipal')) {
        fechaVenc = siguienteDiaHabil(anio, mes, 20);
        etapa = 'monotributo';
        nota = 'Día 20 o hábil sig.';
    } else if (t.includes('hacer factura')) {
        fechaVenc = new Date(anio, mes - 1, 5);
        etapa = 'facturas';
        nota = 'Ideal < 5 (tope 10)';
    } else if (t.includes('anticipo')) {
        fechaVenc = siguienteDiaHabil(anio, mes, 10);
        etapa = 'planes_ant';
        nota = 'Vence día 10';
    } else if (t.includes('plan de pago')) {
        fechaVenc = new Date(anio, mes - 1, 15);
        etapa = 'planes_ant';
        nota = 'Avisar 15 (vence 16)';
    } else if (t.includes('sifere') || t.includes('cm')) {
        const base13 = siguienteDiaHabil(anio, mes, 13);
        fechaVenc = sumarDiasHabiles(base13, getGrupoCuitCM(term));
        etapa = 'cm';
        nota = `CM Term. ${term}`;
    } else if (t.includes('iva') || t.includes('iibb')) {
        const base18 = siguienteDiaHabil(anio, mes, 18);
        fechaVenc = sumarDiasHabiles(base18, Math.floor(term / 2));
        etapa = 'iva_iibb';
        nota = `Term. ${term}`;
    }

    if (!fechaVenc) return { fecha: null, etapa: 'otros', texto: '', clase: '' };

    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const vNorm = new Date(fechaVenc.getFullYear(), fechaVenc.getMonth(), fechaVenc.getDate());
    const diffDias = Math.round((vNorm - hoy) / (1000 * 60 * 60 * 24));
    const fechaCorta = `${String(vNorm.getDate()).padStart(2, '0')}/${String(vNorm.getMonth() + 1).padStart(2, '0')}`;

    let clase = 'badge-otro';
    if (diffDias < 0) clase = 'st-pendiente';
    else if (diffDias <= 2) clase = 'st-proceso';

    return {
        fecha: vNorm,
        etapa,
        texto: `${fechaCorta} (${nota})`,
        clase
    };
}
// ==========================================
// AUTO-FORMATEADOR DE INPUTS DE CIFRAS (1.234.567,89)
// ==========================================
function aplicarFormatoCifrasEnInputs() {
    // Selecciona todos los inputs numéricos que son cifras (excluye porcentajes, coeficientes, horas y viajes)
    const inputs = document.querySelectorAll(
        '.mes-input-card input, .tax-table input[type="number"], .dom-table input[type="number"], #tabla-honorarios input[type="number"], #contenido-aumentos input[type="number"]'
    );

    inputs.forEach(inp => {
        const step = inp.getAttribute('step') || '';
        const placeholder = inp.getAttribute('placeholder') || '';
        const onchangeStr = inp.getAttribute('onchange') || '';

        // Excluir porcentajes, coeficientes, horas y cantidades enteras
        const esPorcentajeOCoef =
            placeholder.includes('%') ||
            step === '0.1' ||
            step === '0.5' ||
            step === '1' ||
            step === '0.0001' ||
            onchangeStr.includes('Pct') ||
            onchangeStr.includes('pct') ||
            onchangeStr.includes('alicuota') ||
            onchangeStr.includes('coeficiente') ||
            onchangeStr.includes('horas') ||
            onchangeStr.includes('trabajadas') ||
            onchangeStr.includes('liquidadas') ||
            onchangeStr.includes('viajesPorDia') ||
            onchangeStr.includes('simularPct');

        if (esPorcentajeOCoef) return;

        const valActual = parseFloat(inp.value);
        inp.type = 'text';
        inp.setAttribute('inputmode', 'decimal');
        inp.style.textAlign = 'right';

        if (!isNaN(valActual) && valActual !== 0) {
            inp.value = formatearCifra(valActual, false);
        } else {
            inp.value = '';
        }

        inp.addEventListener('focus', () => alEnfocarCifra(inp));
        inp.addEventListener('blur', () => alSalirCifra(inp, false));
    });
}
