const crypto = require('crypto');
const { requireFirebaseUser } = require('./_lib/firebaseAdmin');
const { callAppsScript } = require('./_lib/appsScript');

const PRICE_CENTS = 5490;

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ status: 'error', message: 'Método não permitido.' });
  }

  try {
    const identity = await requireFirebaseUser(req);
    const token = process.env.MP_ACCESS_TOKEN;
    if (!token) throw new Error('A integração do Mercado Pago ainda não foi configurada.');

    const data = await callAppsScript({ action: 'get_data' });
    const users = Array.isArray(data.users) ? data.users.slice() : [];
    const index = users.findIndex(u => String(u.firebaseUid || '') === String(identity.uid));
    if (index < 0) return res.status(404).json({ status: 'error', message: 'Cadastro não encontrado.' });

    const profile = users[index];
    if (profile.role === 'admin') return res.status(403).json({ status: 'error', message: 'Conta administrativa não pode comprar acesso.' });
    if (profile.role === 'active' && profile.accessType === 'lifetime' && profile.paymentStatus === 'approved') {
      return res.status(200).json({ status: 'success', alreadyPaid: true, message: 'Seu acesso vitalício já está liberado.' });
    }

    const purchaseId = crypto.randomUUID();
    users[index] = {
      ...profile,
      role: 'pending',
      paymentStatus: 'pending',
      pendingPurchaseId: purchaseId,
      pendingPurchaseCreatedAt: new Date().toISOString(),
      purchaseAmount: PRICE_CENTS / 100,
      accessType: 'lifetime'
    };
    await callAppsScript({ action: 'save_users', users, revision: Number(data.revision || 0) });

    const origin = 'https://packdegrupos.vercel.app';
    const preference = {
      items: [{
        id: 'pack-acesso-vitalicio',
        title: 'Pack de Grupos — Acesso Vitalício',
        description: 'Pagamento único. Acesso vitalício ao catálogo privado do Pack de Grupos.',
        quantity: 1,
        currency_id: 'BRL',
        unit_price: PRICE_CENTS / 100
      }],
      payer: { email: profile.email || identity.email },
      external_reference: purchaseId,
      notification_url: origin + '/api/mercadopago-webhook',
      back_urls: {
        success: origin + '/?pagamento=retorno',
        pending: origin + '/?pagamento=pendente',
        failure: origin + '/?pagamento=nao-aprovado'
      },
      auto_return: 'approved',
      payment_methods: { installments: 1 },
      statement_descriptor: 'PACKGRUPOS'
    };

    const response = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(preference)
    });
    const responseText = await response.text();
    let result = null;
    try {
      result = responseText ? JSON.parse(responseText) : null;
    } catch (_) {
      console.error('Mercado Pago returned non-JSON preference response:', response.status, response.headers.get('content-type') || 'unknown');
      throw new Error('O Mercado Pago retornou uma resposta inválida (HTTP ' + response.status + '). Verifique a configuração da integração e tente novamente.');
    }
    if (!response.ok || !result || !result.init_point) {
      console.error('Mercado Pago preference error:', response.status, result || 'empty response');
      const mpMessage = result && (result.message || result.error);
      throw new Error(mpMessage ? 'Mercado Pago: ' + String(mpMessage).slice(0, 240) : 'O Mercado Pago não conseguiu gerar o checkout (HTTP ' + response.status + ').');
    }

    return res.status(200).json({
      status: 'success',
      checkoutUrl: result.init_point,
      amount: PRICE_CENTS / 100,
      currency: 'BRL',
      accessType: 'lifetime'
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ status: 'error', message: error.message || 'Não foi possível iniciar o checkout.' });
  }
};
