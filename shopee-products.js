(function () {
    'use strict';
    const productsRequests = new Map();
    const fetchQueue = [];
    let activeFetches = 0;
    let refreshTimer = null;

    function queuedFetch(url, options) {
        return new Promise(function (resolve, reject) {
            fetchQueue.push({ url: url, options: options, resolve: resolve, reject: reject });
            pumpFetchQueue();
        });
    }

    function pumpFetchQueue() {
        if (activeFetches >= 1 || !fetchQueue.length) return;
        const job = fetchQueue.shift();
        activeFetches += 1;
        const controller = new AbortController();
        const timeout = window.setTimeout(function () { controller.abort(); }, 25000);
        fetch(job.url, Object.assign({}, job.options, { signal: controller.signal })).then(job.resolve, job.reject).finally(function () {
            window.clearTimeout(timeout);
            activeFetches -= 1;
            window.setTimeout(pumpFetchQueue, 350);
        });
    }
    const containers = new Set();
    const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

    function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
            return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char];
        });
    }

    function loadProducts(category, forceRefresh, stateName, cityName) {
        const state = stateName || '';
        const city = cityName || '';
        const key = [category || 'general', state, city].join('|');
        if (forceRefresh) productsRequests.delete(key);
        if (!productsRequests.has(key)) {
            const params = new URLSearchParams();
            if (category) params.set('category', category);
            if (state) params.set('state', state);
            if (city) params.set('city', city);
            const query = params.toString() ? '?' + params.toString() : '';
            const request = queuedFetch('/api/shopee-products' + query, {
                method: 'GET',
                headers: { Accept: 'application/json' },
                credentials: 'same-origin',
                cache: 'no-store'
            }).then(async function (response) {
                const payload = await response.json().catch(function () { return {}; });
                if (!response.ok || payload.status !== 'success') {
                    const error = new Error(payload.message || 'Sugestões indisponíveis.');
                    error.code = payload.code || 'SHOPEE_UNAVAILABLE';
                    throw error;
                }
                return payload;
            }).catch(function (error) {
                productsRequests.delete(key);
                throw error;
            });
            productsRequests.set(key, request);
        }
        return productsRequests.get(key);
    }

    function renderUnavailable(container, message) {
        const category = container.dataset.productCategory || '';
        const categoryNames = { employment: 'EMPREGO, PROFISSÕES E CONCURSOS', popular: 'PRODUTOS EM DESTAQUE · MAIS PEDIDOS', adult: 'SENSUALIDADE E MODA ÍNTIMA' };
        const isRegional = container.dataset.monitorType === 'regional' && !category;
        const unavailableTitle = category
            ? '🛍️ ' + (categoryNames[category] || 'SELEÇÃO TEMÁTICA')
            : isRegional
                ? '🛍️ SELEÇÃO DE PRODUTOS · ' + escapeHtml(container.dataset.stateName || 'ESTADO').toUpperCase()
                : '🛍️ MAIS VENDIDOS NOS MARKETPLACES · BRASIL';
        container.innerHTML = '<div class="rounded-xl bg-white/80 border border-amber-200 p-4">' +
            '<h4 class="text-sm font-extrabold text-slate-900">' + unavailableTitle + '</h4>' +
            '<p class="text-xs text-slate-600 mt-1">' + escapeHtml(message) + '</p>' +
            '<button type="button" data-tracker-retry class="mt-3 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white">Tentar novamente</button></div>';
        const retryButton = container.querySelector('[data-tracker-retry]');
        if (retryButton) retryButton.addEventListener('click', function () {
            retryButton.disabled = true;
            retryButton.textContent = 'Consultando...';
            const state = container.dataset.monitorType === 'regional'
                ? (container.dataset.stateName || '').replace(/\\s*\\([A-Z]{2}\\)\\s*$/, '') : '';
            const city = container.dataset.monitorType === 'regional' ? (container.dataset.cityName || '') : '';
            loadProducts(category, true, state, city).then(function (payload) {
                if (container.isConnected) renderCards(container, payload);
            }).catch(function (error) {
                console.error('Falha ao tentar novamente o rastreador:', error.code || error.message);
                if (container.isConnected) renderUnavailable(container, 'A consulta ainda não respondeu. Verifique sua conexão e tente novamente.');
            });
        });
    }

    function renderCards(container, payload) {
        const products = Array.isArray(payload.products)
            ? payload.products.slice().sort(function (a, b) { return (Number(b.sales) || 0) - (Number(a.sales) || 0); }).slice(0, 12)
            : [];
        const cityName = container.dataset.cityName || 'sua região';
        const stateName = container.dataset.stateName || '';
        const category = payload.category || container.dataset.productCategory || '';
        const categoryNames = { employment: 'EMPREGO, PROFISSÕES E CONCURSOS', popular: 'PRODUTOS EM DESTAQUE · MAIS PEDIDOS', adult: 'SENSUALIDADE E MODA ÍNTIMA' };
        const categoryIntros = {
            employment: 'Materiais de apoio para qualificação profissional, cursos práticos, ferramentas de trabalho, livros e preparação para concursos públicos.',
            popular: 'Seleção de produtos em destaque relacionados à procura geral dentro do marketplace. A relevância é baseada na consulta de produtos da Shopee, não em dados de buscas do Google.',
            adult: 'Seleção de moda íntima, lingerie e produtos de sensualidade permitidos pelas regras do marketplace.'
        };
        const trackingId = getTrackingId(container);
        const cards = products.map(function (product) {
            const image = escapeHtml(product.imageUrl);
            const name = escapeHtml(product.productName);
            const priceValue = Number(product.price);
            const price = Number.isFinite(priceValue) && priceValue >= 0 ? currency.format(priceValue) : '';
            const link = escapeHtml(product.affiliateUrl);
            const productUrl = escapeHtml(product.productUrl || '');
            const salesValue = Number(product.sales);
            const sales = Number.isFinite(salesValue) && salesValue > 0
                ? '<p class="text-[10px] text-slate-500 mt-1">' + salesValue.toLocaleString('pt-BR') + ' vendas informadas pela Shopee</p>' : '';
            if (!image || !name || !price || !link) return '';
            return '<article class="shrink-0 snap-start w-40 sm:w-48 bg-white border border-emerald-100 rounded-xl overflow-hidden shadow-sm">' +
                '<a href="' + link + '" data-shopee-open data-affiliate-url="' + link + '" data-product-url="' + productUrl + '" data-tracking-id="' + trackingId + '" rel="sponsored nofollow noopener" class="block">' +
                '<div class="h-28 sm:h-32 bg-white flex items-center justify-center p-2"><img src="' + image + '" alt="' + name + '" loading="lazy" referrerpolicy="no-referrer" class="max-h-full max-w-full object-contain" /></div>' +
                '<div class="p-3"><p class="text-xs font-semibold text-slate-800 leading-snug min-h-8">' + name + '</p>' +
                '<p class="text-base font-extrabold text-emerald-700 mt-2">' + price + '</p>' + sales +
                '<span class="mt-2 inline-flex items-center text-[11px] font-bold text-white bg-orange-500 rounded-md px-2 py-1">Shopee · Ver oferta ↗</span></div></a></article>';
        }).filter(Boolean);

        if (!cards.length) {
            renderUnavailable(container, 'A Shopee não retornou produtos válidos nesta consulta.');
            return;
        }

        const salesRank = products
            .map(function (p) { return { name: String(p.productName || ''), sales: Math.max(0, Number(p.sales) || 0) }; })
            .filter(function (p) { return p.sales > 0; })
            .sort(function (a, b) { return b.sales - a.sales; })
            .slice(0, 5);
        const maxSales = Math.max(1, ...salesRank.map(function (p) { return p.sales; }));
        const salesChart = salesRank.length
            ? salesRank.map(function (p) {
                const width = Math.max(4, (p.sales / maxSales) * 100);
                return '<div class="grid grid-cols-[minmax(0,1fr)_2fr_auto] items-center gap-2 text-[10px]"><span class="truncate text-slate-700 font-semibold">' + escapeHtml(p.name) + '</span><div class="h-2 rounded-full bg-emerald-100 overflow-hidden"><div class="h-full rounded-full bg-emerald-500" style="width:' + width + '%"></div></div><strong class="text-slate-700 tabular-nums">' + p.sales.toLocaleString('pt-BR') + '</strong></div>';
            }).join('')
            : '<p class="text-[10px] text-slate-500">A plataforma não informou volume de vendas para os produtos desta consulta.</p>';
        const priceBuckets = [
            { label: 'Até R$ 100', count: products.filter(function (p) { return Number(p.price) <= 100; }).length },
            { label: 'R$ 100–300', count: products.filter(function (p) { return Number(p.price) > 100 && Number(p.price) <= 300; }).length },
            { label: 'Acima de R$ 300', count: products.filter(function (p) { return Number(p.price) > 300; }).length }
        ];
        const maxBucket = Math.max(1, ...priceBuckets.map(function (b) { return b.count; }));
        const priceChart = priceBuckets.map(function (b) {
            return '<div class="grid grid-cols-[5.5rem_minmax(0,1fr)_1.2rem] items-center gap-2 text-[10px]"><span class="text-slate-600">' + b.label + '</span><div class="h-2 rounded-full bg-blue-100 overflow-hidden"><div class="h-full rounded-full bg-blue-500" style="width:' + (b.count / maxBucket * 100) + '%"></div></div><strong class="text-slate-700 tabular-nums">' + b.count + '</strong></div>';
        }).join('');

        const validPrices = products.map(function (p) { return Number(p.price); }).filter(function (p) { return Number.isFinite(p) && p > 0; });
        const averagePrice = validPrices.length ? validPrices.reduce(function (sum, value) { return sum + value; }, 0) / validPrices.length : null;
        const bestSales = salesRank.length ? salesRank[0] : null;
        const statsMarkup = '<div class="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">' +
            '<div class="rounded-xl bg-white/90 border border-emerald-100 p-3"><p class="text-[10px] text-slate-500 font-semibold uppercase">Produtos na seleção</p><p class="text-xl font-black text-emerald-800">' + products.length.toLocaleString('pt-BR') + '</p><p class="text-[9px] text-slate-500">' + (container.dataset.monitorType === 'regional' ? 'Busca orientada pela região' : 'Seleção nacional retornada') + '</p></div>' +
            '<div class="rounded-xl bg-white/90 border border-blue-100 p-3"><p class="text-[10px] text-slate-500 font-semibold uppercase">Preço médio da seleção</p><p class="text-xl font-black text-blue-900">' + (averagePrice === null ? '—' : currency.format(averagePrice)) + '</p><p class="text-[9px] text-slate-500">Cálculo sobre os itens válidos</p></div>' +
            '<div class="rounded-xl bg-white/90 border border-amber-100 p-3"><p class="text-[10px] text-slate-500 font-semibold uppercase">Maior volume informado</p><p class="text-sm font-black text-amber-900 truncate">' + (bestSales ? escapeHtml(bestSales.name) : 'Não informado') + '</p><p class="text-[9px] text-slate-500">' + (bestSales ? bestSales.sales.toLocaleString('pt-BR') + ' vendas informadas' : 'A API não retornou contagem') + '</p></div></div>';
        const updatedAt = payload.updatedAt ? new Date(payload.updatedAt) : new Date();
        const updateLabel = Number.isNaN(updatedAt.getTime()) ? 'Horário indisponível' :
            'Dados recebidos em ' + updatedAt.toLocaleString('pt-BR');
        const isRegional = container.dataset.monitorType === 'regional' && !category;
        const monitorTitle = category
            ? 'Seleção temática · ' + (categoryNames[category] || 'Marketplace')
            : isRegional ? 'Seleção regional de marketplaces · ' + escapeHtml(stateName || 'Estado') : 'Monitor nacional de marketplaces · Brasil';
        const heading = category
            ? '🛍️ ' + (categoryNames[category] || 'PRODUTOS EM DESTAQUE')
            : isRegional ? '🛍️ SELEÇÃO DE PRODUTOS · ' + escapeHtml(stateName || 'ESTADO').toUpperCase() : '🛍️ MAIS VENDIDOS NOS MARKETPLACES · BRASIL';
        const intro = category
            ? (categoryIntros[category] || 'Produtos relacionados ao tema desta caixa de destaque.')
            : isRegional
                ? 'Seleção de produtos da Shopee com busca direcionada para ' + escapeHtml(cityName && stateName ? cityName + ' · ' + stateName : stateName || cityName || 'sua região') + '. Compare as ofertas e escolha o que faz sentido divulgar nos grupos.'
                : 'Apanhado nacional dos produtos em destaque nos marketplaces conectados ao Pack de Grupos. Consulte a seleção, compare preços e escolha o que faz sentido divulgar nos grupos.';
        const dataNote = category
            ? 'Os resultados são produtos retornados pela busca temática da Shopee. Não representam ranking de pesquisas do Google, procura local ou garantia de vendas. Mercado Livre e Amazon ainda serão integrados.'
            : isRegional
                ? 'Seleção orientada por termos do estado/cidade enviados à busca de produtos da Shopee. A plataforma não fornece neste retorno um ranking de compras por localização; portanto, isto não comprova vendas locais nem representa um ranking regional.'
                : 'Os dados disponíveis nesta versão vêm da integração ativa da Shopee. Mercado Livre e Amazon aparecem como plataformas previstas, mas ainda não fornecem dados neste painel. A Shopee não informa neste retorno um ranking por estado nem o período exato da contagem de vendas. Os indicadores não representam vendas locais nem uma medição exclusiva de hoje.';
        const regionalScope = isRegional
            ? '<p class="text-[10px] text-slate-600 mt-1"><strong>Área desta caixa:</strong> ' + escapeHtml(stateName || 'Estado') +
                (container.dataset.regionCapital ? ' · <strong>Capital:</strong> ' + escapeHtml(container.dataset.regionCapital) : '') +
                (container.dataset.regionCities ? ' · <strong>Interiores cadastrados:</strong> ' + escapeHtml(container.dataset.regionCities) : '') +
                '</p>'
            : '';
        container.innerHTML = '<div class="rounded-2xl border border-emerald-100 bg-gradient-to-br from-lime-50 via-emerald-50 to-green-100 p-4 sm:p-5">' +
            '<div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-3">' +
            '<div class="min-w-0"><div class="inline-flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 bg-white/80 rounded-full px-3 py-1 mb-2"><span class="inline-block w-2 h-2 rounded-full bg-emerald-500"></span> ' + monitorTitle + '</div>' +
            '<h4 class="text-lg sm:text-xl font-black text-slate-900">' + heading + '</h4>' +
            '<p class="text-xs sm:text-sm text-slate-700 mt-1">' + intro + '</p>' +
            regionalScope +
            '<p class="text-[10px] text-slate-600 mt-1">' + dataNote + '</p></div>' +
            '<div class="flex gap-1.5 shrink-0"><button type="button" data-tracker-prev aria-label="Produtos anteriores" class="w-9 h-9 rounded-full border border-emerald-200 bg-white text-emerald-900 text-xl">‹</button>' +
            '<button type="button" data-tracker-next aria-label="Próximos produtos" class="w-9 h-9 rounded-full border border-emerald-200 bg-white text-emerald-900 text-xl">›</button></div></div>' +
            '<div class="flex flex-wrap gap-1.5 mb-3"><span class="rounded-full bg-orange-500 text-white text-[10px] font-bold px-2.5 py-1">Shopee · dados ativos</span><span class="rounded-full bg-slate-200 text-slate-600 text-[10px] font-bold px-2.5 py-1">Mercado Livre · integração futura</span><span class="rounded-full bg-slate-200 text-slate-600 text-[10px] font-bold px-2.5 py-1">Amazon · integração futura</span></div>' +
            statsMarkup +
            '<div data-tracker-track class="flex gap-3 overflow-x-auto scroll-smooth snap-x snap-mandatory pb-3" style="scrollbar-width: thin;">' + cards.join('') + '</div>' +
            '<div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">' +
            '<section class="rounded-xl bg-white/85 border border-emerald-100 p-3"><h5 class="text-xs font-extrabold text-slate-800 mb-3">📊 Destaques por vendas informadas pela Shopee</h5><div class="space-y-2">' + salesChart + '</div><p class="text-[9px] text-slate-500 mt-2">Contagem informada pela Shopee; período não especificado.</p></section>' +
            '<section class="rounded-xl bg-white/85 border border-blue-100 p-3"><h5 class="text-xs font-extrabold text-slate-800 mb-3">💰 Panorama de preços da ' + (isRegional ? 'seleção regional' : 'seleção nacional') + '</h5><div class="space-y-3">' + priceChart + '</div><p class="text-[9px] text-slate-500 mt-2">Distribuição dos produtos desta seleção.</p></section></div>' +
            '<section class="mt-3 rounded-xl border border-amber-100 bg-amber-50/90 p-3"><h5 class="text-xs font-extrabold text-amber-950 mb-2">💡 Dicas rápidas para divulgar melhor</h5><div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[10px] text-amber-950"><div class="rounded-lg bg-white/80 p-2"><strong>1. Escolha pelo público</strong><p class="mt-1">Relacione o produto ao tema do grupo antes de publicar.</p></div><div class="rounded-lg bg-white/80 p-2"><strong>2. Mostre o benefício</strong><p class="mt-1">Use uma foto clara, preço atualizado e uma descrição curta.</p></div><div class="rounded-lg bg-white/80 p-2"><strong>3. Confira o link</strong><p class="mt-1">Verifique estoque, frete, comissão e regras do programa antes de divulgar.</p></div></div></section>' +
            '<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 border-t border-emerald-200/70 pt-2">' +
            '<p class="text-[10px] text-slate-500">' + escapeHtml(updateLabel) + ' · rastreamento atualizado a cada hora</p>' +
            '<p class="text-[10px] text-slate-500">Links de afiliado. Compras qualificadas podem gerar comissão.</p></div>' +
            '<div class="mt-3 rounded-xl bg-white/75 border border-emerald-100 p-3 flex items-center justify-between gap-3"><div class="min-w-0"><p class="text-xs font-extrabold text-slate-800">Compare as ofertas, confira as condições e divulgue no Brasil inteiro</p><p class="text-[10px] text-slate-600 mt-0.5">Consulte as regras, a comissão e a disponibilidade diretamente na Shopee.</p></div><span class="text-xl">📈</span></div></div>';

        const track = container.querySelector('[data-tracker-track]');
        container.querySelector('[data-tracker-prev]').addEventListener('click', function () {
            track.scrollBy({ left: -track.clientWidth * 0.8, behavior: 'smooth' });
        });
        container.querySelector('[data-tracker-next]').addEventListener('click', function () {
            track.scrollBy({ left: track.clientWidth * 0.8, behavior: 'smooth' });
        });
    }

    function refreshAll() {
        if (!containers.size) return;
        Array.from(containers).forEach(function (container) {
            if (!container.isConnected) { containers.delete(container); return; }
            const category = container.dataset.productCategory || '';
            const isRegionalContainer = container.dataset.monitorType === 'regional';
            const stateForQuery = isRegionalContainer ? (container.dataset.stateName || '').replace(/\s*\([A-Z]{2}\)\s*$/, '') : '';
            const cityForQuery = isRegionalContainer ? (container.dataset.cityName || '') : '';
            loadProducts(category, true, stateForQuery, cityForQuery).then(function (payload) {
                if (container.isConnected) renderCards(container, payload);
            }).catch(function (error) {
                console.error('Falha ao atualizar rastreador de afiliados:', error.code || error.message);
            });
        });
    }


    function getTrackingId(container) {
        const category = container.dataset.productCategory || '';
        const categoryIds = { employment: 'PACK_EMPREGO', popular: 'PACK_MAIS_PEDIDOS', adult: 'PACK_MAIS18' };
        if (categoryIds[category]) return categoryIds[category];
        if (container.dataset.monitorType === 'regional') {
            const match = (container.dataset.stateName || '').match(/\(([A-Z]{2})\)/);
            if (match) return 'PACK_' + match[1];
        }
        return 'PACK_BRASIL';
    }

    function closeShopeeOverlay() {
        const overlay = document.getElementById('pack-shopee-overlay');
        if (!overlay) return;
        if (overlay.__packEscapeHandler) document.removeEventListener('keydown', overlay.__packEscapeHandler);
        overlay.remove();
        document.body.style.overflow = '';
    }

    function openShopeeOverlay(url) {
        let parsed;
        try { parsed = new URL(url); } catch (_) { return; }
        if (parsed.protocol !== 'https:') return;
        closeShopeeOverlay();
        const overlay = document.createElement('div');
        overlay.id = 'pack-shopee-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(2,6,23,.78);display:flex;align-items:center;justify-content:center;padding:clamp(8px,2vw,24px);';
        const panel = document.createElement('section');
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-modal', 'true');
        panel.setAttribute('aria-label', 'Shopee dentro do Pack de Grupos');
        panel.style.cssText = 'width:min(1500px,100%);height:min(94vh,100%);background:#fff;border:4px solid #16a34a;border-radius:18px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 24px 80px rgba(0,0,0,.45);';
        const bar = document.createElement('div');
        bar.style.cssText = 'min-height:44px;background:#064e3b;color:#fff;display:flex;align-items:center;gap:4px;padding:6px 8px;font:600 11px system-ui,sans-serif;overflow-x:auto;';
        const brand = document.createElement('strong');
        brand.textContent = 'PACK';
        brand.style.cssText = 'font-size:11px;letter-spacing:.06em;flex:1 1 auto;min-width:30px;white-space:nowrap;';
        function navButton(label, targetId) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = label;
            button.style.cssText = 'border:1px solid rgba(255,255,255,.35);border-radius:7px;padding:6px 7px;background:transparent;color:white;font-size:10px;cursor:pointer;white-space:nowrap;flex:0 0 auto;';
            button.addEventListener('click', function () {
                closeShopeeOverlay();
                const target = document.getElementById(targetId);
                if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
            return button;
        }
        const home = navButton('Início', 'main-content-area');
        const groups = navButton('Grupos', 'dynamic-blocks-container');
        const tutorials = navButton('Tutoriais', 'content-tutorial-box');
        const support = document.createElement('a');
        support.href = 'https://wa.me/5567981242187';
        support.target = '_blank';
        support.rel = 'noopener noreferrer';
        support.textContent = 'Suporte';
        support.style.cssText = 'color:#fff;text-decoration:none;border:1px solid rgba(255,255,255,.35);border-radius:7px;padding:6px 7px;font-size:10px;white-space:nowrap;flex:0 0 auto;';
        const close = document.createElement('button');
        close.type = 'button';
        close.setAttribute('aria-label', 'Fechar Shopee e voltar ao Pack');
        close.textContent = '×';
        close.style.cssText = 'width:32px;height:32px;flex:0 0 32px;border:0;border-radius:50%;background:#fff;color:#065f46;font-size:25px;line-height:1;cursor:pointer;margin-left:2px;';
        close.addEventListener('click', closeShopeeOverlay);
        const fallbackLink = document.createElement('a');
        fallbackLink.href = parsed.toString();
        fallbackLink.target = '_blank';
        fallbackLink.rel = 'sponsored nofollow noopener';
        fallbackLink.textContent = 'Continuar na Shopee ↗';
        fallbackLink.setAttribute('aria-label', 'Abrir a oferta diretamente na Shopee em uma nova aba');
        fallbackLink.style.cssText = 'color:#064e3b;text-decoration:none;font-size:11px;font-weight:800;white-space:nowrap;flex:0 0 auto;padding:8px 11px;border-radius:8px;background:#d1fae5;';
        bar.append(brand, home, groups, tutorials, support, fallbackLink, close);
        const status = document.createElement('div');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        status.textContent = 'Carregando a oferta. Se a Shopee bloquear a visualização nesta janela, use “Continuar na Shopee”.';
        status.style.cssText = 'flex:0 0 auto;padding:8px 12px;background:#ecfdf5;border-bottom:1px solid #a7f3d0;color:#065f46;font:500 11px/1.45 system-ui,sans-serif;';
        const frameWrap = document.createElement('div');
        frameWrap.style.cssText = 'position:relative;flex:1;min-height:0;background:#f8fafc;';
        const frame = document.createElement('iframe');
        frame.title = 'Página da Shopee';
        frame.src = parsed.toString();
        frame.style.cssText = 'width:100%;height:100%;border:0;background:#fff;';
        frameWrap.append(frame);
        panel.append(bar, status, frameWrap);
        overlay.appendChild(panel);
        overlay.addEventListener('click', function (event) {
            if (event.target === overlay) closeShopeeOverlay();
        });
        overlay.__packEscapeHandler = function (event) {
            if (event.key === 'Escape') closeShopeeOverlay();
        };
        document.addEventListener('keydown', overlay.__packEscapeHandler);
        document.body.appendChild(overlay);
        document.body.style.overflow = 'hidden';
        close.focus();
        return { overlay: overlay, frame: frame, fallbackLink: fallbackLink, status: status };
    }

    document.addEventListener('click', function (event) {
        const link = event.target && event.target.closest ? event.target.closest('a[data-shopee-open]') : null;
        if (!link) return;
        event.preventDefault();

        const fallbackUrl = link.getAttribute('data-affiliate-url') || link.href;
        const productUrl = link.getAttribute('data-product-url') || '';
        const trackingId = link.getAttribute('data-tracking-id') || '';

        // A oferta abre em uma sobreposição dentro da própria página Pack.
        // Não cria nova guia nem janela do navegador.
        const overlayState = openShopeeOverlay(fallbackUrl);
        if (!overlayState) return;
        overlayState.status.textContent = 'Abrindo oferta da Shopee...';

        if (!productUrl || !trackingId) return;
        fetch('/api/shopee-link', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            credentials: 'same-origin',
            cache: 'no-store',
            body: JSON.stringify({ productUrl: productUrl, subId: trackingId })
        }).then(async function (response) {
            const payload = await response.json().catch(function () { return {}; });
            if (!response.ok || payload.status !== 'success' || !payload.affiliateUrl) {
                throw new Error(payload.code || 'SHOPEE_LINK_GENERATION_FAILED');
            }
            const frame = overlayState.frame;
            if (frame && frame.isConnected) frame.src = payload.affiliateUrl;
            if (overlayState.fallbackLink) overlayState.fallbackLink.href = payload.affiliateUrl;
            if (overlayState.status && overlayState.status.isConnected) {
                overlayState.status.textContent = 'Oferta da Shopee carregada.';
            }
        }).catch(function (error) {
            console.warn('Não foi possível adicionar Sub ID ao link; mantendo link afiliado original.', error.code || error.message);
            if (overlayState.status && overlayState.status.isConnected) {
                overlayState.status.textContent = 'Exibindo o link de afiliado original da oferta.';
            }
        });
    });

    window.renderShopeeProducts = function (stateName, cityName, container, category) {
        if (!container) return;
        container.dataset.stateName = stateName || '';
        container.dataset.cityName = cityName || '';
        container.dataset.productCategory = category || '';
        container.dataset.monitorType = container.dataset.monitorType || (stateName && stateName !== 'Brasil' ? 'regional' : 'national');
        containers.add(container);
        if (!refreshTimer) refreshTimer = window.setInterval(refreshAll, 60 * 60 * 1000);
        if (container.dataset.trackerLoaded === '1') return;
        container.dataset.trackerLoaded = '1';
        container.innerHTML = '<div class="rounded-xl bg-emerald-50 p-4 text-xs text-emerald-800">🔄 Consultando oportunidades de produtos...</div>';
        const isRegionalContainer = container.dataset.monitorType === 'regional';
        const stateForQuery = isRegionalContainer ? (stateName || '').replace(/\s*\([A-Z]{2}\)\s*$/, '') : '';
        const cityForQuery = isRegionalContainer ? (cityName || '') : '';
        loadProducts(category || '', false, stateForQuery, cityForQuery).then(function (payload) { renderCards(container, payload); })
            .catch(function (error) {
                console.error('Falha ao carregar rastreador de afiliados:', error.code || error.message);
                renderUnavailable(container, 'Não foi possível carregar os produtos agora. Você pode tentar novamente.');
            });
    };
})();
