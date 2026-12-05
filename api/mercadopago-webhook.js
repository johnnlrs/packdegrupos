const crypto = require('crypto');
const { callAppsScript } = require('./_lib/appsScript');

function validSignature(req, dataId, secret) {
  const signature = String(req.headers['x-signature'] || '');
  const requestId = String(req.headers['x-request-id'] || '');
  const parts = Object.fromEntries(signature.split(',').map(part => {
    const pair = part.trim().split('=');
    return [pair[0], pair.slice(1).join('=')];
  }));
  if (!dataId || !requestId || !parts.ts || !parts.v1) return false;
  const manifest = 'id:' + dataId + ';request-id:' + requestId + ';ts:' + parts.ts + ';';
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(parts.v1, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }

  try {
    const token = process.env.MP_ACCESS_TOKEN;
    const secret = process.env.MP_WEBHOOK_SECRET;
    if (!token || !secret) throw new Error('Credenciais do Mercado Pago não configuradas.');

    const dataId = String(req.query['data.id'] || (req.body && req.body.data && req.body.data.id) || '');
    if (!validSignature(req, dataId, secret)) return res.status(401).json({ status: 'error', message: 'Assinatura inválida.' });

    const paymentResponse = await fetch('https://api.mercadopago.com/v1/payments/' + encodeURIComponent(dataId), {
      headers: { Authorization: 'Bearer ' + token }
    });
    const payment = await paymentResponse.json();
    if (!paymentResponse.ok) throw new Error('Não foi possível consultar o pagamento no Mercado Pago.');

    if (payment.status !== 'approved') return res.status(200).json({ status: 'received', paymentStatus: payment.status || 'unknown' });
    if (payment.currency_id !== 'BRL' || Math.round(Number(payment.transaction_amount) * 100) !== 5490) {
      return res.status(400).json({ status: 'error', message: 'Valor ou moeda do pagamento não corresponde ao pedido.' });
    }
    if (process.env.MP_TEST_MODE !== 'true' && payment.live_mode !== true) {
      return res.status(400).json({ status: 'error', message: 'Pagamento de teste não pode liberar acesso em produção.' });
    }

    const purchaseId = String(payment.external_reference || '');
    if (!purchaseId) return res.status(400).json({ status: 'error', message: 'Referência de compra ausente.' });

    const data = await callAppsScript({ action: 'get_data' });
    const users = Array.isArray(data.users) ? data.users.slice() : [];
    const index = users.findIndex(u => String(u.pendingPurchaseId || '') === purchaseId);
    if (index < 0) {
      const alreadyProcessed = users.some(u => String(u.paymentId || '') === String(payment.id));
      return res.status(alreadyProcessed ? 200 : 404).json({ status: alreadyProcessed ? 'already_processed' : 'error' });
    }

    const profile = users[index];
    if (profile.role === 'admin') return res.status(403).json({ status: 'error' });
    users[index] = {
      ...profile,
      role: 'active',
      paymentStatus: 'approved',
      paymentProvider: 'mercado_pago',
      paymentId: String(payment.id),
      paymentAmount: Number(payment.transaction_amount),
      paymentCurrency: payment.currency_id,
      paidAt: payment.date_approved || new Date().toISOString(),
      accessType: 'lifetime',
      accessGrantedAt: new Date().toISOString(),
      pendingPurchaseId: ''
    };
    await callAppsScript({ action: 'save_users', users, revision: Number(data.revision || 0) });
    return res.status(200).json({ status: 'success' });
  } catch (error) {
    console.error('Mercado Pago webhook error:', error);
    return res.status(500).json({ status: 'error' });
  }
};
