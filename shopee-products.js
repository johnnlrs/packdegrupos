(function () {
    'use strict';
    let productsRequest = null;
    const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

    function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
            return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char];
        });
    }

    function loadProducts() {
        if (!productsRequest) {
            productsRequest = fetch('/api/shopee-products', {
                method: 'GET',
                headers: { Accept: 'application/json' },
                credentials: 'same-origin'
            }).then(async function (response) {
                const payload = await response.json().catch(function () { return {}; });
                if (!response.ok || payload.status !== 'success') {
                    const error = new Error(payload.message || 'Sugestões indisponíveis.');
                    error.code = payload.code || 'SHOPEE_UNAVAILABLE';
                    throw error;
                }
                return Array.isArray(payload.products) ? payload.products : [];
            }).catch(function (error) {
                productsRequest = null;
                throw error;
            });
        }
        return productsRequest;
    }

    function renderCards(container, products) {
        const cards = products.map(function (product) {
            const image = escapeHtml(product.imageUrl);
            const name = escapeHtml(product.productName);
            const priceValue = Number(product.price);
            const price = Number.isFinite(priceValue) && priceValue >= 0 ? currency.format(priceValue) : '';
            const link = escapeHtml(product.affiliateUrl);
            if (!image || !name || !price || !link) return '';
            return '<article class="shopee-product-card snap-start shrink-0 w-40 sm:w-48 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">' +
                '<a href="' + link + '" target="_blank" rel="sponsored nofollow noopener noreferrer" class="block">' +
                '<div class="h-28 sm:h-32 bg-slate-50 flex items-center justify-center p-2"><img src="' + image + '" alt="' + name + '" loading="lazy" referrerpolicy="no-referrer" class="max-h-full max-w-full object-contain" /></div>' +
                '<div class="p-3"><p class="text-xs font-semibold text-slate-800 leading-snug min-h-8">' + name + '</p>' +
                '<p class="text-base font-extrabold text-slate-900 mt-2">' + price + '</p>' +
                '<span class="mt-2 inline-flex items-center text-[11px] font-bold text-white bg-orange-500 rounded-md px-2 py-1">Ver na Shopee ↗</span></div></a></article>';
        }).filter(Boolean);

        if (!cards.length) {
            renderUnavailable(container, 'Nenhum produto válido foi recebido da Shopee.');
            return;
        }

        container.innerHTML = '<div class="flex items-center justify-between gap-3 mb-3">' +
            '<div class="min-w-0"><h4 class="text-sm font-extrabold text-slate-900">🛍️ Ideias de produtos para divulgar</h4>' +
            '<p class="text-[11px] text-slate-500 mt-0.5">Seleção geral da Shopee para compartilhar nos grupos.</p></div>' +
            '<div class="flex items-center gap-1 shrink-0">' +
            '<button type="button" data-shopee-prev aria-label="Produtos anteriores" class="w-8 h-8 rounded-full border border-slate-200 bg-white text-slate-700 hover:bg-slate-100">‹</button>' +
            '<button type="button" data-shopee-next aria-label="Próximos produtos" class="w-8 h-8 rounded-full border border-slate-200 bg-white text-slate-700 hover:bg-slate-100">›</button></div></div>' +
            '<div data-shopee-track class="flex gap-3 overflow-x-auto scroll-smooth snap-x snap-mandatory pb-2" style="scrollbar-width: thin;">' +
            cards.join('') + '</div>' +
            '<p class="text-[10px] text-slate-400 mt-1">Links de afiliado. A Shopee pode remunerar o Pack de Grupos por compras qualificadas.</p>';

        const track = container.querySelector('[data-shopee-track]');
        container.querySelector('[data-shopee-prev]').addEventListener('click', function () {
            track.scrollBy({ left: -track.clientWidth * 0.8, behavior: 'smooth' });
        });
        container.querySelector('[data-shopee-next]').addEventListener('click', function () {
            track.scrollBy({ left: track.clientWidth * 0.8, behavior: 'smooth' });
        });
    }

    function renderUnavailable(container, message) {
        container.innerHTML = '<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">' +
            '<div><h4 class="text-sm font-extrabold text-slate-900">🛍️ Produtos para divulgar</h4>' +
            '<p class="text-xs text-slate-600 mt-1">' + escapeHtml(message) + '</p></div>' +
            '<button type="button" data-shopee-retry class="shrink-0 rounded-lg bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold px-4 py-2">Tentar novamente</button></div>';
        container.querySelector('[data-shopee-retry]').addEventListener('click', function () {
            container.dataset.shopeeLoaded = '0';
            container.innerHTML = '<p class="text-xs text-slate-500">Carregando produtos...</p>';
            window.renderShopeeProducts('brasil', 'Brasil', container);
        });
    }

    window.renderShopeeProducts = function (blockId, blockName, container) {
        if (!container || container.dataset.shopeeLoaded === '1') return;
        container.dataset.shopeeLoaded = '1';
        loadProducts().then(function (products) {
            if (!products.length) {
                renderUnavailable(container, 'A Shopee não retornou produtos nesta consulta.');
                return;
            }
            renderCards(container, products);
        }).catch(function (error) {
            console.error('Falha ao carregar produtos Shopee:', error.code || error.message);
            renderUnavailable(container, 'Não foi possível carregar os produtos agora. Você pode tentar novamente.');
        });
    };
})();