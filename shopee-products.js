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
        if (activeFetches >= 3 || !fetchQueue.length) return;
        const job = fetchQueue.shift();
        activeFetches += 1;
        const controller = new AbortController();
        const timeout = window.setTimeout(function () { controller.abort(); }, 12000);
        fetch(job.url, Object.assign({}, job.options, { signal: controller.signal })).then(job.resolve, job.reject).finally(function () {
            window.clearTimeout(timeout);
            activeFetches -= 1;
            pumpFetchQueue();
        });
        pumpFetchQueue();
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
            if (forceRefresh) params.set('_refresh', String(Date.now()));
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
                ? 'Produtos de categorias de alta procura no marketplace, selecionados por volume de vendas informado pela Shopee para compor uma vitrine de divulgação em ' + escapeHtml(cityName && stateName ? cityName + ' · ' + stateName : stateName || cityName || 'sua região') + '.'
                : 'Apanhado nacional dos produtos em destaque nos marketplaces conectados ao Pack de Grupos. Consulte a seleção, compare preços e escolha o que faz sentido divulgar nos grupos.';
        const dataNote = category
            ? 'Os resultados são produtos retornados pela busca temática da Shopee. Não representam ranking de pesquisas do Google, procura local ou garantia de vendas. Mercado Livre e Amazon ainda serão integrados.'
            : isRegional
                ? 'A seleção prioriza produtos de categorias de consumo amplo e ordena os resultados pelas vendas informadas pela Shopee. A API não disponibiliza neste retorno vendas por estado/cidade; portanto, não é um ranking comprovado de compras locais.'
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
            '<div class="flex gap-1.5 shrink-0"><button type="button" data-tracker-refresh class="rounded-full border border-emerald-300 bg-white px-3 h-9 text-[11px] font-bold text-emerald-800">↻ Atualizar</button></div></div>' +
            '<div class="flex flex-wrap gap-1.5 mb-3"><span class="rounded-full bg-orange-500 text-white text-[10px] font-bold px-2.5 py-1">Shopee · dados ativos</span><span class="rounded-full bg-slate-200 text-slate-600 text-[10px] font-bold px-2.5 py-1">Mercado Livre · integração futura</span><span class="rounded-full bg-slate-200 text-slate-600 text-[10px] font-bold px-2.5 py-1">Amazon · integração futura</span></div>' +
            statsMarkup +
            '<div class="relative px-9 sm:px-10">' +
            '<button type="button" data-tracker-prev aria-label="Produtos anteriores" class="absolute z-10 left-0 top-1/2 -translate-y-1/2 w-8 h-12 sm:w-9 sm:h-14 rounded-full border border-emerald-300 bg-white/95 shadow-md text-emerald-900 text-2xl font-bold">‹</button>' +
            '<div data-tracker-track class="flex gap-3 overflow-x-auto scroll-smooth snap-x snap-mandatory pb-3" style="scrollbar-width:none; overflow-y:hidden; scroll-behavior:smooth; -ms-overflow-style:none;">' + cards.join('') + '</div>' +
            '<button type="button" data-tracker-next aria-label="Próximos produtos" class="absolute z-10 right-0 top-1/2 -translate-y-1/2 w-8 h-12 sm:w-9 sm:h-14 rounded-full border border-emerald-300 bg-white/95 shadow-md text-emerald-900 text-2xl font-bold">›</button></div>' +
            '<div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">' +
            '<section class="rounded-xl bg-white/85 border border-emerald-100 p-3"><h5 class="text-xs font-extrabold text-slate-800 mb-3">📊 Destaques por vendas informadas pela Shopee</h5><div class="space-y-2">' + salesChart + '</div><p class="text-[9px] text-slate-500 mt-2">Contagem informada pela Shopee; período não especificado.</p></section>' +
            '<section class="rounded-xl bg-white/85 border border-blue-100 p-3"><h5 class="text-xs font-extrabold text-slate-800 mb-3">💰 Panorama de preços da ' + (isRegional ? 'seleção regional' : 'seleção nacional') + '</h5><div class="space-y-3">' + priceChart + '</div><p class="text-[9px] text-slate-500 mt-2">Distribuição dos produtos desta seleção.</p></section></div>' +
            '<section class="mt-3 rounded-xl border border-amber-100 bg-amber-50/90 p-3"><h5 class="text-xs font-extrabold text-amber-950 mb-2">💡 Dicas rápidas para divulgar melhor</h5><div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[10px] text-amber-950"><div class="rounded-lg bg-white/80 p-2"><strong>1. Escolha pelo público</strong><p class="mt-1">Relacione o produto ao tema do grupo antes de publicar.</p></div><div class="rounded-lg bg-white/80 p-2"><strong>2. Mostre o benefício</strong><p class="mt-1">Use uma foto clara, preço atualizado e uma descrição curta.</p></div><div class="rounded-lg bg-white/80 p-2"><strong>3. Confira o link</strong><p class="mt-1">Verifique estoque, frete, comissão e regras do programa antes de divulgar.</p></div></div></section>' +
            '<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 border-t border-emerald-200/70 pt-2">' +
            '<p class="text-[10px] text-slate-500">' + escapeHtml(updateLabel) + ' · atualização manual disponível</p>' +
            '<p class="text-[10px] text-slate-500">Links de afiliado. Compras qualificadas podem gerar comissão.</p></div>' +
            '<div class="mt-3 rounded-xl bg-white/75 border border-emerald-100 p-3 flex items-center justify-between gap-3"><div class="min-w-0"><p class="text-xs font-extrabold text-slate-800">Compare as ofertas, confira as condições e divulgue no Brasil inteiro</p><p class="text-[10px] text-slate-600 mt-0.5">Consulte as regras, a comissão e a disponibilidade diretamente na Shopee.</p></div><span class="text-xl">📈</span></div></div>';

        const track = container.querySelector('[data-tracker-track]');
        if (container.__productSlideTimer) window.clearInterval(container.__productSlideTimer);
        if (container.__productSlideKick) window.clearTimeout(container.__productSlideKick);
        if (track && track.children.length > 1) {
            const advanceSlide = function () {
                if (document.visibilityState !== 'visible' || !track.isConnected) return;
                const firstCard = track.querySelector('article');
                if (!firstCard) return;
                const step = firstCard.getBoundingClientRect().width + 12;
                const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
                if (maxScroll <= 4) return;
                if (track.scrollLeft >= maxScroll - 12) {
                    track.scrollTo({ left: 0, behavior: 'smooth' });
                } else {
                    track.scrollBy({ left: step, behavior: 'smooth' });
                }
            };
            container.__productSlideTimer = window.setInterval(advanceSlide, 4000);
            container.__productSlideKick = window.setTimeout(advanceSlide, 1200);
        }
        if (typeof window.refreshPackAccordionHeights === 'function') window.refreshPackAccordionHeights(container);
        const refreshButton = container.querySelector('[data-tracker-refresh]');
        if (refreshButton) refreshButton.addEventListener('click', function () {
            refreshButton.disabled = true;
            refreshButton.textContent = 'Atualizando...';
            const categoryForRefresh = container.dataset.productCategory || '';
            const regional = container.dataset.monitorType === 'regional';
            const state = regional ? (container.dataset.stateName || '').replace(/\\s*\\([A-Z]{2}\\)\\s*$/, '') : '';
            const city = regional ? (container.dataset.cityName || '') : '';
            loadProducts(categoryForRefresh, true, state, city).then(function (freshPayload) {
                if (container.isConnected) renderCards(container, freshPayload);
            }).catch(function (error) {
                console.error('Falha ao atualizar produtos:', error.code || error.message);
                if (container.isConnected) {
                    refreshButton.disabled = false;
                    refreshButton.textContent = '↻ Tentar novamente';
                    const notice = container.querySelector('[data-tracker-update-status]');
                    if (notice) notice.textContent = 'Não foi possível atualizar agora. Os produtos anteriores foram mantidos.';
                }
            });
        });
        container.querySelector('[data-tracker-prev]').addEventListener('click', function () {
            const firstCard = track.querySelector('article');
            track.scrollBy({ left: -(firstCard ? firstCard.getBoundingClientRect().width + 12 : track.clientWidth * 0.8), behavior: 'smooth' });
        });
        container.querySelector('[data-tracker-next]').addEventListener('click', function () {
            const firstCard = track.querySelector('article');
            track.scrollBy({ left: firstCard ? firstCard.getBoundingClientRect().width + 12 : track.clientWidth * 0.8, behavior: 'smooth' });
        });
    }

    function refreshAll() {
        if (!containers.size) return;
        Array.from(containers).forEach(function (container) {
            if (!container.isConnected) { containers.delete(container); return; }
            // Não consultar a Shopee para painéis que estão fechados ou fora da tela.
            if (container.getClientRects().length === 0 || document.visibilityState !== 'visible') return;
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

    function openShopeeOverlay(product) {
        closeShopeeOverlay();
        const overlay = document.createElement('div');
        overlay.id = 'pack-shopee-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(2,6,23,.78);display:flex;align-items:center;justify-content:center;padding:16px;';
        const panel = document.createElement('section');
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-modal', 'true');
        panel.setAttribute('aria-label', 'Detalhes da oferta');
        panel.style.cssText = 'width:min(560px,100%);max-height:92vh;overflow:auto;background:#fff;border:3px solid #16a34a;border-radius:18px;box-shadow:0 24px 80px rgba(0,0,0,.45);padding:20px;font-family:system-ui,sans-serif;';
        const top = document.createElement('div');
        top.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;';
        const brand = document.createElement('strong');
        brand.textContent = 'PACK DE GRUPOS · OFERTA SHOPEE';
        brand.style.cssText = 'font-size:12px;color:#065f46;letter-spacing:.04em;';
        const close = document.createElement('button');
        close.type = 'button'; close.textContent = '×'; close.setAttribute('aria-label','Fechar');
        close.style.cssText = 'width:34px;height:34px;border:0;border-radius:50%;background:#ecfdf5;color:#065f46;font-size:26px;cursor:pointer;';
        close.addEventListener('click', closeShopeeOverlay);
        top.append(brand, close);
        const image = document.createElement('img');
        image.src = product.image || '';
        image.alt = product.name || 'Produto Shopee';
        image.loading = 'lazy';
        image.style.cssText = 'display:block;width:100%;height:230px;object-fit:contain;background:#f8fafc;border-radius:12px;margin-bottom:14px;';
        const title = document.createElement('h3');
        title.textContent = product.name || 'Oferta selecionada';
        title.style.cssText = 'font-size:18px;line-height:1.35;font-weight:800;color:#0f172a;';
        const price = document.createElement('p');
        price.textContent = product.price || '';
        price.style.cssText = 'font-size:24px;font-weight:900;color:#047857;margin:10px 0;';
        const sales = document.createElement('p');
        sales.textContent = product.sales || '';
        sales.style.cssText = 'font-size:12px;color:#64748b;margin-bottom:14px;';
        const note = document.createElement('p');
        note.textContent = 'Confira preço, estoque, frete e condições diretamente na Shopee. As informações podem mudar a qualquer momento.';
        note.style.cssText = 'font-size:12px;line-height:1.5;color:#475569;background:#f8fafc;border-radius:10px;padding:12px;margin-bottom:16px;';
        const action = document.createElement('a');
        action.href = product.url;
        action.target = '_blank';
        action.rel = 'sponsored nofollow noopener noreferrer';
        action.textContent = 'Ver oferta diretamente na Shopee ↗';
        action.style.cssText = 'display:block;text-align:center;text-decoration:none;background:#ea580c;color:white;font-weight:800;border-radius:10px;padding:13px 16px;font-size:14px;';
        const footer = document.createElement('p');
        footer.textContent = 'Você continuará navegando no Pack de Grupos. A oferta será aberta em outra aba.';
        footer.style.cssText = 'font-size:10px;color:#64748b;text-align:center;margin-top:10px;';
        panel.append(top, image, title, price, sales, note, action, footer);
        overlay.appendChild(panel);
        overlay.addEventListener('click', function(event) { if (event.target === overlay) closeShopeeOverlay(); });
        overlay.__packEscapeHandler = function(event) { if (event.key === 'Escape') closeShopeeOverlay(); };
        document.addEventListener('keydown', overlay.__packEscapeHandler);
        document.body.appendChild(overlay);
        document.body.style.overflow = 'hidden';
        close.focus();
        return { action: action };
    }

    document.addEventListener('click', function(event) {
        const link = event.target && event.target.closest ? event.target.closest('a[data-shopee-open]') : null;
        if (!link) return;
        event.preventDefault();
        const article = link.closest('article');
        const paragraphs = article ? article.querySelectorAll('p') : [];
        const product = {
            url: link.getAttribute('data-affiliate-url') || link.href,
            image: article && article.querySelector('img') ? article.querySelector('img').src : '',
            name: paragraphs[0] ? paragraphs[0].textContent.trim() : 'Oferta selecionada',
            price: paragraphs[1] ? paragraphs[1].textContent.trim() : '',
            sales: paragraphs[2] ? paragraphs[2].textContent.trim() : ''
        };
        const overlayState = openShopeeOverlay(product);
        const productUrl = link.getAttribute('data-product-url') || '';
        const trackingId = link.getAttribute('data-tracking-id') || '';
        if (!productUrl || !trackingId) return;
        fetch('/api/shopee-link', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            credentials: 'same-origin',
            cache: 'no-store',
            body: JSON.stringify({ productUrl: productUrl, subId: trackingId })
        }).then(async function(response) {
            const payload = await response.json().catch(function() { return {}; });
            if (!response.ok || payload.status !== 'success' || !payload.affiliateUrl) {
                throw new Error(payload.code || 'SHOPEE_LINK_GENERATION_FAILED');
            }
            if (overlayState.action && overlayState.action.isConnected) overlayState.action.href = payload.affiliateUrl;
        }).catch(function(error) {
            console.warn('Mantido link de afiliado original da Shopee.', error.code || error.message);
        });
    });

    window.renderShopeeProducts = function (stateName, cityName, container, category) {
        if (!container) return;
        container.dataset.stateName = stateName || '';
        container.dataset.cityName = cityName || '';
        container.dataset.productCategory = category || '';
        container.dataset.monitorType = container.dataset.monitorType || (stateName && stateName !== 'Brasil' ? 'regional' : 'national');
        containers.add(container);
        if (!refreshTimer) refreshTimer = window.setInterval(refreshAll, 20 * 60 * 1000);
        if (container.dataset.trackerLoaded === '1') return;
        container.dataset.trackerLoaded = '1';
        container.innerHTML = '<div class="rounded-xl bg-emerald-50 p-4 text-xs text-emerald-800">🔄 Buscando ofertas da Shopee...</div>';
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
