const { authAdmin } = require('./_lib/firebaseAdmin');
const { callAppsScript } = require('./_lib/appsScript');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ status: 'error', message: 'Método não permitido.' });
  }

  let createdUser = null;
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const name = String(body.name || '').trim().slice(0, 100);
    const email = String(body.email || '').trim().toLowerCase();
    const whatsapp = String(body.whatsapp || '').trim().slice(0, 40);
    const password = String(body.password || '');

    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !whatsapp || password.length < 8) {
      return res.status(400).json({ status: 'error', message: 'Informe nome, e-mail válido, WhatsApp e senha com pelo menos 8 caracteres.' });
    }

    const data = await callAppsScript({ action: 'get_data' });
    const users = Array.isArray(data.users) ? data.users.slice() : [];
    const matches = users.filter(u => String(u.email || '').trim().toLowerCase() === email);
    if (matches.some(u => u.role === 'admin' || u.firebaseUid)) {
      return res.status(409).json({ status: 'error', message: 'Este e-mail já possui cadastro. Entre na sua conta ou use a recuperação de senha.' });
    }
    if (matches.length > 1) {
      return res.status(409).json({ status: 'error', message: 'Há cadastros duplicados com este e-mail. Entre em contato com o suporte.' });
    }

    const auth = authAdmin();
    try {
      createdUser = await auth.createUser({ email, password, displayName: name, disabled: false });
    } catch (error) {
      if (error.code === 'auth/email-already-exists') {
        return res.status(409).json({ status: 'error', message: 'Este e-mail já possui uma conta. Faça login ou recupere sua senha.' });
      }
      throw error;
    }

    const legacy = matches[0] || null;
    const profile = {
      ...(legacy || {}),
      id: legacy ? legacy.id : Date.now(),
      firebaseUid: createdUser.uid,
      username: email.split('@')[0].slice(0, 100),
      name,
      email,
      whatsapp,
      role: 'pending',
      paymentStatus: 'pending',
      accessType: 'lifetime',
      createdAt: new Date().toISOString()
    };
    if (legacy) {
      const index = users.indexOf(legacy);
      users[index] = profile;
    } else {
      users.push(profile);
    }

    await callAppsScript({ action: 'save_users', users, revision: Number(data.revision || 0) });
    return res.status(201).json({ status: 'success', message: 'Cadastro criado. Agora conclua o pagamento para liberar o acesso.', email });
  } catch (error) {
    if (createdUser) {
      try { await authAdmin().deleteUser(createdUser.uid); } catch (_) {}
    }
    return res.status(error.statusCode || 500).json({ status: 'error', message: error.message || 'Não foi possível concluir o cadastro.' });
  }
};
