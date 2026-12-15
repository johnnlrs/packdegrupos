const crypto = require('crypto');

const SHOPEE_ENDPOINT = 'https://open-api.affiliate.shopee.com.br/graphql';
const CATEGORY_KEYWORDS = Object.freeze({
  employment: 'curso online',
  popular: '',
  adult: 'lingerie sensual moda íntima'
});

// A API de afiliados não oferece ranking de vendas por estado. Para as vitrines
// regionais, alternamos consultas por categorias de consumo amplo e ordenamos
// os resultados pelo volume de vendas informado pela própria Shopee.
const REGIONAL_DEMAND_TERMS = Object.freeze([
  'fone bluetooth',
  'air fryer',
  'ventilador',
  'smartwatch',
  'liquidificador',
  'kit ferramentas',
  'cafeteira',
  'caixa de som bluetooth',
  'cadeira escritorio',
  'protetor solar',
  'fralda',
  'aspirador de po'
]);

function regionalKeyword(state, city) {
  const seed = String(city || state || 'brasil').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase();
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  return REGIONAL_DEMAND_TERMS[hash % REGIONAL_DEMAND_TERMS.length];
}

function buildProductQuery(category, state, city) {
  const baseKeyword = CATEGORY_KEYWORDS[category] || '';
  const regionalTerm = city || state;
  const keyword = category ? baseKeyword : (regionalTerm ? regionalKeyword(state, city) : 'mais vendidos');
  const offerArguments = category === 'popular'
    ? 'listType: 0, sortType: 2, page: 1, limit: 12'
    : category
      ? 'keyword: ' + JSON.stringify(keyword) + ', sortType: 1, page: 1, limit: 30'
      : keyword
        ? 'keyword: ' + JSON.stringify(keyword) + ', listType: 0, sortType: 2, page: 1, limit: 12'
        : 'listType: 0, sortType: 2, page: 1, limit: 12';
  return [
    '{',
    '  productOfferV2(' + offerArguments + ') {',
    '    nodes { itemId productName priceMin priceMax imageUrl offerLink productLink sales ratingStar }',
    '  }',
    '}'
  ].join('\n');
}

