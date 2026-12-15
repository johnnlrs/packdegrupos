const crypto = require('crypto');

const SHOPEE_ENDPOINT = 'https://open-api.affiliate.shopee.com.br/graphql';
const ALLOWED_SUB_IDS = new Set([
  'PACK_BRASIL', 'PACK_EMPREGO', 'PACK_MAIS_PEDIDOS', 'PACK_MAIS18',
  'PACK_AC', 'PACK_AL', 'PACK_AP', 'PACK_AM', 'PACK_BA', 'PACK_CE',
  'PACK_DF', 'PACK_ES', 'PACK_GO', 'PACK_MA', 'PACK_MT', 'PACK_MS',
  'PACK_MG', 'PACK_PA', 'PACK_PB', 'PACK_PR', 'PACK_PE', 'PACK_PI',
  'PACK_RJ', 'PACK_RN', 'PACK_RS', 'PACK_RO', 'PACK_RR', 'PACK_SC',
  'PACK_SP', 'PACK_SE', 'PACK_TO'
]);

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ status: 'error', code: 'METHOD_NOT_ALLOWED' });
  }

  const appId = process.env.SHOPEE_APP_ID;
  const secret = process.env.SHOPEE_APP_SECRET;
  if (!appId || !secret) {
    return res.status(503).json({ status: 'error', code: 'SHOPEE_NOT_CONFIGURED' });
  }

  const requestOrigin = req.headers.origin || req.headers.referer || '';
  let originHost = '';
  try { originHost = new URL(requestOrigin).host; } catch (_) {}
  if (!originHost || originHost !== req.headers.host) {
    return res.status(403).json({ status: 'error', code: 'ORIGIN_NOT_ALLOWED' });
  }

  const productUrl = safeShopeeProductUrl(req.body && req.body.productUrl);
  const subId = String(req.body && req.body.subId || '');
  if (!productUrl || !ALLOWED_SUB_IDS.has(subId)) {
    return res.status(400).json({ status: 'error', code: 'INVALID_LINK_REQUEST' });
  }

  try {
    const body = JSON.stringify({
      query: 'mutation GenerateShortLink($originUrl: String!, $subIds: [String]) { generateShortLink(input: {originUrl: $originUrl, subIds: $subIds}) { shortLink } }',
      variables: { originUrl: productUrl, subIds: [subId] }
    });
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
    const apiError = Array.isArray(payload.errors) ? payload.errors[0] : null;
    const shortLink = safeAffiliateUrl(payload.data && payload.data.generateShortLink && payload.data.generateShortLink.shortLink);

    if (!response.ok || apiError || !shortLink) {
      const apiCode = apiError && apiError.extensions ? Number(apiError.extensions.code) : null;
      console.error('Shopee short link generation failed:', { httpStatus: response.status, code: apiCode });
      return res.status(502).json({ status: 'error', code: 'SHOPEE_LINK_GENERATION_FAILED' });
    }

    return res.status(200).json({ status: 'success', affiliateUrl: shortLink, trackingId: subId });
  } catch (error) {
    console.error('Shopee short link request failed:', error && error.message ? error.message : 'unknown error');
    return res.status(502).json({ status: 'error', code: 'SHOPEE_LINK_GENERATION_FAILED' });
  }
};

function safeShopeeProductUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:' || !['shopee.com.br', 'www.shopee.com.br'].includes(url.hostname) || !url.pathname.includes('/product/')) return '';
    return url.toString();
  } catch (_) {
    return '';
  }
}

function safeAffiliateUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' && ['s.shopee.com.br', 'shope.ee'].includes(url.hostname)
      ? url.toString() : '';
  } catch (_) {
    return '';
  }
}
