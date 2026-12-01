// =========================================
// USAT+ v4 - MÓDULO 02: BLOQUEADOR DE ANUNCIOS INTELIGENTE
// =========================================
(() => {
    const ENV = window.USAT_ENV;
    const CORE = window.USAT_CORE;
    if (!ENV || !CORE) return;
    if (!ENV.getSetting('adBlockerEnabled', true)) return;

    const STORAGE_KEY = 'usat_registro_anuncios';
    const LIMITE_HORAS = 3;
    const LIMITE_MS = LIMITE_HORAS * 60 * 60 * 1000;
    const DIAS_RETENCION = 30;

    const SVG_OCULTAR = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;
    const SVG_CERRAR = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

    function asegurarEstilos() {
        if (document.getElementById('usat-adblocker-css')) return;
        const style = document.createElement('style');
        style.id = 'usat-adblocker-css';
        style.textContent = `
            body:not(.modal-open) {
                padding-right: 0 !important;
                overflow-y: auto !important;
            }
            .div_anuncio_modal .modal-header {
                display: flex !important; align-items: center !important; justify-content: space-between !important;
                gap: 12px !important; overflow: visible !important; position: relative !important;
            }
            .div_anuncio_modal .modal-header::before,
            .div_anuncio_modal .modal-header::after {
                display: none !important; content: none !important;
            }
            .div_anuncio_modal .modal-header .modal-title {
                margin: 0 !important; flex: 1 !important; order: 1 !important; min-width: 0 !important;
            }
            .usat-ad-header-actions {
                display: inline-flex !important; align-items: center !important; gap: 6px !important;
                order: 2 !important; flex-shrink: 0 !important;
            }
            .usat-ad-hdr-btn {
                position: relative !important; float: none !important;
                opacity: 0.94 !important; color: #ffffff !important; text-shadow: none !important;
                display: inline-flex !important; align-items: center !important; justify-content: center !important;
                width: 30px !important; height: 30px !important; padding: 0 !important; margin: 0 !important;
                background: rgba(255, 255, 255, 0.16) !important;
                border: 1px solid rgba(255, 255, 255, 0.24) !important;
                border-radius: 6px !important; cursor: pointer !important;
                transition: background 0.15s ease, border-color 0.15s ease, opacity 0.15s ease !important;
                box-sizing: border-box !important;
            }
            .usat-ad-hdr-btn:hover {
                opacity: 1 !important;
                background: rgba(255, 255, 255, 0.28) !important;
                border-color: rgba(255, 255, 255, 0.48) !important;
            }
            .usat-ad-hdr-btn.usat-oculto {
                display: none !important;
            }
            .usat-ad-hdr-btn svg {
                width: 15px !important; height: 15px !important; min-width: 15px !important;
                max-width: 15px !important; flex-shrink: 0 !important; display: block !important;
            }

            /* Tooltip limpio al pasar el cursor (sin retraso nativo) */
            .usat-ad-hdr-btn[data-tip]::after {
                content: attr(data-tip);
                position: absolute; top: calc(100% + 8px); right: 0;
                background: #1f1f1f; color: #ffffff;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
                font-size: 11.5px; font-weight: 600; line-height: 1.25; white-space: nowrap;
                padding: 5px 9px; border-radius: 5px;
                box-shadow: 0 4px 12px rgba(0, 0, 0, 0.24);
                opacity: 0; transform: translateY(-2px); pointer-events: none;
                transition: opacity 0.12s ease, transform 0.12s ease;
                z-index: 999999;
            }
            .usat-ad-hdr-btn[data-tip]:hover::after,
            .usat-ad-hdr-btn[data-tip]:focus-visible::after {
                opacity: 1; transform: translateY(0);
            }
        `;
        document.head.appendChild(style);
    }

    function limpiarRegistroAntiguo(registro, ahora) {
        const limiteMs = DIAS_RETENCION * 24 * 60 * 60 * 1000;
        const limpio = {};
        for (const [k, ts] of Object.entries(registro)) {
            if (typeof ts === 'number' && (ahora - ts) < limiteMs) {
                limpio[k] = ts;
            }
        }
        return limpio;
    }

    function guardarRegistro(registro) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(registro));
        } catch (e) {}
    }

    function initAdBlocker() {
        const contenedor = document.getElementById('id_anuncios_modal');
        if (!contenedor) return;

        const modales = Array.from(contenedor.querySelectorAll('.div_anuncio_modal'));
        if (modales.length === 0) return;

        asegurarEstilos();

        const ahora = Date.now();
        let registro = {};
        try {
            registro = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
        } catch (e) {
            registro = {};
        }
        registro = limpiarRegistroAntiguo(registro, ahora);

        const actualizarBackdrop = () => {
            const hayVisibles = modales.some(m => m.style.display !== 'none');
            let backdrop = document.querySelector('.modal-backdrop');

            if (hayVisibles) {
                contenedor.style.display = 'block';
                document.body.classList.add('modal-open');
                if (!backdrop) {
                    backdrop = document.createElement('div');
                    backdrop.className = 'modal-backdrop fade in';
                    document.body.appendChild(backdrop);
                } else {
                    backdrop.style.display = 'block';
                }
            } else {
                contenedor.style.display = 'none';
                document.body.classList.remove('modal-open');
                document.body.style.paddingRight = '';
                document.body.style.overflow = '';
                if (backdrop) backdrop.style.display = 'none';
            }
        };

        const cerrarModalManual = (modal) => {
            modal.style.display = 'none';
            modal.classList.remove('in');
            actualizarBackdrop();
        };

        const inyectarControlesHeader = (modal, titulo, yaOcultado) => {
            const header = modal.querySelector('.modal-header');
            if (!header) return;

            let actions = header.querySelector('.usat-ad-header-actions');
            if (!actions) {
                actions = document.createElement('div');
                actions.className = 'usat-ad-header-actions';
                header.appendChild(actions);
            }

            let btnNoMostrar = actions.querySelector('.usat-btn-no-mostrar');
            if (!btnNoMostrar) {
                btnNoMostrar = document.createElement('button');
                btnNoMostrar.type = 'button';
                btnNoMostrar.className = 'usat-ad-hdr-btn usat-btn-no-mostrar';
                btnNoMostrar.setAttribute('data-tip', 'No volver a mostrar este anuncio');
                btnNoMostrar.setAttribute('aria-label', 'No volver a mostrar este anuncio');
                btnNoMostrar.innerHTML = SVG_OCULTAR;

                btnNoMostrar.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    registro[titulo] = Date.now() - (LIMITE_MS + 60 * 60 * 1000);
                    guardarRegistro(registro);
                    btnNoMostrar.classList.add('usat-oculto');
                    cerrarModalManual(modal);
                    CORE.toast({
                        mensaje: 'Anuncio marcado como visto. No volverá a mostrarse.',
                        tipo: 'success',
                        duracion: 3500
                    });
                });

                actions.prepend(btnNoMostrar);
            }
            btnNoMostrar.classList.toggle('usat-oculto', yaOcultado);

            // Reubica y mejora el botón X nativo junto al botón de ocultar
            const btnCloseNativo = header.querySelector('.close');
            if (btnCloseNativo && !btnCloseNativo.classList.contains('usat-ad-hdr-btn')) {
                btnCloseNativo.classList.add('usat-ad-hdr-btn');
                btnCloseNativo.innerHTML = SVG_CERRAR;
                btnCloseNativo.setAttribute('data-tip', 'Cerrar anuncio');
                btnCloseNativo.setAttribute('aria-label', 'Cerrar anuncio');
                btnCloseNativo.removeAttribute('title');
                actions.appendChild(btnCloseNativo);
            }
        };

        // Garantizar limpieza de backdrop al cerrar cualquier modal desde su botón nativo
        modales.forEach((modal) => {
            if (modal.dataset.usatHooked) return;
            modal.dataset.usatHooked = '1';
            modal.addEventListener('click', (e) => {
                if (e.target === modal || e.target.closest('.close, [data-dismiss="modal"], .btn-cerrar')) {
                    setTimeout(() => cerrarModalManual(modal), 30);
                }
            });
        });

        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const abierto = modales.find(m => m.style.display !== 'none');
            if (abierto) cerrarModalManual(abierto);
        });

        const bloqueados = [];
        let horasRestantesVisible = null;

        modales.forEach((modal, index) => {
            const tituloEl = modal.querySelector('.modal-title');
            const titulo = tituloEl ? tituloEl.textContent.trim() : `Anuncio_${index}`;

            if (!registro[titulo]) registro[titulo] = ahora;

            const horasTranscurridas = (ahora - registro[titulo]) / (1000 * 60 * 60);
            const esElMasNuevo = index === modales.length - 1;
            const dentroDeTiempo = horasTranscurridas <= LIMITE_HORAS;

            if (esElMasNuevo && dentroDeTiempo) {
                modal.style.display = 'block';
                modal.classList.add('in');
                horasRestantesVisible = Math.max(1, Math.ceil(LIMITE_HORAS - horasTranscurridas));
                inyectarControlesHeader(modal, titulo, false);
            } else {
                modal.style.display = 'none';
                modal.classList.remove('in');
                inyectarControlesHeader(modal, titulo, true);
                bloqueados.push({ modal, titulo });
            }
        });

        guardarRegistro(registro);
        actualizarBackdrop();

        if (horasRestantesVisible !== null) {
            setTimeout(() => {
                CORE.toast({
                    mensaje: `El anuncio visible se ocultará en ${horasRestantesVisible} hora(s).`,
                    tipo: 'success',
                    duracion: 4000
                });
            }, 350);
        }

        if (bloqueados.length > 0) {
            const texto = bloqueados.length === 1
                ? `Anuncio ocultado: "${bloqueados[0].titulo.slice(0, 34)}${bloqueados[0].titulo.length > 34 ? '...' : ''}"`
                : `${bloqueados.length} anuncios antiguos ocultados`;

            CORE.toast({
                mensaje: texto,
                tipo: 'info',
                duracion: 4500,
                botonTexto: 'VER',
                alHacerClic: () => {
                    bloqueados.forEach(({ modal }) => {
                        modal.style.display = 'block';
                        modal.classList.add('in');
                    });
                    actualizarBackdrop();
                }
            });
        }
    }

    initAdBlocker();
})();