module.exports = async function handler(req, res) {
  // Nunca manter respostas de erro em cache: falhas temporárias da Shopee não podem
  // deixar uma categoria indisponível por uma hora.
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ status: 'error', code: 'METHOD_NOT_ALLOWED', message: 'Método não permitido.' });
  }

  const appId = process.env.SHOPEE_APP_ID;
  const secret = process.env.SHOPEE_APP_SECRET;
  if (!appId || !secret) {
    return res.status(503).json({ status: 'error', code: 'SHOPEE_NOT_CONFIGURED', message: 'As sugestões de produtos estão temporariamente indisponíveis.' });
  }

  try {
    const requestedCategory = typeof req.query.category === 'string' ? req.query.category : '';
    if (requestedCategory && !Object.prototype.hasOwnProperty.call(CATEGORY_KEYWORDS, requestedCategory)) {
      return res.status(400).json({ status: 'error', code: 'INVALID_CATEGORY', message: 'Categoria de produtos inválida.' });
    }
    const state = sanitizeRegion(req.query.state);
    const city = sanitizeRegion(req.query.city);
    if ((req.query.state && !state) || (req.query.city && !city)) {
      return res.status(400).json({ status: 'error', code: 'INVALID_REGION', message: 'Região inválida.' });
    }
    const body = JSON.stringify({ query: buildProductQuery(requestedCategory, state, city) });
    let result = await sendSignedRequest(body, appId, secret);
    let response = result.response;
    let payload = result.payload;
    let apiError = Array.isArray(payload.errors) ? payload.errors[0] : null;
    let apiCode = apiError && apiError.extensions ? Number(apiError.extensions.code) : null;

    // A Shopee pode responder 10000 temporariamente. Fazer até três novas
    // tentativas com espera progressiva antes de informar indisponibilidade.
    for (let attempt = 0; apiCode === 10000 && attempt < 3; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
      result = await sendSignedRequest(body, appId, secret);
      response = result.response;
      payload = result.payload;
      apiError = Array.isArray(payload.errors) ? payload.errors[0] : null;
      apiCode = apiError && apiError.extensions ? Number(apiError.extensions.code) : null;
    }

    if (!response.ok || apiError || !payload.data) {
      console.error('Shopee GraphQL response:', {
        httpStatus: response.status,
        code: apiCode,
        message: apiError && typeof apiError.message === 'string' ? apiError.message.slice(0, 240) : 'GraphQL error'
      });
      const accessDenied = apiCode === 10035;
      return res.status(accessDenied ? 503 : 502).json({
        status: 'error',
        code: accessDenied ? 'SHOPEE_API_ACCESS_PENDING' : 'SHOPEE_API_ERROR',
        message: 'As sugestões de produtos estão temporariamente indisponíveis.'
      });
    }

    const nodes = payload.data.productOfferV2 && Array.isArray(payload.data.productOfferV2.nodes)
      ? payload.data.productOfferV2.nodes : [];
    const products = nodes.map((item) => {
      const imageUrl = safeHttpsUrl(item && item.imageUrl);
      const affiliateUrl = safeHttpsUrl(item && item.offerLink);
      const productUrl = safeShopeeProductUrl(item && item.productLink);
      const price = Number(item && (item.priceMin || item.priceMax));
      const productName = sanitizeText(item && item.productName, 140);
      if (!imageUrl || !affiliateUrl || !productName || !Number.isFinite(price) || price < 0) return null;
      return { id: String(item.itemId || ''), productName, price, imageUrl, affiliateUrl, productUrl, sales: Math.max(0, Number(item.sales) || 0) };
    }).filter(Boolean)
      .filter((product) => requestedCategory !== 'employment' ||
        (/(curso online|curso profissionalizante|curso de |apostila|preparat[oó]rio|enem|vestibular|material de estudo|qualifica[cç][aã]o|certifica[cç][aã]o|carreira|profiss[aã]o|t[eé]cnico|idioma|inform[aá]tica|forma[cç][aã]o|concurso.{0,25}(p[uú]blico|policial|militar)|(?:p[uú]blico|policial|militar).{0,25}concurso)/i.test(product.productName) &&
          !/(tablet|celular|smartphone|garrafa|copo|caneca|bolsa|churrasco|vestido|tiara|coroa|brinquedo|gravador)/i.test(product.productName)))
      .filter((product) => Boolean(requestedCategory || !/(?:lembrancinha|souvenir|im[aã] de geladeira|bandeira|miniatura|artesanato regional|chaveiro|camiseta personalizada|recorda[cç][aã]o)/i.test(product.productName)))
      .sort((a, b) => b.sales - a.sales)
      .slice(0, 12);

    res.setHeader('Cache-Control', 'public, s-maxage=1200, stale-while-revalidate=120');
    return res.status(200).json({ status: 'success', source: 'shopee', category: requestedCategory, keyword: requestedCategory ? (CATEGORY_KEYWORDS[requestedCategory] || null) : (state || city ? regionalKeyword(state, city) : 'mais vendidos'), updatedAt: new Date().toISOString(), products });
  } catch (error) {
    console.error('Shopee Affiliate API request failed:', error && error.message ? error.message : 'unknown error');
    return res.status(502).json({ status: 'error', code: 'SHOPEE_API_ERROR', message: 'As sugestões de produtos estão temporariamente indisponíveis.' });
  }
};

async function sendSignedRequest(body, appId, secret) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto.createHash('sha256')
    .update(appId + timestamp + body + secret, 'utf8')
    .digest('hex');
  const response = await fetch(SHOPEE_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'SHA256 Credential=' + appId + ', Timestamp=' + timestamp + ', Signature=' + signature
    },
    body
  });
  const payload = await response.json().catch(() => ({}));
  return { response, payload };
}

function sanitizeRegion(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[<>\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function safeShopeeProductUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:' || !['shopee.com.br', 'www.shopee.com.br'].includes(url.hostname)) return '';
    return url.toString();
  } catch (_) {
    return '';
  }
}

function safeHttpsUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' ? url.toString() : '';
  } catch (_) {
    return '';
  }
}

function sanitizeText(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}