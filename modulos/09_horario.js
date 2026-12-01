// =========================================
// USAT+ v4 - MÓDULO 09: HORARIO INTERACTIVO
// =========================================
(() => {
    const ENV = window.USAT_ENV;
    const CORE = window.USAT_CORE;
    if (!ENV || !CORE) return;
    if (!window.location.href.includes('Main.aspx')) return;

    const CACHE_KEY = 'usat_cache_horario_v4';
    const CACHE_TTL_MS = 30 * 60 * 1000;
    const PREFS_KEY = 'usat_horario_prefs';
    const COLORES_KEY = 'usat_colores_horario';
    const MAPA_DIAS_JS = [null, 'LU', 'MA', 'MI', 'JU', 'VI', 'SA'];
    const SVG_ABRIR = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`;
    const SVG_LAPIZ = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`;

    let cursoActualSeleccionado = '';
    let datosHorarioMemoria = null; // { cursos: [], modUSAT: '2' }
    let mapaColoresMemoria = {};
    let timerNotasActivo = null;
    let escalaModal = 1;

    // Estado en memoria para panel en vivo
    let clasesHoy = [];
    let diaCalculado = -1;
    let ultimoFirmaLive = '';
    let timerLiveSync = null;
    let timerLiveInterval = null;
    let handlerVisibilidad = null;

    function cargarPreferencias() {
        try {
            const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
            if (saved && typeof saved === 'object') return saved;
        } catch (e) {}
        return {
            sombras: true, mayusculas: false, horas: true, fmt24: false, diasSinCursos: true,
            tamDias: 12, tamNom: 10, tamHora: 9, espNom: 1.1, radEsq: 4, anchCol: 100, altFil: 40, espaciado: 4
        };
    }

    function parsearMinutos(valor) {
        const m = String(valor || '').trim().match(/(\d{1,2}):(\d{2})\s*(AM|PM|A\.?\s*M\.?|P\.?\s*M\.?)?/i);
        if (!m) return Number.MAX_SAFE_INTEGER;
        let h = parseInt(m[1], 10);
        const min = parseInt(m[2], 10);
        const per = (m[3] || '').replace(/[.\s]/g, '').toUpperCase();
        if (per === 'PM' && h < 12) h += 12;
        if (per === 'AM' && h === 12) h = 0;
        return h * 60 + min;
    }

    function formatearHoraDesdeMinutos(totalMin, formato24) {
        const h = Math.floor(totalMin / 60) % 24;
        const m = String(totalMin % 60).padStart(2, '0');
        if (formato24) return `${String(h).padStart(2, '0')}:${m}`;
        const per = h >= 12 ? 'PM' : 'AM';
        return `${h % 12 || 12}:${m} ${per}`;
    }

    function formatearRangoMinutos(inicioMin, finMin, formato24) {
        return `${formatearHoraDesdeMinutos(inicioMin, formato24)} - ${formatearHoraDesdeMinutos(finMin, formato24)}`;
    }

    function formatearDuracion(mins) {
        if (mins < 60) return `${mins} min`;
        const h = Math.floor(mins / 60);
        const m = mins % 60;
        return m > 0 ? `${h}h ${m}m` : `${h}h`;
    }

    function formatearNombreCurso(nombreLimpio, mayusculas) {
        return mayusculas
            ? nombreLimpio.toLocaleUpperCase('es-PE')
            : nombreLimpio.toLocaleLowerCase('es-PE').replace(/(^|[.!?]\s+)(\p{L})/gu, (m, i, l) => i + l.toLocaleUpperCase('es-PE'));
    }

    function obtenerColorCurso(nombreLimpio) {
        return mapaColoresMemoria[nombreLimpio] || '#b91c1c';
    }

    async function abrirCursoEnAula(nombreCurso) {
        if (!nombreCurso) return;
        if (!window.USAT_AULA) {
            CORE.toast({ mensaje: 'Módulo del Aula Virtual no disponible.', tipo: 'error' });
            return;
        }

        const buscado = nombreCurso.replace(/^\d{4}-.{1,2}\s*-\s*/, '').trim().toLowerCase();
        const dicc = await window.USAT_AULA.asegurarDiccionarioCursos(false);
        let idMoodle = null;

        for (const [nombreMoodle, id] of Object.entries(dicc || {})) {
            if (nombreMoodle.includes(buscado) || buscado.includes(nombreMoodle)) {
                idMoodle = id;
                break;
            }
        }

        const destino = idMoodle
            ? `https://intranet.usat.edu.pe/aulavirtual/course/view.php?id=${idMoodle}`
            : 'https://intranet.usat.edu.pe/aulavirtual/my/';
        window.USAT_AULA.abrirModal(destino);
    }

    function asegurarEstilos() {
        if (document.getElementById('usat-horario-css')) return;
        const style = document.createElement('style');
        style.id = 'usat-horario-css';
        style.textContent = `
            :root {
                --usat-tam-dias: 12px; --usat-tam-nom: 10px; --usat-tam-hora: 9px;
                --usat-esp-nom: 1.1; --usat-rad-esq: 4px; --usat-anch-col: minmax(100px, 1fr);
                --usat-alt-fil: 40px; --usat-espaciado: 4px; --usat-sombra-bloque: 0 4px 8px rgba(0,0,0,0.22);
                --usat-txt-transform: none;
            }
            #usat-horario-wrapper {
                background: #ffffff; border-radius: 8px; border: 1px solid #e5e5e5;
                margin-bottom: 20px; box-shadow: 0 2px 6px rgba(0, 0, 0, 0.04);
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
                overflow: hidden;
            }

            /* Barra superior de herramientas */
            #usat-horario-toolbar {
                display: flex; align-items: center; justify-content: space-between; gap: 8px;
                padding: 8px 14px; background: #fafafa; border-bottom: 1px solid #e5e5e5;
                box-sizing: border-box;
            }
            .usat-toolbar-titulo {
                font-size: 12.5px; font-weight: 700; color: #262626; letter-spacing: 0.01em;
            }
            .usat-toolbar-acciones {
                display: flex; align-items: center; gap: 6px;
            }
            .usat-icon-btn {
                margin: 0 !important; padding: 0 !important;
                width: 30px !important; height: 30px !important; min-width: 30px !important;
                border: 1px solid #d4d4d4 !important; background: #ffffff !important; border-radius: 6px !important;
                color: #404040 !important; cursor: pointer !important;
                display: inline-flex !important; align-items: center !important; justify-content: center !important;
                transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease !important;
                box-sizing: border-box !important;
            }
            .usat-icon-btn:hover { background: #f5f5f5 !important; border-color: #a3a3a3 !important; color: #171717 !important; }
            .usat-icon-btn.activo {
                background: #b91c1c !important; border-color: #b91c1c !important; color: #ffffff !important;
            }
            .usat-icon-btn:disabled { opacity: 0.65 !important; cursor: wait !important; }
            .usat-icon-btn svg {
                width: 15px !important; height: 15px !important;
                min-width: 15px !important; max-width: 15px !important;
                flex-shrink: 0 !important; display: block !important;
            }

            .usat-calendario-container { overflow-x: auto; padding: 14px; background: #ffffff; }
            .usat-grid-header {
                display: grid; grid-template-columns: repeat(6, var(--usat-anch-col));
                background: #f0f0f0; color: #262626; font-weight: 700; text-align: center;
                padding: 8px 0; font-size: var(--usat-tam-dias); border-radius: 6px 6px 0 0;
            }
            .usat-grid-body {
                display: grid; grid-template-columns: repeat(6, var(--usat-anch-col));
                min-height: 200px; border-left: 1px dashed #d4d4d4; border-bottom: 1px dashed #d4d4d4;
            }
            .usat-dia-col {
                border-right: 1px dashed #d4d4d4; position: relative; padding: 6px 4px;
                display: flex; flex-direction: column; gap: var(--usat-espaciado);
                background: repeating-linear-gradient(0deg, transparent, transparent 39px, #f5f5f5 39px, #f5f5f5 40px);
            }
            .usat-curso-bloque {
                color: #ffffff; padding: 6px; border-radius: var(--usat-rad-esq);
                cursor: pointer; transition: transform 0.1s ease, filter 0.1s ease; text-align: center;
                box-shadow: var(--usat-sombra-bloque); display: flex; flex-direction: column;
                gap: 3px; min-height: var(--usat-alt-fil); align-items: center; justify-content: center;
                box-sizing: border-box;
            }
            .usat-curso-bloque:hover { transform: scale(1.02); filter: brightness(1.08); }
            .usat-curso-bloque.usat-bloque-activo {
                outline: 2px solid #262626; outline-offset: 1px;
                box-shadow: inset 0 0 0 1.5px rgba(255, 255, 255, 0.92), 0 4px 12px rgba(0, 0, 0, 0.22);
            }
            .usat-bloque-hora { font-weight: 700; font-size: var(--usat-tam-hora); background: rgba(0,0,0,0.18); border-radius: 3px; padding: 2px 5px; }
            .usat-bloque-nombre { line-height: var(--usat-esp-nom); font-weight: 600; font-size: var(--usat-tam-nom); text-transform: var(--usat-txt-transform); word-break: break-word; }
            .usat-ocultar-horas .usat-bloque-hora { display: none !important; }
            .usat-col-oculta { display: none !important; }

            /* Panel en vivo vertical tipo agenda (alineado al Campus USAT) */
            #usat-live-panel {
                background: #ffffff; border-top: 1px solid #e5e5e5;
                box-sizing: border-box;
            }
            .usat-live-empty {
                display: flex; align-items: center; gap: 8px;
                padding: 10px 14px; background: #fafafa;
                font-size: 12.5px; color: #525252; font-weight: 600;
            }
            .usat-agenda-item {
                display: flex; align-items: center; justify-content: space-between; gap: 12px;
                padding: 10px 14px; background: #ffffff;
                border-bottom: 1px solid #efefef;
                box-sizing: border-box;
            }
            .usat-agenda-item:last-child { border-bottom: none; }
            .usat-agenda-item.en-curso { background: #fffafa; }
            .usat-agenda-main {
                display: flex; align-items: stretch; gap: 10px; min-width: 0; flex: 1;
            }
            .usat-agenda-bar {
                width: 3.5px; border-radius: 3px; flex-shrink: 0;
                background-color: var(--usat-curso-color, #b91c1c);
            }
            .usat-agenda-content {
                min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px;
            }
            .usat-agenda-top {
                display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
            }
            .usat-live-badge {
                display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 4px;
                font-size: 10px; font-weight: 700; letter-spacing: 0.04em; white-space: nowrap; flex-shrink: 0;
            }
            .usat-live-badge.en-curso { background: #c81e1e; color: #ffffff; }
            .usat-live-badge.proxima  { background: #f3f3f3; color: #404040; border: 1px solid #e5e5e5; }
            .usat-live-badge.pronto   { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; }
            .usat-live-badge.libre    { background: #ededed; color: #525252; }
            .usat-agenda-tiempo {
                font-size: 11.5px; font-weight: 600; color: #525252; white-space: nowrap;
            }
            .usat-agenda-item.en-curso .usat-agenda-tiempo,
            .usat-agenda-tiempo.pronto { color: #b91c1c; }
            .usat-agenda-curso {
                font-size: 13px; font-weight: 700; color: #171717; line-height: 1.3;
                word-break: break-word;
            }
            .usat-agenda-meta {
                font-size: 11.5px; color: #525252; line-height: 1.35;
                word-break: break-word;
            }
            .usat-agenda-hora { font-weight: 600; color: #262626; }

            .usat-agenda-subhead {
                padding: 6px 14px; background: #fafafa;
                border-top: 1px solid #efefef; border-bottom: 1px solid #efefef;
                font-size: 10.5px; font-weight: 700; color: #737373;
                letter-spacing: 0.04em; text-transform: uppercase;
            }
            .usat-agenda-item.compacto { padding: 8px 14px; }
            .usat-agenda-item.compacto .usat-agenda-curso { font-size: 12.5px; font-weight: 600; }

            .usat-live-btn {
                margin: 0 !important; padding: 5px 11px !important; width: auto !important; height: auto !important;
                background: #ffffff !important; color: #404040 !important; border: 1px solid #d4d4d4 !important;
                border-radius: 6px !important; font-size: 11.5px !important; font-weight: 600 !important;
                line-height: 1.2 !important; cursor: pointer !important; white-space: nowrap !important;
                display: inline-flex !important; align-items: center !important; gap: 5px !important;
                flex-shrink: 0 !important; transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease !important;
            }
            .usat-live-btn:hover {
                background: #fef2f2 !important; border-color: #fca5a5 !important; color: #b91c1c !important;
            }
            .usat-live-btn.primario {
                background: #c81e1e !important; color: #ffffff !important; border-color: #c81e1e !important;
            }
            .usat-live-btn.primario:hover {
                background: #991b1b !important; border-color: #991b1b !important; color: #ffffff !important;
            }
            .usat-live-btn svg {
                width: 12.5px !important; height: 12.5px !important; min-width: 12.5px !important;
                max-width: 12.5px !important; flex-shrink: 0 !important; display: block !important;
            }

            /* Panel de personalización (activado por el botón de lápiz) */
            .usat-panel-body {
                display: none; padding: 12px 15px 14px; border-top: 1px solid #e5e5e5;
                background: #fafafa;
            }
            .usat-panel-body.activo { display: block; }
            .usat-panel-instruccion { font-size: 12px; color: #525252; margin-bottom: 12px; }
            .usat-controles-grid { display: grid; grid-template-columns: 1fr; gap: 10px; font-size: 12.5px; color: #262626; }
            .usat-control-fila { display: flex; align-items: center; cursor: pointer; font-weight: 600; }
            #usat-body-personalizar .usat-control-fila input[type="checkbox"] {
                appearance: auto !important; -webkit-appearance: checkbox !important;
                display: inline-block !important; visibility: visible !important; opacity: 1 !important;
                position: static !important; width: 14px !important; height: 14px !important;
                margin: 0 8px 0 0 !important; cursor: pointer !important; accent-color: #c81e1e;
            }
            .usat-control-rango { display: flex; align-items: center; justify-content: space-between; max-width: 400px; font-size: 12px; }
            .usat-control-rango span { width: 145px; }
            .usat-control-rango input[type="range"] { flex-grow: 1; height: 6px; border-radius: 3px; background: #d4d4d4; appearance: none; outline: none; cursor: pointer; }
            .usat-control-rango input[type="range"]::-webkit-slider-thumb { appearance: none; width: 14px; height: 14px; border-radius: 50%; background: #c81e1e; cursor: pointer; }

            #usat-modal-ampliar {
                position: fixed; inset: 0; width: 100vw; height: 100vh; background: rgba(23, 23, 23, 0.85);
                z-index: 999998; display: none; flex-direction: column; align-items: center; justify-content: center;
            }
            .usat-modal-toolbar { position: absolute; top: 14px; width: 94%; display: flex; justify-content: space-between; align-items: center; }
            .usat-modal-btn {
                margin: 0 6px 0 0 !important; background: #262626 !important; border: 1px solid #404040 !important;
                color: #ffffff !important; padding: 7px 12px !important; width: auto !important; height: auto !important;
                font-size: 12.5px !important; font-weight: 600 !important; line-height: 1.2 !important;
                cursor: pointer !important; border-radius: 6px !important; white-space: nowrap !important;
                display: inline-flex !important; align-items: center !important; justify-content: center !important; gap: 6px !important;
            }
            .usat-modal-btn:hover { background: #404040 !important; }
            .usat-modal-btn svg {
                width: 15px !important; height: 15px !important;
                min-width: 15px !important; max-width: 15px !important;
                flex-shrink: 0 !important; display: block !important;
            }
            .usat-modal-close { background: #c81e1e !important; border-color: #c81e1e !important; }
            .usat-modal-close:hover { background: #991b1b !important; }
            #usat-clon-contenedor {
                background: #ffffff; padding: 18px; border-radius: 8px; max-width: 95vw; max-height: 85vh;
                overflow: auto; transform-origin: center top; transition: transform 0.2s ease;
            }

            #usat-popover-horario {
                position: absolute; --usat-popover-color: #404040; --usat-flecha-x: 60px;
                background: var(--usat-popover-color); color: #ffffff; border-radius: 6px;
                box-shadow: 0 8px 20px rgba(0, 0, 0, 0.22); padding: 4px 0; width: 122px;
                box-sizing: border-box; z-index: 999995; display: none; flex-direction: column;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
            }
            #usat-popover-horario::before {
                content: ""; position: absolute; top: -7px; left: calc(var(--usat-flecha-x) - 7px);
                width: 0; height: 0; border-left: 7px solid transparent; border-right: 7px solid transparent;
                border-bottom: 7px solid var(--usat-popover-color);
            }
            .usat-pop-btn {
                padding: 7px 11px; border: none; background: transparent; color: #ffffff;
                cursor: pointer; font-size: 11.5px; font-weight: 600; text-align: left;
                display: flex; align-items: center; gap: 7px; width: 100%; box-sizing: border-box;
            }
            .usat-pop-btn:hover { background: rgba(0, 0, 0, 0.16); }
        `;
        document.head.appendChild(style);
    }

    function convertirA24h(rango, formato24 = true) {
        if (!rango) return rango;
        return rango.replace(
            /(\d{1,2}):(\d{2})(?:\s*(AM|PM|A\.?\s*M\.?|P\.?\s*M\.?))?/gi,
            (match, horaTexto, minutos, sufijo) => {
                let hora = parseInt(horaTexto, 10);
                if (sufijo) {
                    const periodo = sufijo.replace(/\./g, '').replace(/\s+/g, '').toUpperCase();
                    if (periodo === 'PM' && hora < 12) hora += 12;
                    if (periodo === 'AM' && hora === 12) hora = 0;
                }
                if (formato24) return `${String(hora).padStart(2, '0')}:${minutos}`;
                const periodo = hora >= 12 ? 'PM' : 'AM';
                return `${hora % 12 || 12}:${minutos} ${periodo}`;
            }
        );
    }

    function aplicarPreferenciasUI(prefs) {
        const root = document.documentElement;
        root.style.setProperty('--usat-sombra-bloque', prefs.sombras ? '0 4px 10px rgba(0,0,0,0.28)' : 'none');
        root.style.setProperty('--usat-txt-transform', prefs.mayusculas ? 'uppercase' : 'none');
        root.style.setProperty('--usat-tam-dias', `${prefs.tamDias}px`);
        root.style.setProperty('--usat-tam-nom', `${prefs.tamNom}px`);
        root.style.setProperty('--usat-tam-hora', `${prefs.tamHora}px`);
        root.style.setProperty('--usat-esp-nom', prefs.espNom);
        root.style.setProperty('--usat-rad-esq', `${prefs.radEsq}px`);
        root.style.setProperty('--usat-anch-col', `minmax(${prefs.anchCol}px, 1fr)`);
        root.style.setProperty('--usat-alt-fil', `${prefs.altFil}px`);
        root.style.setProperty('--usat-espaciado', `${prefs.espaciado}px`);

        const wrapper = document.getElementById('usat-horario-wrapper');
        if (wrapper) {
            wrapper.classList.toggle('usat-ocultar-horas', !prefs.horas);
        }
    }

    async function obtenerDatosHorario(forzarRed = false) {
        if (!forzarRed && datosHorarioMemoria) return datosHorarioMemoria;

        if (!forzarRed) {
            try {
                const raw = sessionStorage.getItem(CACHE_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && Array.isArray(parsed.cursos) && (Date.now() - parsed.ts < CACHE_TTL_MS)) {
                        datosHorarioMemoria = { cursos: parsed.cursos, modUSAT: parsed.modUSAT };
                        return datosHorarioMemoria;
                    }
                }
            } catch (e) {}
        }

        const resp = await fetch('cursosmatriculados.aspx', { credentials: 'same-origin' });
        const html = await resp.text();
        const matchCursos = html.match(/var\s+_lstCursosMatriculados\s*=\s*(\[.*?\]);/s);
        const matchMod = html.match(/id="hdmod"\s+value="(\d+)"/i);
        const modUSAT = matchMod ? matchMod[1] : '2';

        if (!matchCursos || !matchCursos[1]) return null;
        const cursos = JSON.parse(matchCursos[1]);
        datosHorarioMemoria = { cursos, modUSAT };

        try {
            sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), cursos, modUSAT }));
        } catch (e) {}

        return datosHorarioMemoria;
    }

    function prepararClasesDeHoy(cursosRaw, modUSAT) {
        const ahora = new Date();
        diaCalculado = ahora.getDay();
        const hoyCodigo = MAPA_DIAS_JS[diaCalculado];
        if (!hoyCodigo || !Array.isArray(cursosRaw)) {
            clasesHoy = [];
            return;
        }

        const delDia = [];
        cursosRaw.forEach((c) => {
            let dia = modUSAT === '2' ? c.dia_Lho : c.dia_Lho2;
            if (!dia || !dia.trim()) dia = c.dia_Lho || c.dia_Lho2;
            if (dia !== hoyCodigo || !c.nombre_Hor) return;

            const inicioMin = parsearMinutos(c.nombre_Hor);
            const finMin = parsearMinutos(c.horaFin_Lho);
            if (!Number.isFinite(inicioMin) || !Number.isFinite(finMin) || finMin <= inicioMin) return;

            delDia.push({
                nombre: String(c.nombre_Cur || '').trim(),
                inicioMin,
                finMin,
                ambiente: String(c.ambiente || '').trim()
            });
        });

        delDia.sort((a, b) => a.inicioMin - b.inicioMin);

        // Fusiona bloques consecutivos del mismo curso (ej. 07:00-08:00 y 08:00-09:00)
        const fusionadas = [];
        delDia.forEach((item) => {
            const ult = fusionadas[fusionadas.length - 1];
            if (ult && ult.nombre === item.nombre && item.inicioMin <= ult.finMin) {
                ult.finMin = Math.max(ult.finMin, item.finMin);
                if (!ult.ambiente && item.ambiente) ult.ambiente = item.ambiente;
            } else {
                fusionadas.push({ ...item });
            }
        });

        clasesHoy = fusionadas;
    }

    function actualizarBarraEnVivo(forzar = false) {
        const panel = document.getElementById('usat-live-panel');
        if (!panel) return;

        const ahora = new Date();
        if (ahora.getDay() !== diaCalculado && datosHorarioMemoria) {
            prepararClasesDeHoy(datosHorarioMemoria.cursos, datosHorarioMemoria.modUSAT);
        }

        const ahoraMin = ahora.getHours() * 60 + ahora.getMinutes();
        const hoyCodigo = MAPA_DIAS_JS[ahora.getDay()];
        const prefs = cargarPreferencias();
        const fmt24 = !!prefs.fmt24;

        const enCurso = clasesHoy.find(c => ahoraMin >= c.inicioMin && ahoraMin < c.finMin) || null;
        const futuras = clasesHoy.filter(c => c.inicioMin > ahoraMin);
        const siguiente = futuras[0] || null;
        const masTarde = futuras.slice(1);

        const tiempoEnCurso = enCurso
            ? `Termina en ${formatearDuracion(Math.max(1, enCurso.finMin - ahoraMin))}`
            : '';

        let tiempoSiguiente = '';
        let siguienteEsPronto = false;
        if (siguiente) {
            const faltan = siguiente.inicioMin - ahoraMin;
            siguienteEsPronto = faltan <= 30;
            tiempoSiguiente = faltan <= 120
                ? `En ${formatearDuracion(faltan)}`
                : `Hoy · ${formatearHoraDesdeMinutos(siguiente.inicioMin, fmt24)}`;
        }

        const firma = [
            prefs.mayusculas ? '1' : '0',
            fmt24 ? '24' : '12',
            enCurso ? `${enCurso.nombre}:${obtenerColorCurso(enCurso.nombre)}:${tiempoEnCurso}` : '-',
            siguiente ? `${siguiente.nombre}:${obtenerColorCurso(siguiente.nombre)}:${tiempoSiguiente}:${siguienteEsPronto ? 1 : 0}` : '-',
            masTarde.map(c => `${c.nombre}:${obtenerColorCurso(c.nombre)}:${c.inicioMin}-${c.finMin}`).join(',')
        ].join('|');

        if (!forzar && firma === ultimoFirmaLive) return;
        ultimoFirmaLive = firma;

        if (!enCurso && !siguiente) {
            panel.innerHTML = `
                <div class="usat-live-empty">
                    <span class="usat-live-badge libre">HOY</span>
                    <span>Sin clases por hoy</span>
                </div>
            `;
        } else {
            const renderFilaDestacada = (clase, esEnCurso, badgeClase, etiqueta, tiempoTxt, esPronto) => {
                const nombreVis = CORE.escapeHtml(formatearNombreCurso(clase.nombre, prefs.mayusculas));
                const nombreRaw = CORE.escapeHtml(clase.nombre);
                const color = CORE.escapeHtml(obtenerColorCurso(clase.nombre));
                const rango = CORE.escapeHtml(formatearRangoMinutos(clase.inicioMin, clase.finMin, fmt24));
                const amb = clase.ambiente ? ` · ${CORE.escapeHtml(clase.ambiente)}` : '';

                return `
                    <div class="usat-agenda-item ${esEnCurso ? 'en-curso' : ''}" data-curso="${nombreRaw}" style="--usat-curso-color:${color};">
                        <div class="usat-agenda-main">
                            <span class="usat-agenda-bar"></span>
                            <div class="usat-agenda-content">
                                <div class="usat-agenda-top">
                                    <span class="usat-live-badge ${badgeClase}">${etiqueta}</span>
                                    <span class="usat-agenda-tiempo ${esPronto ? 'pronto' : ''}">${CORE.escapeHtml(tiempoTxt)}</span>
                                </div>
                                <div class="usat-agenda-curso">${nombreVis}</div>
                                <div class="usat-agenda-meta"><span class="usat-agenda-hora">${rango}</span>${amb}</div>
                            </div>
                        </div>
                        <button type="button" class="usat-live-btn ${esEnCurso ? 'primario' : ''}" data-abrir-curso="${nombreRaw}">
                            <span>Abrir</span>${SVG_ABRIR}
                        </button>
                    </div>
                `;
            };

            let html = '';
            if (enCurso) {
                html += renderFilaDestacada(enCurso, true, 'en-curso', 'EN CURSO', tiempoEnCurso, false);
            }
            if (siguiente) {
                html += renderFilaDestacada(
                    siguiente,
                    false,
                    siguienteEsPronto ? 'pronto' : 'proxima',
                    'SIGUIENTE',
                    tiempoSiguiente,
                    siguienteEsPronto
                );
            }
            if (masTarde.length > 0) {
                html += `<div class="usat-agenda-subhead">Más tarde hoy (${masTarde.length})</div>`;
                html += masTarde.map((c) => {
                    const nombreVis = CORE.escapeHtml(formatearNombreCurso(c.nombre, prefs.mayusculas));
                    const nombreRaw = CORE.escapeHtml(c.nombre);
                    const color = CORE.escapeHtml(obtenerColorCurso(c.nombre));
                    const rango = CORE.escapeHtml(formatearRangoMinutos(c.inicioMin, c.finMin, fmt24));
                    const amb = c.ambiente ? ` · ${CORE.escapeHtml(c.ambiente)}` : '';
                    return `
                        <div class="usat-agenda-item compacto" data-curso="${nombreRaw}" style="--usat-curso-color:${color};">
                            <div class="usat-agenda-main">
                                <span class="usat-agenda-bar"></span>
                                <div class="usat-agenda-content">
                                    <div class="usat-agenda-curso">${nombreVis}</div>
                                    <div class="usat-agenda-meta"><span class="usat-agenda-hora">${rango}</span>${amb}</div>
                                </div>
                            </div>
                            <button type="button" class="usat-live-btn" data-abrir-curso="${nombreRaw}">
                                <span>Abrir</span>${SVG_ABRIR}
                            </button>
                        </div>
                    `;
                }).join('');
            }

            panel.innerHTML = html;
        }

        // Resaltado sutil en la grilla solo para el bloque en curso
        document.querySelectorAll('#usat-horario-body .usat-curso-bloque').forEach((el) => {
            const esActivo = Boolean(
                enCurso &&
                el.dataset.dia === hoyCodigo &&
                ahoraMin >= Number(el.dataset.inicio) &&
                ahoraMin < Number(el.dataset.fin)
            );
            el.classList.toggle('usat-bloque-activo', esActivo);
        });
    }

    function detenerRelojEnVivo() {
        if (timerLiveSync) { clearTimeout(timerLiveSync); timerLiveSync = null; }
        if (timerLiveInterval) { clearInterval(timerLiveInterval); timerLiveInterval = null; }
    }

    function iniciarRelojEnVivo() {
        detenerRelojEnVivo();
        if (document.hidden) return;

        actualizarBarraEnVivo();

        const msHastaSiguienteMin = (60 - new Date().getSeconds()) * 1000 + 50;
        timerLiveSync = setTimeout(() => {
            if (document.hidden) return;
            actualizarBarraEnVivo();
            timerLiveInterval = setInterval(() => {
                if (!document.hidden) actualizarBarraEnVivo();
            }, 60000);
        }, msHastaSiguienteMin);
    }

    function dibujarCalendario(cursosRaw, modUSAT, prefs) {
        let coloresGuardados = {};
        try { coloresGuardados = JSON.parse(localStorage.getItem(COLORES_KEY) || '{}'); } catch (e) {}
        const paletaDefault = ['#0284c7', '#059669', '#dc2626', '#4f46e5', '#d97706', '#0f766e'];
        let colorIndex = 0;
        const mapaColores = {};
        const diasConClase = new Set();

        ['LU', 'MA', 'MI', 'JU', 'VI', 'SA'].forEach(d => {
            const c = document.getElementById(`col-${d}`);
            if (c) c.innerHTML = '';
        });

        const cursosOrdenados = [...cursosRaw].sort(
            (a, b) => parsearMinutos(a.nombre_Hor) - parsearMinutos(b.nombre_Hor)
        );

        cursosOrdenados.forEach((curso) => {
            let diaCodigo = modUSAT === '2' ? curso.dia_Lho : curso.dia_Lho2;
            if (!diaCodigo || !diaCodigo.trim()) diaCodigo = curso.dia_Lho || curso.dia_Lho2;
            if (!diaCodigo || !curso.nombre_Hor) return;

            diasConClase.add(diaCodigo);
            const nombreLimpio = String(curso.nombre_Cur || '').trim();
            if (!mapaColores[nombreLimpio]) {
                mapaColores[nombreLimpio] = coloresGuardados[nombreLimpio] || paletaDefault[colorIndex % paletaDefault.length];
                colorIndex++;
            }

            const columna = document.getElementById(`col-${diaCodigo}`);
            if (!columna) return;

            const nombreVisible = formatearNombreCurso(nombreLimpio, prefs.mayusculas);
            const txtHora = convertirA24h(`${curso.nombre_Hor} - ${curso.horaFin_Lho}`, !!prefs.fmt24);
            const inicioMin = parsearMinutos(curso.nombre_Hor);
            const finMin = parsearMinutos(curso.horaFin_Lho);

            columna.insertAdjacentHTML(
                'beforeend',
                `<div class="usat-curso-bloque" data-curso="${CORE.escapeHtml(nombreLimpio)}" data-dia="${diaCodigo}" data-inicio="${inicioMin}" data-fin="${finMin}" style="background-color:${CORE.escapeHtml(mapaColores[nombreLimpio])};">
                    <span class="usat-bloque-hora">${CORE.escapeHtml(txtHora)}</span>
                    <span class="usat-bloque-nombre" style="text-transform:none !important;">${CORE.escapeHtml(nombreVisible)}</span>
                </div>`
            );
        });

        mapaColoresMemoria = mapaColores;

        ['LU', 'MA', 'MI', 'JU', 'VI', 'SA'].forEach(d => {
            const col = document.getElementById(`col-${d}`);
            const head = document.querySelector(`#usat-horario-head div[data-dia="${d}"]`);
            if (!col || !head) return;
            const ocultar = !prefs.diasSinCursos && !diasConClase.has(d);
            col.classList.toggle('usat-col-oculta', ocultar);
            head.classList.toggle('usat-col-oculta', ocultar);
        });

        prepararClasesDeHoy(cursosRaw, modUSAT);
        actualizarBarraEnVivo(true);
    }

    async function descargarFoto(elementoDestino, btnActivo) {
        const esSoloIcono = btnActivo.classList.contains('usat-icon-btn');
        const textoOriginal = btnActivo.innerHTML;
        const tituloOriginal = btnActivo.title;
        btnActivo.innerHTML = esSoloIcono ? CORE.ICONOS.spinner : `${CORE.ICONOS.spinner}<span>Generando PNG...</span>`;
        btnActivo.title = 'Generando PNG...';
        btnActivo.disabled = true;

        try {
            if (!elementoDestino || !elementoDestino.isConnected) throw new Error('Horario no disponible.');
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

            const root = elementoDestino;
            const rootRect = root.getBoundingClientRect();
            const cssWidth = Math.max(root.scrollWidth, root.clientWidth);
            const cssHeight = Math.max(root.scrollHeight, root.clientHeight);
            const sx = (root.clientWidth > 0 ? rootRect.width / root.clientWidth : 1) || 1;
            const sy = (root.clientHeight > 0 ? rootRect.height / root.clientHeight : 1) || 1;

            const rectRel = (el) => {
                const r = el.getBoundingClientRect();
                return { x: (r.left - rootRect.left) / sx, y: (r.top - rootRect.top) / sy, w: r.width / sx, h: r.height / sy };
            };

            const canvas = document.createElement('canvas');
            const pixelRatio = 2;
            canvas.width = Math.ceil(cssWidth * pixelRatio);
            canvas.height = Math.ceil(cssHeight * pixelRatio);
            const ctx = canvas.getContext('2d');
            ctx.scale(pixelRatio, pixelRatio);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, cssWidth, cssHeight);

            const roundRect = (x, y, w, h, radius) => {
                const r = Math.max(0, Math.min(Number(radius) || 0, w / 2, h / 2));
                ctx.beginPath();
                ctx.moveTo(x + r, y);
                ctx.arcTo(x + w, y, x + w, y + h, r);
                ctx.arcTo(x + w, y + h, x, y + h, r);
                ctx.arcTo(x, y + h, x, y, r);
                ctx.arcTo(x, y, x + w, y, r);
                ctx.closePath();
            };
            const parsePx = (v, fb = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : fb; };
            const getColor = (el, prop, fb) => { const v = getComputedStyle(el)[prop]; return v && v !== 'rgba(0, 0, 0, 0)' ? v : fb; };
            const wrapText = (text, maxWidth, font) => {
                ctx.font = font;
                const lines = [];
                const words = String(text || '').trim().split(/\s+/).filter(Boolean);
                let line = '';
                words.forEach(word => {
                    const cand = line ? `${line} ${word}` : word;
                    if (ctx.measureText(cand).width <= maxWidth) line = cand;
                    else { if (line) lines.push(line); line = word; }
                });
                if (line) lines.push(line);
                return lines.length ? lines : [''];
            };

            const header = root.querySelector('.usat-grid-header');
            const body = root.querySelector('.usat-grid-body');
            const hr = rectRel(header);
            ctx.fillStyle = getColor(header, 'backgroundColor', '#f0f0f0');
            ctx.fillRect(hr.x, hr.y, hr.w, hr.h);

            header.querySelectorAll('[data-dia]').forEach(day => {
                if (getComputedStyle(day).display === 'none') return;
                const r = rectRel(day);
                const cs = getComputedStyle(day);
                ctx.fillStyle = cs.color || '#262626';
                ctx.font = `${cs.fontWeight || '700'} ${parsePx(cs.fontSize, 12)}px ${cs.fontFamily || 'Arial, sans-serif'}`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(day.textContent.trim(), r.x + r.w / 2, r.y + r.h / 2, Math.max(1, r.w - 4));
            });

            body.querySelectorAll('.usat-dia-col').forEach(col => {
                if (getComputedStyle(col).display === 'none') return;
                const r = rectRel(col);
                ctx.strokeStyle = '#d4d4d4';
                ctx.lineWidth = 1;
                ctx.setLineDash([4, 3]);
                ctx.strokeRect(r.x, r.y, r.w, r.h);
                ctx.setLineDash([]);
            });

            root.querySelectorAll('.usat-curso-bloque').forEach(block => {
                if (getComputedStyle(block).display === 'none') return;
                const r = rectRel(block);
                if (r.w <= 0 || r.h <= 0) return;
                const cs = getComputedStyle(block);
                const pad = Math.max(2, parsePx(cs.paddingTop, 6));
                const radius = parsePx(cs.borderTopLeftRadius, 4);

                ctx.save();
                if (cs.boxShadow && cs.boxShadow !== 'none') {
                    ctx.shadowColor = 'rgba(0,0,0,0.2)';
                    ctx.shadowBlur = 5;
                    ctx.shadowOffsetY = 2;
                }
                ctx.fillStyle = getColor(block, 'backgroundColor', '#059669');
                roundRect(r.x, r.y, r.w, r.h, radius);
                ctx.fill();
                ctx.restore();

                const hourEl = block.querySelector('.usat-bloque-hora');
                const nameEl = block.querySelector('.usat-bloque-nombre');
                const showHour = hourEl && getComputedStyle(hourEl).display !== 'none';
                const hourText = showHour ? hourEl.textContent.trim() : '';
                const nameText = nameEl ? nameEl.textContent.trim() : '';

                let hourSize = hourEl ? parsePx(getComputedStyle(hourEl).fontSize, 9) : 9;
                let nameSize = nameEl ? parsePx(getComputedStyle(nameEl).fontSize, 10) : 10;
                const textWidth = Math.max(8, r.w - pad * 2 - 4);
                const availH = Math.max(8, r.h - pad * 2);

                let nameLines = wrapText(nameText, textWidth, `600 ${nameSize}px Arial, sans-serif`);
                let hourH = showHour ? hourSize + 6 : 0;
                let nameLH = nameSize * 1.15;
                let totalH = (showHour ? hourH + 3 : 0) + nameLines.length * nameLH;

                while (totalH > availH && nameSize > 6.5) {
                    nameSize -= 0.5;
                    nameLH = nameSize * 1.15;
                    nameLines = wrapText(nameText, textWidth, `600 ${nameSize}px Arial, sans-serif`);
                    totalH = (showHour ? hourH + 3 : 0) + nameLines.length * nameLH;
                }

                let y = r.y + (r.h - totalH) / 2;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'top';

                if (showHour) {
                    ctx.font = `700 ${hourSize}px Arial, sans-serif`;
                    const bw = Math.min(textWidth, ctx.measureText(hourText).width + 10);
                    ctx.fillStyle = 'rgba(0,0,0,0.18)';
                    roundRect(r.x + (r.w - bw) / 2, y, bw, hourH, 3);
                    ctx.fill();
                    ctx.fillStyle = '#ffffff';
                    ctx.fillText(hourText, r.x + r.w / 2, y + 3, textWidth);
                    y += hourH + 3;
                }
                ctx.font = `600 ${nameSize}px Arial, sans-serif`;
                ctx.fillStyle = '#ffffff';
                nameLines.forEach(line => {
                    ctx.fillText(line, r.x + r.w / 2, y, textWidth);
                    y += nameLH;
                });
            });

            const blob = await new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('PNG vacío')), 'image/png'));
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.download = 'Mi_Horario_USAT.png';
            a.href = url;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
            btnActivo.innerHTML = esSoloIcono ? CORE.ICONOS.check : `${CORE.ICONOS.check}<span>Descargado</span>`;
            btnActivo.title = 'Descargado';
        } catch (err) {
            CORE.toast({ mensaje: `No se pudo generar el PNG: ${err.message}`, tipo: 'error' });
            btnActivo.innerHTML = esSoloIcono ? CORE.ICONOS.cerrar : `${CORE.ICONOS.cerrar}<span>Error</span>`;
            btnActivo.title = 'Error al descargar';
        } finally {
            btnActivo.disabled = false;
            setTimeout(() => {
                btnActivo.innerHTML = textoOriginal;
                btnActivo.title = tituloOriginal;
            }, 2000);
        }
    }

    function asegurarOverlays() {
        if (!document.getElementById('usat-popover-horario')) {
            const popover = document.createElement('div');
            popover.id = 'usat-popover-horario';
            popover.innerHTML = `
                <button type="button" class="usat-pop-btn" id="usat-pop-btn-aula">Abrir curso</button>
                <button type="button" class="usat-pop-btn" id="usat-pop-btn-notas">Ver notas</button>
                <div style="position:relative;width:100%;">
                    <button type="button" class="usat-pop-btn" style="pointer-events:none;">Cambiar color</button>
                    <input type="color" id="usat-pop-color" aria-label="Elegir color del curso" style="position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer;border:none;">
                </div>
            `;
            document.body.appendChild(popover);

            document.getElementById('usat-pop-color').addEventListener('input', (e) => {
                if (!cursoActualSeleccionado) return;
                const nuevoColor = e.target.value;
                let colores = {};
                try { colores = JSON.parse(localStorage.getItem(COLORES_KEY) || '{}'); } catch (err) {}
                colores[cursoActualSeleccionado] = nuevoColor;
                localStorage.setItem(COLORES_KEY, JSON.stringify(colores));
                mapaColoresMemoria[cursoActualSeleccionado] = nuevoColor;

                document.querySelectorAll('.usat-curso-bloque').forEach(b => {
                    if (b.getAttribute('data-curso') === cursoActualSeleccionado) {
                        b.style.backgroundColor = nuevoColor;
                    }
                });
                document.querySelectorAll('#usat-live-panel .usat-agenda-item').forEach(row => {
                    if (row.getAttribute('data-curso') === cursoActualSeleccionado) {
                        row.style.setProperty('--usat-curso-color', nuevoColor);
                    }
                });
                popover.style.setProperty('--usat-popover-color', nuevoColor);
            });

            document.getElementById('usat-pop-btn-notas').addEventListener('click', () => {
                const nombreCurso = cursoActualSeleccionado;
                popover.style.display = 'none';
                if (!nombreCurso) return;

                const normalizar = (t) => (t || '')
                    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                    .toUpperCase().replace(/\s*\([A-Z0-9]+\)\s*$/, '').replace(/\s+/g, ' ').trim();

                const buscado = normalizar(nombreCurso);
                const abrio = window.USAT_AULA?.ejecutarMenuNativo('calificadorestudiante.aspx');
                if (!abrio) {
                    CORE.toast({ mensaje: 'No se encontró el acceso a Calificaciones.', tipo: 'error' });
                    return;
                }

                if (timerNotasActivo) clearInterval(timerNotasActivo);
                let intentos = 0;

                const buscarSelector = (doc) => {
                    if (!doc) return null;
                    const sel = doc.querySelector('#ddlCurso');
                    if (sel) return sel;
                    for (const f of doc.querySelectorAll('iframe, frame')) {
                        try {
                            const r = buscarSelector(f.contentDocument || f.contentWindow?.document);
                            if (r) return r;
                        } catch (e) {}
                    }
                    return null;
                };

                timerNotasActivo = setInterval(() => {
                    intentos++;
                    const selector = buscarSelector(document);
                    if (selector) {
                        const opcion = Array.from(selector.options).find(
                            o => o.value && o.value !== '-1' && normalizar(o.textContent) === buscado
                        );
                        if (opcion) {
                            clearInterval(timerNotasActivo);
                            timerNotasActivo = null;
                            selector.value = opcion.value;
                            const win = selector.ownerDocument.defaultView;
                            selector.dispatchEvent(new win.Event('change', { bubbles: true }));
                            return;
                        }
                    }
                    if (intentos >= 40) {
                        clearInterval(timerNotasActivo);
                        timerNotasActivo = null;
                        CORE.toast({ mensaje: `No se pudo seleccionar "${nombreCurso}" en Calificaciones.`, tipo: 'warning' });
                    }
                }, 250);
            });

            document.getElementById('usat-pop-btn-aula').addEventListener('click', () => {
                popover.style.display = 'none';
                abrirCursoEnAula(cursoActualSeleccionado);
            });

            document.addEventListener('click', (e) => {
                const bloque = e.target.closest('.usat-curso-bloque');
                if (!bloque && !e.target.closest('#usat-popover-horario')) {
                    popover.style.display = 'none';
                    return;
                }
                if (bloque && !e.target.closest('#usat-modal-ampliar')) {
                    e.preventDefault();
                    e.stopPropagation();
                    cursoActualSeleccionado = bloque.getAttribute('data-curso') || '';
                    const colorActual = getComputedStyle(bloque).backgroundColor;
                    const rgb = colorActual.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
                    if (rgb) {
                        const hex = (v) => Number(v).toString(16).padStart(2, '0');
                        document.getElementById('usat-pop-color').value = `#${hex(rgb[1])}${hex(rgb[2])}${hex(rgb[3])}`;
                    }
                    popover.style.setProperty('--usat-popover-color', colorActual);
                    popover.style.display = 'flex';

                    const rect = bloque.getBoundingClientRect();
                    const ancho = popover.offsetWidth;
                    const centro = rect.left + rect.width / 2;
                    const left = Math.max(8, Math.min(centro - ancho / 2, window.innerWidth - ancho - 8));
                    popover.style.left = `${left + window.scrollX}px`;
                    popover.style.top = `${rect.bottom + window.scrollY + 8}px`;
                    popover.style.setProperty('--usat-flecha-x', `${Math.max(14, Math.min(centro - left, ancho - 14))}px`);
                }
            });
        }

        if (!document.getElementById('usat-modal-ampliar')) {
            const modal = document.createElement('div');
            modal.id = 'usat-modal-ampliar';
            modal.innerHTML = `
                <div class="usat-modal-toolbar">
                    <div>
                        <button type="button" class="usat-modal-btn" id="usat-mod-menos" title="Reducir">${CORE.ICONOS.menos}</button>
                        <button type="button" class="usat-modal-btn" id="usat-mod-mas" title="Aumentar">${CORE.ICONOS.mas}</button>
                    </div>
                    <div>
                        <button type="button" class="usat-modal-btn" id="usat-mod-dl">${CORE.ICONOS.descargar}<span>Descargar</span></button>
                        <button type="button" class="usat-modal-btn usat-modal-close" id="usat-mod-close">${CORE.ICONOS.cerrar}</button>
                    </div>
                </div>
                <div id="usat-clon-contenedor"></div>
            `;
            document.body.appendChild(modal);

            document.getElementById('usat-mod-close').addEventListener('click', () => { modal.style.display = 'none'; });
            document.getElementById('usat-mod-mas').addEventListener('click', () => {
                escalaModal = Math.min(2, escalaModal + 0.1);
                document.getElementById('usat-clon-contenedor').style.transform = `scale(${escalaModal})`;
            });
            document.getElementById('usat-mod-menos').addEventListener('click', () => {
                escalaModal = Math.max(0.5, escalaModal - 0.1);
                document.getElementById('usat-clon-contenedor').style.transform = `scale(${escalaModal})`;
            });
            document.getElementById('usat-mod-dl').addEventListener('click', function () {
                descargarFoto(document.querySelector('#usat-clon-contenedor .usat-calendario-container'), this);
            });
        }
    }

    async function montarHorario() {
        if (document.getElementById('usat-horario-wrapper')) return;
        asegurarEstilos();
        asegurarOverlays();

        // Anclaje independiente: usa Dashboard si está activo; si no, el contenedor de anuncio nativo
        const dashboard = document.getElementById('usat-dashboard-accesos');
        const anuncio = document.getElementById('anuncio');
        const nodoRef = dashboard || (anuncio ? (anuncio.closest('.panel') || anuncio.parentElement) : null);
        if (!nodoRef) return;

        const prefs = cargarPreferencias();

        const html = `
            <div id="usat-horario-wrapper" class="${!prefs.horas ? 'usat-ocultar-horas' : ''}">
                <div id="usat-horario-toolbar">
                    <span class="usat-toolbar-titulo">Horario</span>
                    <div class="usat-toolbar-acciones">
                        <button type="button" class="usat-icon-btn" id="usat-btn-ampliar" title="Ampliar horario" aria-label="Ampliar horario">${CORE.ICONOS.ampliar}</button>
                        <button type="button" class="usat-icon-btn" id="usat-btn-descargar" title="Descargar PNG" aria-label="Descargar PNG">${CORE.ICONOS.descargar}</button>
                        <button type="button" class="usat-icon-btn" id="usat-btn-refrescar-horario" title="Actualizar horario" aria-label="Actualizar horario">${CORE.ICONOS.actualizar}</button>
                        <button type="button" class="usat-icon-btn" id="usat-btn-personalizar" title="Personalizar horario" aria-label="Personalizar horario">${SVG_LAPIZ}</button>
                    </div>
                </div>
                <div class="usat-calendario-container" id="usat-export-zona">
                    <div class="usat-grid-header" id="usat-horario-head">
                        <div data-dia="LU">LUN</div><div data-dia="MA">MAR</div><div data-dia="MI">MIE</div>
                        <div data-dia="JU">JUE</div><div data-dia="VI">VIE</div><div data-dia="SA">SAB</div>
                    </div>
                    <div class="usat-grid-body" id="usat-horario-body">
                        <div class="usat-dia-col" id="col-LU"></div><div class="usat-dia-col" id="col-MA"></div>
                        <div class="usat-dia-col" id="col-MI"></div><div class="usat-dia-col" id="col-JU"></div>
                        <div class="usat-dia-col" id="col-VI"></div><div class="usat-dia-col" id="col-SA"></div>
                    </div>
                </div>
                <div id="usat-live-panel">
                    <div class="usat-live-empty">
                        <span class="usat-live-badge libre">HOY</span>
                        <span>Sin clases por hoy</span>
                    </div>
                </div>
                <div class="usat-panel-body" id="usat-body-personalizar">
                    <div class="usat-panel-instruccion">Haz clic en cualquier curso del horario para abrirlo, ver sus notas o cambiar su color.</div>
                    <div class="usat-controles-grid">
                        <label class="usat-control-fila"><input type="checkbox" id="cfg-sombras" ${prefs.sombras ? 'checked' : ''}> Mostrar sombras</label>
                        <label class="usat-control-fila"><input type="checkbox" id="cfg-mayus" ${prefs.mayusculas ? 'checked' : ''}> Nombres en mayúsculas</label>
                        <label class="usat-control-fila"><input type="checkbox" id="cfg-horas" ${prefs.horas ? 'checked' : ''}> Mostrar indicador de horas</label>
                        <label class="usat-control-fila"><input type="checkbox" id="cfg-fmt24" ${prefs.fmt24 ? 'checked' : ''}> Usar formato de 24 horas</label>
                        <label class="usat-control-fila"><input type="checkbox" id="cfg-dias-vacios" ${prefs.diasSinCursos ? 'checked' : ''}> Mostrar días sin cursos</label>

                        <div class="usat-control-rango"><span>Tamaño de los días</span><input type="range" id="cfg-tam-dias" min="8" max="20" value="${prefs.tamDias}"></div>
                        <div class="usat-control-rango"><span>Tamaño de los nombres</span><input type="range" id="cfg-tam-nom" min="7" max="16" value="${prefs.tamNom}"></div>
                        <div class="usat-control-rango"><span>Tamaño de la hora</span><input type="range" id="cfg-tam-hora" min="7" max="14" value="${prefs.tamHora}"></div>
                        <div class="usat-control-rango"><span>Espacio de los nombres</span><input type="range" id="cfg-esp-nom" min="0.8" max="2" step="0.1" value="${prefs.espNom}"></div>
                        <div class="usat-control-rango"><span>Radio de esquinas</span><input type="range" id="cfg-rad-esq" min="0" max="20" value="${prefs.radEsq}"></div>
                        <div class="usat-control-rango"><span>Ancho de columnas</span><input type="range" id="cfg-anch-col" min="50" max="200" value="${prefs.anchCol}"></div>
                        <div class="usat-control-rango"><span>Alto de filas</span><input type="range" id="cfg-alt-fil" min="20" max="100" value="${prefs.altFil}"></div>
                        <div class="usat-control-rango"><span>Espaciado</span><input type="range" id="cfg-espaciado" min="0" max="15" value="${prefs.espaciado}"></div>
                    </div>
                </div>
            </div>
        `;

        nodoRef.insertAdjacentHTML(dashboard ? 'afterend' : 'beforebegin', html);
        aplicarPreferenciasUI(prefs);

        // Un solo listener delegado para todos los botones "Abrir" del panel en vivo
        document.getElementById('usat-live-panel').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-abrir-curso]');
            if (!btn) return;
            abrirCursoEnAula(btn.getAttribute('data-abrir-curso'));
        });

        document.getElementById('usat-btn-personalizar').addEventListener('click', function () {
            const body = document.getElementById('usat-body-personalizar');
            const abierto = body.classList.toggle('activo');
            this.classList.toggle('activo', abierto);

            if (abierto) {
                requestAnimationFrame(() => {
                    const wrapper = document.getElementById('usat-horario-wrapper');
                    if (!wrapper) return;
                    const wrapperRect = wrapper.getBoundingClientRect();
                    const panelRect = body.getBoundingClientRect();
                    const espacioFaltante = (panelRect.top + 170) - window.innerHeight;
                    const margenArriba = Math.max(0, wrapperRect.top - 14);
                    if (espacioFaltante > 0) {
                        const delta = margenArriba > 0 ? Math.min(espacioFaltante, margenArriba) : Math.min(espacioFaltante, 160);
                        window.scrollBy({ top: delta, behavior: 'smooth' });
                    } else if (margenArriba > 60) {
                        window.scrollBy({ top: Math.min(120, margenArriba), behavior: 'smooth' });
                    }
                });
            }
        });

        const leerYGuardarPrefs = () => {
            const p = {
                sombras: document.getElementById('cfg-sombras').checked,
                mayusculas: document.getElementById('cfg-mayus').checked,
                horas: document.getElementById('cfg-horas').checked,
                fmt24: document.getElementById('cfg-fmt24').checked,
                diasSinCursos: document.getElementById('cfg-dias-vacios').checked,
                tamDias: document.getElementById('cfg-tam-dias').value,
                tamNom: document.getElementById('cfg-tam-nom').value,
                tamHora: document.getElementById('cfg-tam-hora').value,
                espNom: document.getElementById('cfg-esp-nom').value,
                radEsq: document.getElementById('cfg-rad-esq').value,
                anchCol: document.getElementById('cfg-anch-col').value,
                altFil: document.getElementById('cfg-alt-fil').value,
                espaciado: document.getElementById('cfg-espaciado').value
            };
            localStorage.setItem(PREFS_KEY, JSON.stringify(p));
            return p;
        };

        // Sliders: solo variables CSS (cero peticiones de red, cero re-render DOM)
        document.querySelectorAll('#usat-body-personalizar input[type="range"]').forEach(inp => {
            inp.addEventListener('input', () => aplicarPreferenciasUI(leerYGuardarPrefs()));
        });

        // Checkboxes: actualizan UI y redibujan desde memoria local
        document.querySelectorAll('#usat-body-personalizar input[type="checkbox"]').forEach(inp => {
            inp.addEventListener('change', () => {
                const p = leerYGuardarPrefs();
                aplicarPreferenciasUI(p);
                if (datosHorarioMemoria) {
                    dibujarCalendario(datosHorarioMemoria.cursos, datosHorarioMemoria.modUSAT, p);
                }
            });
        });

        document.getElementById('usat-btn-ampliar').addEventListener('click', () => {
            const zona = document.getElementById('usat-export-zona');
            const clon = document.getElementById('usat-clon-contenedor');
            clon.innerHTML = '';
            const copia = zona.cloneNode(true);
            copia.style.padding = '18px';
            clon.appendChild(copia);
            escalaModal = 1;
            clon.style.transform = 'scale(1)';
            document.getElementById('usat-modal-ampliar').style.display = 'flex';
        });

        document.getElementById('usat-btn-descargar').addEventListener('click', function () {
            descargarFoto(document.getElementById('usat-export-zona'), this);
        });

        document.getElementById('usat-btn-refrescar-horario').addEventListener('click', async function () {
            const orig = this.innerHTML;
            const titOrig = this.title;
            this.innerHTML = CORE.ICONOS.spinner;
            this.title = 'Actualizando...';
            this.disabled = true;
            try {
                const datos = await obtenerDatosHorario(true);
                if (datos) dibujarCalendario(datos.cursos, datos.modUSAT, leerYGuardarPrefs());
            } finally {
                this.innerHTML = orig;
                this.title = titOrig;
                this.disabled = false;
            }
        });

        if (!handlerVisibilidad) {
            handlerVisibilidad = () => {
                if (document.hidden) detenerRelojEnVivo();
                else iniciarRelojEnVivo();
            };
            document.addEventListener('visibilitychange', handlerVisibilidad);
        }

        try {
            const datos = await obtenerDatosHorario(false);
            if (datos) {
                dibujarCalendario(datos.cursos, datos.modUSAT, prefs);
                iniciarRelojEnVivo();
            }
        } catch (err) {
            console.warn('[USAT+ Horario] Error cargando horario:', err.message);
        }
    }

    function desmontarHorario() {
        detenerRelojEnVivo();
        if (handlerVisibilidad) {
            document.removeEventListener('visibilitychange', handlerVisibilidad);
            handlerVisibilidad = null;
        }
        ultimoFirmaLive = '';
        document.getElementById('usat-horario-wrapper')?.remove();
    }

    if (ENV.getSetting('horarioEnabled', true)) montarHorario();

    ENV.onSettingsChanged((changes) => {
        if (!changes.horarioEnabled) return;
        changes.horarioEnabled.newValue !== false ? montarHorario() : desmontarHorario();
    });
})();